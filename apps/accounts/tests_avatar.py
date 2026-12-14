"""头像端点（``/api/v1/auth/avatar/``）与 profile 输出（spec 2026-11-28 §3.6）。

判据只认**端到端可观察结果**：HTTP 状态/稳定码、磁盘上那一张 JPEG 的真实像素尺寸、
profile 返回的 data URL 前缀 —— 不 mock Pillow，也不 mock ``MEDIA_ROOT`` 之外的写盘。
唯一例外是 ``AvatarGateOrderTests``：两道资源闸门的「先后顺序」在 HTTP 视角根本
不可见（先读后判与先判后读都返回 400），只能用最小替身/单点打桩观察危险动作是否发生。

``MEDIA_ROOT`` 每条用例类一个临时目录：unit 档的 ``test/unit-data/media`` 是跨用例共享的，
头像文件名按 user_id 固定，残留会让「覆盖旧文件」那条断言变成同义反复。
"""
import base64
import io
import os
import shutil
import struct
import tempfile
import zlib
from functools import lru_cache
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings
from PIL import Image, ImageFile
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.avatar import (
    MAX_AVATAR_BYTES,
    AvatarTooLarge,
    InvalidAvatar,
    process_avatar,
)
from apps.accounts.models import User
from apps.common import active_temp

AVATAR_URL = '/api/v1/auth/avatar/'
PROFILE_URL = '/api/v1/auth/profile/'
PASSWORD = 'x-avatar-pass-123'


def _png_bytes(width, height, color=(200, 40, 40)):
    buf = io.BytesIO()
    Image.new('RGB', (width, height), color).save(buf, format='PNG')
    return buf.getvalue()


def _upload(data, name='avatar.png', content_type='image/png'):
    return SimpleUploadedFile(name, data, content_type=content_type)


@lru_cache(maxsize=None)
def _huge_png_bytes():
    """6400×6400 纯色 PNG = 40.96MP，刚越过 40MP 预算，压缩后约 135KB。

    手工按 PNG chunk 拼字节而不是 ``Image.new('RGB', (6400, 6400))``：后者自己就要
    先分配 123MB，而这条用例要证明的恰好是「不需要分配那么多内存」。行流式喂给
    zlib，构造过程峰值只有一行（约 19KB）。
    """
    width = height = 6400
    color = bytes((30, 60, 200))

    def chunk(tag, payload):
        return (struct.pack('>I', len(payload)) + tag + payload
                + struct.pack('>I', zlib.crc32(tag + payload) & 0xFFFFFFFF))

    ihdr = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)  # 8bit RGB，非隔行
    row = b'\x00' + color * width  # 每行首字节是 filter type 0
    compressor = zlib.compressobj(6)
    body = [compressor.compress(row) for _ in range(height)]
    body.append(compressor.flush())
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr)
            + chunk(b'IDAT', b''.join(body)) + chunk(b'IEND', b''))


class _DeclaredOversizeUpload:
    """``UploadedFile`` 的最小替身：``.size`` 已超限，``read()`` 一旦被调就报错。"""

    def __init__(self, size):
        self.size = size

    def read(self):
        raise AssertionError('process_avatar 在判 file.size 之前读走了全部字节')


def _decode_data_url(data_url):
    prefix = 'data:image/jpeg;base64,'
    assert data_url.startswith(prefix), data_url[:40]
    return base64.b64decode(data_url[len(prefix):])


class _AvatarMediaMixin:
    """每条用例一个独立 MEDIA_ROOT：头像文件名按 user_id 固定，TestCase 回滚会让
    pk 在不同用例间复用，共享目录会让「本该没有头像」的断言读到上一条留下的文件。"""

    def setUp(self):
        self._media_root = tempfile.mkdtemp(prefix='lqdp-avatar-')
        self._media_override = override_settings(MEDIA_ROOT=self._media_root)
        self._media_override.enable()
        super().setUp()

    def tearDown(self):
        self._media_override.disable()
        shutil.rmtree(self._media_root, ignore_errors=True)
        super().tearDown()


class AvatarGateOrderTests(SimpleTestCase):
    """两道资源闸门必须在「整读上传」与「整幅解码」之前生效（复查 finding 1/2）。

    HTTP 视角看不见先后：先读后判与先判后读都返回 400。能观察的只有「危险动作
    有没有发生」——``read()`` 是否被调用、``load()`` 是否被调用。所以这两条用最小
    替身/单点打桩钉顺序；400 的响应体另由端到端用例钉住。
    """

    def test_size_gate_runs_before_reading_the_upload(self):
        with self.assertRaises(AvatarTooLarge):
            process_avatar(_DeclaredOversizeUpload(MAX_AVATAR_BYTES + 1))

    def test_pixel_gate_runs_before_decoding_the_bitmap(self):
        data = _huge_png_bytes()
        self.assertLess(len(data), MAX_AVATAR_BYTES, '前提：文件本身没超 2MB 字节闸门')
        with mock.patch.object(ImageFile.ImageFile, 'load',
                               side_effect=AssertionError('像素闸门之前发生了整幅解码')):
            with self.assertRaises(InvalidAvatar):
                process_avatar(_upload(data))


