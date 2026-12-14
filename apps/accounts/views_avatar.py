"""头像上传/删除端点（spec 2026-11-28 §3.6）。

**不新增公开 media 路由**：图片只以 data URL 从 ``/auth/profile/`` 与
``POST /auth/avatar/`` 返回，数据目录不对外暴露。

写盘用「同目录临时文件 → ``os.replace``」：``os.replace`` 在同一文件系统内是原子的，
因此并发的两个 PUT 不会出现「读到的头像半截新旧混合」；临时文件与成品同目录是关键
（跨盘 replace 退化成 copy+delete，仍可能被读到旧内容）。
"""
import base64
import os
import tempfile

from django.conf import settings
from django.utils import timezone
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common import active_temp
from apps.common.errors import error_response

from .avatar import (
    AVATARS_DIR,
    AvatarTooLarge,
    InvalidAvatar,
    JPEG_DATA_URL_PREFIX,
    process_avatar,
    resolve_avatar_file,
)


def avatar_relative_path(user):
    """落库的相对路径：``avatars/<user_id>.jpg``（用 '/'，Windows 也能被 os.path.join 消费）。"""
    return f'{AVATARS_DIR}/{user.pk}.jpg'


def data_url_from_bytes(payload):
    return JPEG_DATA_URL_PREFIX + base64.b64encode(payload).decode('ascii')


def _atomic_write(media_root, relative, payload):
    destination = os.path.join(media_root, relative)
    directory = os.path.dirname(destination)
    os.makedirs(directory, exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=directory, prefix='.avatar-', suffix='.tmp')
    # 头像原子写不经过 media_publish 原语：注册与出册都只能接在本函数身上。
    active_temp.register(temporary)
    try:
        with os.fdopen(handle, 'wb') as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, destination)
    except BaseException:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise
    finally:
        active_temp.unregister(temporary)


def _remove_avatar_file(relative):
    """只删 ``avatars/`` 下的文件：字段值虽由本模块写入，也不让它在别处生效。

    越界值（``avatars/../../x``、绝对路径）经 :func:`resolve_avatar_file` 一律变成
    「没有文件」，因此 DELETE 对这类脏数据仍是幂等的 200，不会顺手删掉别处的东西。
    """
    path = resolve_avatar_file(settings.MEDIA_ROOT, relative)
    if path is None:
        return
    try:
        os.remove(path)
    except OSError:  # 不存在、被占用、是目录……删除失败都不该把 DELETE 打成 500
        pass


class AvatarView(APIView):
    """``POST``（multipart ``file``）→ ``{avatar: dataURL}``；``DELETE`` → ``{avatar: null}``。

    两端都只作用于 ``request.user``：路径里没有 user_id，别人的头像既读不到也删不掉。
    """

    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        upload = request.FILES.get('file')
        if upload is None:
            return error_response('invalid_avatar', '未收到头像文件')
        try:
            payload = process_avatar(upload)
        except AvatarTooLarge:
            return error_response('avatar_too_large', '头像图片不能超过 2MB')
        except InvalidAvatar:
            return error_response('invalid_avatar', '文件不是有效的图片')

        relative = avatar_relative_path(request.user)
        _atomic_write(settings.MEDIA_ROOT, relative, payload)
        request.user.avatar_path = relative
        request.user.avatar_updated_at = timezone.now()
        request.user.save(update_fields=['avatar_path', 'avatar_updated_at'])
        return Response({'avatar': data_url_from_bytes(payload)})

    def delete(self, request):
        user = request.user
        if user.avatar_path:
            _remove_avatar_file(user.avatar_path)
        if user.avatar_path or user.avatar_updated_at is not None:
            user.avatar_path = ''
            user.avatar_updated_at = None
            user.save(update_fields=['avatar_path', 'avatar_updated_at'])
        return Response({'avatar': None})
