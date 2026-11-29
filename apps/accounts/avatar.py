"""头像字节处理的唯一实现（spec 2026-11-28 §3.6）。

三道闸门的顺序是这段代码的要点，改的时候别动顺序：

1. **字节数**——先看 ``UploadedFile.size``（Django 在解析 multipart 时就填好），
   超限直接拒，**不读** 2MB 之外的内容进内存；``read()`` 之后的长度复查只是兜底
   （替身对象或手工构造的 file-like 不一定有可信的 ``size``）。
2. **像素数**——``Image.open`` 只解析文件头，``img.size`` 就是声明尺寸，不分配
   图像缓冲区。必须在这里判 40MP：放到 ``load()`` 之后就晚了，40–179MP 的文件
   会先解出 ≤510MB 量级的 RGB 才轮到上限判断，正是要防的内存打满。
3. **结构完整性**——``verify()`` 之后对象即报废（Pillow 文档明说），且它**不做**
   全量解码：截断的 JPEG 能过 verify 却在 ``load()`` 时炸。所以 verify 与 decode
   各开一个新句柄（同一份 ``raw`` 字节）。

透明背景（PNG/GIF）直接 ``convert('RGB')`` 会把透明区涂成黑；先铺白底再贴，
免得一个带 alpha 的头像变成「黑底证件照」。
"""
import io
import os

from PIL import Image, UnidentifiedImageError

# 上传上限只在这里定义一次：视图层不做第二份判断（两份必漂）。
MAX_AVATAR_BYTES = 2 * 1024 * 1024
# 2MB 的 PNG 可以解出上亿像素（解压后），显式再卡一道像素上限，
# 免得一条小文件把进程内存打满。手机原图约 12MP，40MP 足够宽裕。
MAX_AVATAR_PIXELS = 40_000_000
AVATAR_SIZE = 256
JPEG_QUALITY = 85
# 头像文件的落盘目录（相对 MEDIA_ROOT）：写、删、读三处共用这一个常量。
AVATARS_DIR = 'avatars'
# data URL 前缀的单一来源：上传响应（views_avatar）与 profile（serializers）都引用它。
# 改成 WebP 只需改这里 + JPEG_QUALITY 那行的编码格式。
JPEG_DATA_URL_PREFIX = 'data:image/jpeg;base64,'

# 打开/解码能抛的东西：不是图片、解不开（OSError/ValueError）、Pillow 的炸弹上限。
_DECODE_ERRORS = (
    UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError)


class AvatarTooLarge(Exception):
    """上传字节数超过 :data:`MAX_AVATAR_BYTES`（视图映射 ``avatar_too_large``）。"""


class InvalidAvatar(Exception):
    """不是能解码的位图（含 SVG）、超像素预算或解码失败（视图映射 ``invalid_avatar``）。"""


def resolve_avatar_file(media_root, relative):
    """相对路径 → ``<media_root>/avatars/`` 内的绝对路径；越界一律当缺失（``None``）。

    字段只由本模块的作者代码写入，但历史数据、手工改库、Django admin 都可能塞进
    ``avatars/../../elsewhere`` 这类值。**删除与读取之前**都要过这道目录围栏：
    越界值的效果必须等同于「文件不存在」，而不是「删/读 avatars/ 之外的文件」。
    """
    if not relative:
        return None
    root = os.path.abspath(os.path.join(media_root, AVATARS_DIR))
    candidate = os.path.abspath(os.path.join(media_root, relative))
    try:
        inside = os.path.commonpath([candidate, root]) == root
    except ValueError:  # Windows：不同盘符求不出公共前缀
        return None
    return candidate if inside else None


def process_avatar(uploaded_file):
    """校验 + 居中方裁 + 缩到 256×256 + JPEG q85，返回成品字节。

    ``uploaded_file`` 是 Django 的 ``UploadedFile``（有 ``.size`` 与 ``.read()``）。
    只认位图：SVG 没有像素、无法裁剪，Pillow 会以 ``UnidentifiedImageError`` 拒绝。
    """
    declared = getattr(uploaded_file, 'size', None)
    if declared is not None and declared > MAX_AVATAR_BYTES:
        raise AvatarTooLarge(f'{declared} bytes (declared)')

    raw = uploaded_file.read()
    if len(raw) > MAX_AVATAR_BYTES:  # 兜底：调用方给的对象没有可信 size
        raise AvatarTooLarge(f'{len(raw)} bytes (actual)')
    if not raw:
        raise InvalidAvatar('empty payload')

    # 闸门 2 + 3：同一个句柄里先读头判像素，再 verify（verify 不解码像素）。
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            width, height = probe.size
            if width * height > MAX_AVATAR_PIXELS:
                raise InvalidAvatar(
                    f'{width}x{height} exceeds {MAX_AVATAR_PIXELS} pixels')
            probe.verify()
    except _DECODE_ERRORS as exc:
        raise InvalidAvatar('verify failed') from exc

    try:
        with Image.open(io.BytesIO(raw)) as image:
            image.load()  # verify() 只查结构，截断数据在这一步才会炸
            flattened = _flatten_on_white(image)
    except _DECODE_ERRORS as exc:
        raise InvalidAvatar('decode failed') from exc

    square = _center_square(flattened)
    result = square.resize((AVATAR_SIZE, AVATAR_SIZE), Image.Resampling.LANCZOS)

    output = io.BytesIO()
    result.save(output, format='JPEG', quality=JPEG_QUALITY, optimize=True)
    return output.getvalue()


def _flatten_on_white(image):
    rgba = image.convert('RGBA')
    canvas = Image.new('RGB', rgba.size, (255, 255, 255))
    canvas.paste(rgba, mask=rgba.getchannel('A'))
    return canvas


def _center_square(image):
    side = min(image.width, image.height)
    left = (image.width - side) // 2
    top = (image.height - side) // 2
    return image.crop((left, top, left + side, top + side))