class AvatarUploadValidationTests(_AvatarMediaMixin, TestCase):
    """拒绝面：非图片（含 SVG）、超 2MB 字节、超 40MP 像素的文件进不了磁盘。"""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username='avatar-bad', password=PASSWORD)
        self.client_api = APIClient()
        self.client_api.credentials(
            HTTP_AUTHORIZATION=f'Bearer {RefreshToken.for_user(self.user).access_token}')

    def test_non_image_payload_is_rejected_with_stable_code(self):
        for name, payload, mime in (
            ('notes.png', b'this is definitely not an image', 'image/png'),
            ('logo.svg', b'<svg xmlns="http://www.w3.org/2000/svg"><rect width="8" height="8"/></svg>',
             'image/svg+xml'),
        ):
            with self.subTest(name=name):
                resp = self.client_api.post(
                    AVATAR_URL, {'file': _upload(payload, name, mime)}, format='multipart')
                self.assertEqual(resp.status_code, 400, resp.content)
                self.assertEqual(resp.json()['code'], 'invalid_avatar')
        # 一个字节都不该落盘
        self.assertFalse(os.path.exists(self.avatars_dir()))

    def test_oversized_file_is_rejected_before_decoding(self):
        oversized = b'\x89PNG\r\n\x1a\n' + b'0' * (2 * 1024 * 1024)
        resp = self.client_api.post(
            AVATAR_URL, {'file': _upload(oversized)}, format='multipart')
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'avatar_too_large')

    def test_over_pixel_budget_png_is_rejected_with_stable_code(self):
        """40MP 以上：字节只有 ~135KB（过得了 2MB 闸门），解码后却是 123MB。"""
        resp = self.client_api.post(
            AVATAR_URL, {'file': _upload(_huge_png_bytes())}, format='multipart')
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'invalid_avatar')
        self.assertFalse(os.path.exists(self.avatars_dir()), '超像素上限的文件落了盘')

    def test_missing_file_field_is_rejected(self):
        resp = self.client_api.post(AVATAR_URL, {}, format='multipart')
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'invalid_avatar')

    def avatars_dir(self):
        return os.path.join(self._media_root, 'avatars')


class AvatarProcessingTests(_AvatarMediaMixin, TestCase):
    """处理面：居中方裁 + 256×256 JPEG + 原子落盘 + 覆盖 + DELETE 清理。"""

    def setUp(self):
        super().setUp()
        # 活动临时文件注册表是进程级全局的：先清空，避免前序用例的残留路径污染快照断言。
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)
        self.user = User.objects.create_user(username='avatar-ok', password=PASSWORD)
        self.client_api = APIClient()
        self.client_api.credentials(
            HTTP_AUTHORIZATION=f'Bearer {RefreshToken.for_user(self.user).access_token}')

    def avatar_path(self):
        return os.path.join(self._media_root, 'avatars', f'{self.user.pk}.jpg')

    def post_png(self, data):
        return self.client_api.post(
            AVATAR_URL, {'file': _upload(data)}, format='multipart')

    def test_wide_png_becomes_square_256_jpeg(self):
        resp = self.post_png(_png_bytes(512, 256))
        self.assertEqual(resp.status_code, 200, resp.content)

        payload = resp.json()
        decoded = _decode_data_url(payload['avatar'])
        with Image.open(io.BytesIO(decoded)) as image:
            self.assertEqual(image.format, 'JPEG')
            self.assertEqual(image.size, (256, 256))

        self.user.refresh_from_db()
        self.assertEqual(self.user.avatar_path, f'avatars/{self.user.pk}.jpg')
        self.assertTrue(os.path.exists(self.avatar_path()))
        self.assertIsNotNone(self.user.avatar_updated_at)

    def test_tall_png_is_center_cropped_not_stretched(self):
        # 100×300 的三色条：居中裁方后取中间那 100px 的高度带。
        buf = io.BytesIO()
        image = Image.new('RGB', (100, 300), (0, 0, 255))
        for y in range(100, 200):
            for x in range(100):
                image.putpixel((x, y), (255, 0, 0))
        image.save(buf, format='PNG')

        resp = self.post_png(buf.getvalue())
        self.assertEqual(resp.status_code, 200, resp.content)
        with Image.open(io.BytesIO(_decode_data_url(resp.json()['avatar']))) as result:
            # 中心像素必须来自中间那条红带 —— 拉伸变形会把蓝带铺满边缘。
            self.assertGreater(result.getpixel((128, 128))[0], 200)
            self.assertLess(result.getpixel((128, 2))[2], 40)

    def test_second_upload_overwrites_the_first_and_leaves_no_temp_files(self):
        first = self.post_png(_png_bytes(512, 256, (200, 40, 40)))
        self.assertEqual(first.status_code, 200, first.content)
        with Image.open(self.avatar_path()) as image:
            self.assertGreater(image.getpixel((128, 128))[0], 150)

        second = self.post_png(_png_bytes(256, 256, (20, 200, 60)))
        self.assertEqual(second.status_code, 200, second.content)

        files = os.listdir(os.path.join(self._media_root, 'avatars'))
        self.assertEqual(files, [f'{self.user.pk}.jpg'], files)
        with Image.open(self.avatar_path()) as image:
            pixel = image.getpixel((128, 128))
        self.assertGreater(pixel[1], 150, f'旧图没被覆盖：{pixel}')

    def test_avatar_upload_registers_and_releases_temp_path(self):
        """``.avatar-*.tmp`` 在 ``os.replace`` 时必须在活动注册表，成功后出册。

        头像原子写不经过 ``media_publish`` 原语，注册/注销只能接在
        ``views_avatar._atomic_write`` 自己身上；观察点放在 ``os.replace``——
        改名之后暂存名已不存在，再看注册表就迟了。
        """
        real_replace = os.replace
        observed = []

        def observing_replace(source, destination):
            names = [os.path.basename(p) for p in active_temp.snapshot()]
            observed.append(names)
            self.assertTrue(
                any(n.startswith('.avatar-') and n.endswith('.tmp') for n in names),
                f'改名时活动注册表里看不到头像暂存件：{names}')
            return real_replace(source, destination)

        with mock.patch('apps.accounts.views_avatar.os.replace',
                        side_effect=observing_replace):
            resp = self.post_png(_png_bytes(256, 256))

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(observed, 'os.replace 没被调用（观察点失效）')
        self.assertEqual(
            frozenset(), active_temp.snapshot(), '成功后头像暂存件仍在册')

    def test_delete_removes_file_and_clears_fields(self):
        self.assertEqual(self.post_png(_png_bytes(300, 300)).status_code, 200)
        self.assertTrue(os.path.exists(self.avatar_path()))

        resp = self.client_api.delete(AVATAR_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIsNone(resp.json()['avatar'])
        self.assertFalse(os.path.exists(self.avatar_path()))
        self.user.refresh_from_db()
        self.assertEqual(self.user.avatar_path, '')
        self.assertIsNone(self.user.avatar_updated_at)

    def test_delete_without_avatar_is_idempotent(self):
        resp = self.client_api.delete(AVATAR_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIsNone(resp.json()['avatar'])

    def test_transparent_png_gets_white_background_not_black(self):
        """透明区必须铺白：直接 convert('RGB') 会把 alpha=0 涂成黑。"""
        canvas = Image.new('RGBA', (512, 512), (0, 0, 0, 0))
        canvas.paste(Image.new('RGBA', (256, 256), (220, 30, 30, 255)), (128, 128))
        buf = io.BytesIO()
        canvas.save(buf, format='PNG')
        data = buf.getvalue()
        with Image.open(io.BytesIO(data)) as probe:
            self.assertEqual(probe.mode, 'RGBA', '前提：夹具真的带 alpha 通道')

        resp = self.post_png(data)
        self.assertEqual(resp.status_code, 200, resp.content)
        with Image.open(io.BytesIO(_decode_data_url(resp.json()['avatar']))) as result:
            self.assertEqual(result.mode, 'RGB')
            for point in ((0, 0), (255, 0), (0, 255), (255, 255)):
                rgb = result.getpixel(point)
                self.assertTrue(all(channel >= 250 for channel in rgb),
                                f'透明区在 {point} 变成了 {rgb}（应铺白，不是铺黑/灰）')
            self.assertGreater(result.getpixel((128, 128))[0], 180, '不透明的红块没保留')

    def test_traversing_avatar_path_is_treated_as_missing(self):
        """字段被塞进越界路径：profile 不读、DELETE 不删 avatars/ 之外的文件。"""
        outside = os.path.join(self._media_root, 'outside.txt')
        with open(outside, 'w', encoding='utf-8') as handle:
            handle.write('not an avatar')
        self.user.avatar_path = 'avatars/../outside.txt'
        self.user.save(update_fields=['avatar_path'])

        profile = self.client_api.get(PROFILE_URL)
        self.assertEqual(profile.status_code, 200, profile.content)
        self.assertIsNone(profile.json()['avatar'], 'profile 顺着 ../ 读到了 avatars/ 之外')

        resp = self.client_api.delete(AVATAR_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(os.path.exists(outside), 'DELETE 顺着 ../ 删到了 avatars/ 之外')

    def test_profile_exposes_jpeg_data_url(self):
        resp = self.client_api.get(PROFILE_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIsNone(resp.json()['avatar'])

        self.assertEqual(self.post_png(_png_bytes(512, 256)).status_code, 200)
        profile = self.client_api.get(PROFILE_URL)
        self.assertEqual(profile.status_code, 200, profile.content)
        avatar = profile.json()['avatar']
        self.assertTrue(avatar.startswith('data:image/jpeg;base64,'))
        decoded = _decode_data_url(avatar)
        # data URL 里必须是真 JPEG（SOI 标记）且仍在「25–40KB 量级」的预算内
        # —— 这里卡 96KB，够宽裕但不允许把原图塞进来。
        self.assertTrue(decoded.startswith(b'\xff\xd8\xff'))
        self.assertLess(len(decoded), 96 * 1024)

    def test_profile_returns_null_when_file_vanished(self):
        """字段还指着一条路径、文件在盘上没了 ⇒ null，不是 500。"""
        self.user.avatar_path = f'avatars/missing-{self.user.pk}.jpg'
        self.user.save(update_fields=['avatar_path'])
        resp = self.client_api.get(PROFILE_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIsNone(resp.json()['avatar'])


class AvatarScopingTests(_AvatarMediaMixin, TestCase):
    """头像端点只作用于自己：别人的 profile / 删除互不影响。"""

    def setUp(self):
        super().setUp()
        self.alice = User.objects.create_user(username='avatar-alice', password=PASSWORD)
        self.bob = User.objects.create_user(username='avatar-bob', password=PASSWORD)

    def client_for(self, user):
        client = APIClient()
        client.credentials(
            HTTP_AUTHORIZATION=f'Bearer {RefreshToken.for_user(user).access_token}')
        return client

    def test_bob_uploads_do_not_touch_alice(self):
        alice_client = self.client_for(self.alice)
        resp = alice_client.post(
            AVATAR_URL, {'file': _upload(_png_bytes(400, 400))}, format='multipart')
        self.assertEqual(resp.status_code, 200, resp.content)
        alice_file = os.path.join(self._media_root, 'avatars', f'{self.alice.pk}.jpg')
        self.assertTrue(os.path.exists(alice_file))

        bob_client = self.client_for(self.bob)
        self.assertIsNone(bob_client.get(PROFILE_URL).json()['avatar'])
        self.assertEqual(bob_client.delete(AVATAR_URL).status_code, 200)

        self.assertTrue(os.path.exists(alice_file), 'Bob 的 DELETE 删掉了 Alice 的头像')
        self.alice.refresh_from_db()
        self.assertEqual(self.alice.avatar_path, f'avatars/{self.alice.pk}.jpg')
        self.assertTrue(
            alice_client.get(PROFILE_URL).json()['avatar'].startswith('data:image/jpeg;base64,'))

    def test_anonymous_cannot_touch_avatar(self):
        anonymous = APIClient()
        self.assertIn(anonymous.get(PROFILE_URL).status_code, (401, 403))
        self.assertIn(anonymous.delete(AVATAR_URL).status_code, (401, 403))
        self.assertIn(
            anonymous.post(AVATAR_URL, {'file': _upload(_png_bytes(8, 8))},
                           format='multipart').status_code,
            (401, 403),
        )

    def test_admin_user_list_does_not_carry_avatar_blobs(self):
        """列表响应体不能背 25–40KB/人的 data URL（spec 的硬约束）。"""
        admin = User.objects.create_user(
            username='avatar-admin', password=PASSWORD, role='administrator')
        admin.is_staff = True
        admin.is_superuser = True
        admin.save()
        client = self.client_for(admin)
        resp = client.post(
            AVATAR_URL, {'file': _upload(_png_bytes(400, 400))}, format='multipart')
        self.assertEqual(resp.status_code, 200, resp.content)

        listing = client.get('/api/v1/auth/users/')
        self.assertEqual(listing.status_code, 200, listing.content)
        body = listing.json()
        rows = body if isinstance(body, list) else body.get('results', [])
        self.assertTrue(rows)
        for row in rows:
            self.assertNotIn('avatar', row)
