"""个人中心服务层：文件活动留痕 + 产物落盘登记（spec 2026-12-08 §3/§4）。

贯穿本文件的一条纪律：**记账绝不阻断业务**。对外入口自己吞掉异常
（``IntegrityError`` 是并发撞唯一键的正常结果，其余一律 warning + exc_info），
调用方拿不到异常，最坏情况只是少一条活动行 / 少一条产物。

去重键 = ``(user, day, action, subject_type, subject_key)``（模型的唯一约束）：
同一天对同一目标做同一类动作用一行表达；``subject_name`` 变了只更新那一列，
同一只文件当天改过显示名不该多出一条历史。

产物登记（spec §4，T3）是同文件的第二项职责：``persist_artifact`` 把同步导出的
结果写到 ``MEDIA_ROOT/jobs/<owner_id>/artifacts/<YYYYmmdd_HHMMSS>-<uuid8>/<filename>``
（``Artifact.rel_path`` 存相对 ``MEDIA_ROOT`` 的路径，读侧一律经
``resolve_file_path`` 还原），并在 ``Artifact`` 表登记一行；任一步失败返回
``None``，调用方回退内存流，导出照常 200。发布动作是
``media_guard(context='personal_artifact')`` 内的 ``os.replace``（先写 ``.part``
再发布，同 OPS-6 的 ``runner._write_out``）；站点账本在
``test/backend/test_media_guard_sites.py``，删/挪本函数必须同步那里。

第三项职责是异步作业面（spec §4，T4）：``register_job_artifact`` 把 ``_write_back``
刚写下的作业产物补登成 ``Artifact`` 行（幂等按 ``job_id``，不可登记的 kind 返回
``None``），历史存量由 ``manage.py backfill_job_artifacts`` 回填。它同样只记账：
失败 warning，绝不改作业终态。
"""

import io
import logging
import os
import uuid

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import FileResponse
from django.utils import timezone

from apps.common.media_coordinator import media_guard
from apps.datafiles.models import DataFile
from apps.datafiles.utils import resolve_file_path

from .models import Artifact, FileActivity

logger = logging.getLogger(__name__)

# DRF `view.action` → 活动码（spec §3 的映射表）。表里只放**真实存在**的 action：
# 其余一切（历史上冒出过的 `low_cpk` 一类叫法、前端拼错、将来新加的端点）都按
# `DEFAULT_VIEW_ACTION` 记 —— 宁可归到「单文件分析」也不要丢历史。
ACTION_BY_VIEW_ACTION = {
    # 单文件分析
    'histogram': 'analysis',
    'qqplot': 'analysis',
    'boxplot': 'analysis',
    'serial_distribution': 'analysis',
    'site_stats': 'analysis',
    'param_trend': 'analysis',
    'multi_lot': 'analysis',
    'cpk': 'analysis',
    'uph': 'analysis',
    'detect_fail': 'analysis',
    'bin_stats': 'analysis',
    'bin_trend': 'analysis',
    'correlation_matrix': 'analysis',
    # 晶圆图
    'wafer_map': 'wafer',
    'wafer_map_multi': 'wafer',
    'zonal_yield': 'wafer',
    # SPC
    'spc_capability': 'spc',
    'spc_imr': 'spc',
    # 文件相关性对比（`correlation` 那个 action 是单文件相关矩阵，留在 analysis）
    'file_correlation': 'correlation',
    'file_correlation_serials': 'correlation',
    'file_correlation_export': 'correlation',
}
DEFAULT_VIEW_ACTION = 'analysis'

# 截断上限直接取列宽：改模型时这里跟着走，不存在两份数字漂移。
SUBJECT_KEY_MAX = FileActivity._meta.get_field('subject_key').max_length
SUBJECT_NAME_MAX = FileActivity._meta.get_field('subject_name').max_length


def activity_for_view_action(action):
    """``view.action`` → 活动码；未知 / 空值一律回退 ``analysis``（spec §3）。"""
    return ACTION_BY_VIEW_ACTION.get(action, DEFAULT_VIEW_ACTION)


def record_activity(user, action, *, subject_type, subject_key, subject_name,
                    datafile=None):
    """best-effort 写一条活动（绝不外抛）。

    ``subject_key`` / ``subject_name`` 按列宽截断后再写：权重画图的文件名可达
    255 字符，注入拼接后的 key 会超 128 —— 不截断就是写入直接失败、活动静默丢失。
    """
    if user is None or getattr(user, 'pk', None) is None:
        return
    try:
        key = str(subject_key)[:SUBJECT_KEY_MAX]
        name = str(subject_name)[:SUBJECT_NAME_MAX]
        # 显式 atomic：并发撞键时 get_or_create 的 IntegrityError 在测试的
        # 外层事务里被吞掉会让后续语句报「事务已损坏」，savepoint 把伤害收在段内。
        with transaction.atomic():
            row, created = FileActivity.objects.get_or_create(
                user=user,
                day=timezone.localdate(),
                action=action,
                subject_type=subject_type,
                subject_key=key,
                defaults={'subject_name': name, 'datafile': datafile},
            )
            if not created and row.subject_name != name:
                row.subject_name = name
                row.save(update_fields=['subject_name'])
    except IntegrityError:
        # 并发下两边同时 get_or_create：唯一键由 DB 兜底，后到的那条丢掉即可，
        # 已有行本来就是它对的那一条。
        pass
    except Exception:
        logger.warning(
            'record_activity 失败（action=%s, subject_type=%s, subject_key=%s）',
            action, subject_type, subject_key, exc_info=True)


def _request_view(request):
    """取 DRF 的 ``view``（``parser_context`` 是 initialize_request 建的 dict）。"""
    context = getattr(request, 'parser_context', None)
    if not isinstance(context, dict):
        return None
    return context.get('view')


def record_request_activity(request, datafile):
    """按当前请求的 ``view.action`` 记一条文件活动（绝不外抛）。

    取不到 ``view.action`` 时直接返回：活动码的语义就是 action 名，裸调用 loader
    （内部复用、缓存预热、直调 helper 的测试）没有「用户点了哪个页签」这回事，
    既不记，也**不给 loader 添 SQL** —— 那两条查询预算是被
    ``test/backend/test_analysis_load_db_count.py`` 逐条钉住的契约。
    """
    try:
        user = getattr(request, 'user', None)
        if user is None or not getattr(user, 'is_authenticated', False):
            return
        if datafile is None or getattr(datafile, 'pk', None) is None:
            return
        action = getattr(_request_view(request), 'action', None)
        if not isinstance(action, str) or not action:
            # 这条早退是查询预算契约的守卫：test/backend/test_analysis_load_db_count.py
            # 逐条钉死两条 loader 的语句数（缓存命中只准 1 条 SELECT），没有 action
            # 仍然记账会让那批用例整体转红。
            return
        record_activity(
            user, activity_for_view_action(action),
            subject_type='file',
            subject_key=str(datafile.pk),
            subject_name=datafile.filename,
            datafile=datafile,
        )
    except Exception:
        logger.warning('record_request_activity 失败', exc_info=True)


# ───────────────────────── 产物落盘登记（spec §4，T3） ─────────────────────────

# 列宽即契约：改模型字段时这两个上限跟着走，不存在两份数字漂移（同 SUBJECT_KEY_MAX）。
ARTIFACT_NAME_MAX = Artifact._meta.get_field('display_name').max_length    # 255
ARTIFACT_LABEL_MAX = Artifact._meta.get_field('source_label').max_length   # 255
# 单段文件名的**字节**上限：POSIX (NAME_MAX) 与 NTFS 都是 255 字节 / UTF-16 单元；
# 留 ``.part`` 后缀（5 字节）的余量后取 250。列宽 255 仍是字符口径的第二道约束。
ARTIFACT_NAME_BYTE_MAX = 250


def artifacts_root(owner_id):
    """该用户的产物**写入根**（绝对路径）：``MEDIA_ROOT/jobs/<owner_id>/artifacts``。

    与作业产物同族（``jobs/<owner>/...``）；下载端的路径围栏是更外层的
    ``jobs/<owner_id>/`` 前缀（覆盖本目录与作业类产物的 ``jobs/<owner_id>/<job_pk>/``
    目录），本目录只是该前缀下的 ``artifacts/`` 子树。
    每次导出在其下新开一个 ``<stamp>-<uuid8>`` 子目录 —— 同名文件两次导出不会
    撞 ``rel_path`` 唯一键，重试也天然幂等（每次都是新路径）。
    """
    return os.path.join(str(settings.MEDIA_ROOT), 'jobs', str(owner_id), 'artifacts')


def _truncate_bytes(text, limit):
    """把 ``text`` 截到 ``os.fsencode`` 后的字节数 ≤ ``limit``。

    逐字符累加而不是「先编码再切」：先切字节再 ``fsdecode`` 会把一个多字节字符劈成
    半个序列（POSIX 的 surrogateescape 甚至会把它当合法名写进盘），换机器/换文件名
    就是 ENAMETOOLONG 或乱码。名字最长几百字符，O(n) 足够。
    """
    if len(os.fsencode(text)) <= limit:
        return text
    used = 0
    for index, char in enumerate(text):
        size = len(os.fsencode(char))
        if used + size > limit:
            return text[:index]
        used += size
    return text


def _artifact_filename(filename):
    """下载名 → 盘上文件名：basename 化、按单段字节截断、空值兜底。

    本仓调用方给的都是 ``render_export_filename`` 清洗过的名字（Windows 非法字符已换
    ``_``）；这里再做 basename 与截断只防两类直调：``..`` 穿出 stamped 目录，以及
    超过文件系统单段上限的写入失败。上限按**字节**（``os.fsencode``）而不是字符：
    POSIX 的 NAME_MAX 是 255 字节，120 个汉字按字符截到 255 会写出 765 字节的名字
    ⇒ ``ENAMETOOLONG``、产物静默丢失。扩展名完整保留（主体先按 250 − 扩展名 字节
    截断），截断处不撕裂多字节字符。截断后再 rstrip 一次：Windows 会把结尾的
    ``.``/空格 静默吃掉，那会让盘上名与 ``display_name`` 分家。
    """
    name = os.path.basename(str(filename or '').replace('\\', '/')).strip()
    name = name.rstrip('. ')
    if name in ('', '.', '..'):
        name = 'artifact'

    root, ext = os.path.splitext(name)
    root_limit = ARTIFACT_NAME_BYTE_MAX - len(os.fsencode(ext))
    if root_limit <= 0:
        # 扩展名自己顶满预算（异常输入）：退回整体字节截断，不再保后缀。
        return _truncate_bytes(name, ARTIFACT_NAME_BYTE_MAX).rstrip('. ') or 'artifact'
    body = _truncate_bytes(root, root_limit).rstrip('. ')
    name = (body or 'artifact') + ext
    # 列宽（255 字符）是第二道约束：字节截断后必然满足，留着表达「列宽即契约」。
    return name[:ARTIFACT_NAME_MAX] or 'artifact'


def persist_artifact(owner, kind, filename, content, source_label=''):
    """同步导出的统一落盘入口：文件 + ``Artifact`` 行，best-effort（绝不外抛）。

    落盘纪律沿用 OPS-6（``apps/jobs/runner.py::_write_out`` 的既有形态）：先写
    ``<filename>.part``，再在 ``media_guard(context='personal_artifact')`` 内一次
    ``os.replace`` 发布 —— 最终名下只可能出现「还没有」与「完整」两种状态，备份 tar
    拍不到半截产物。站点登记在 ``test/backend/test_media_guard_sites.py`` 的账本里，
    删/挪本函数必须同步那里。

    返回 ``None`` 表示产物层失败（任一步）：日志留 warning + exc_info，调用方必须
    回退为内存流响应 —— 导出照常 200，产物层失败不上升为业务失败（spec §4 的降级承诺）。
    """
    if owner is None or getattr(owner, 'pk', None) is None:
        logger.warning('persist_artifact 跳过：owner 无效（kind=%s）', kind)
        return None

    final_path = None
    part_path = None
    try:
        name = _artifact_filename(filename)
        stamp = timezone.localtime().strftime('%Y%m%d_%H%M%S')
        rel_path = f'jobs/{owner.pk}/artifacts/{stamp}-{uuid.uuid4().hex[:8]}/{name}'
        final_path = resolve_file_path(rel_path)
        os.makedirs(os.path.dirname(final_path), exist_ok=True)
        # 传输/写 staging 在锁外（持锁时间只覆盖发布本身，media_coordinator 规则 3）。
        # name 已按 250 字节截断 ⇒ ``name + '.part'`` 必落在单段 255 之内，不需要借位
        # （借位会让 staging 名与最终名不同，调试时容易把两者当成两件事）。
        part_path = os.path.join(os.path.dirname(final_path), name + '.part')
        with open(part_path, 'wb') as handle:
            handle.write(content)
        with media_guard(context='personal_artifact'):
            os.replace(part_path, final_path)
        artifact = Artifact.objects.create(
            owner=owner,
            kind=kind,
            display_name=name,
            rel_path=rel_path,
            size_bytes=os.path.getsize(final_path),
            source_label=str(source_label or '')[:ARTIFACT_LABEL_MAX],
        )
        return artifact
    except Exception:
        logger.warning(
            'persist_artifact 失败（kind=%s, filename=%s）', kind, filename, exc_info=True)
        _cleanup_failed_artifact(part_path, final_path)
        return None


def _cleanup_failed_artifact(part_path, final_path):
    """失败回收（best-effort，绝不掩盖「返回 None」这个对外结果）。

    ``.part`` 直删：最终名从未出现，且失败清理绝不能被锁超时挡住（与
    ``runner._discard_part`` / ``media_publish.discard_media_part`` 同一条登记理由）。
    已发布的最终名走受锁原语 ``remove_media_files``（与上传回滚同口径）；拿不到锁时
    只剩 warning + 孤儿文件，由下一轮一致性/保留期清理收敛。
    """
    try:
        if part_path and os.path.exists(part_path):
            os.remove(part_path)
    except OSError:
        logger.warning('产物 staging 残片清理失败：%s', part_path, exc_info=True)
    if not final_path or not os.path.exists(final_path):
        return
    try:
        # 函数内 import：apps.datafiles.views 包的 __init__ 会拉起整组视图，服务层
        # 顶层不该背这份重量；失败路径上跑一次也不进热路径。
        from apps.datafiles.views.media_publish import remove_media_files
        remove_media_files([final_path])
    except Exception:
        logger.warning('已发布产物回收失败：%s', final_path, exc_info=True)


def artifact_file_response(artifact, filename, content_type, content):
    """产物优先从磁盘流回；文件不可读时回退内存字节。

    两路响应的下载语义完全一致（``as_attachment`` + 同一 ``filename``），区别只在
    数据源 —— 导出结果不因产物层失败而失败，也不因保留期清理与下载并发而 500。
    """
    if artifact is not None:
        try:
            return FileResponse(
                open(resolve_file_path(artifact.rel_path), 'rb'),
                as_attachment=True, filename=filename, content_type=content_type)
        except OSError:
            logger.warning(
                '产物重开失败，回退内存流：%s', artifact.rel_path, exc_info=True)
    return FileResponse(io.BytesIO(content), as_attachment=True,
                        filename=filename, content_type=content_type)


def artifact_payload(artifact):
    """列表行载荷（spec §4）：``size_bytes`` 是登记值，文件丢了置 null 且不可下载。"""
    try:
        exists = os.path.isfile(resolve_file_path(artifact.rel_path))
    except OSError:
        exists = False
    return {
        'id': artifact.pk,
        'kind': artifact.kind,
        'display_name': artifact.display_name,
        'size_bytes': artifact.size_bytes if exists else None,
        'source_label': artifact.source_label,
        'created_at': artifact.created_at.isoformat() if artifact.created_at else None,
        'downloadable': exists,
    }


# ─────────────────── 作业完成登记（spec §4，T4：异步作业面） ───────────────────

# 可登记的 kind = 产物词表 **去掉 sftp_download**：下载的结果本身就是数据文件，
# 再登记一份产物只会在列表里多一条不可读的重复项。词表只有 `Artifact.KINDS` 一处，
# 未知 kind（遗留行 / 前端拼错）自然落在集合外 ⇒ 不写。
JOB_ARTIFACT_KINDS = frozenset(kind for kind, _label in Artifact.KINDS) - {'sftp_download'}
ARTIFACT_REL_MAX = Artifact._meta.get_field('rel_path').max_length    # 512
LABEL_JOINER = '、'
LABEL_MAX_ITEMS = 3


def _media_relative(abs_path):
    """产物绝对路径 → 相对 ``MEDIA_ROOT`` 的 ``rel_path``（口径对齐 ``executor._relativize``）。

    ``Artifact.rel_path`` 与作业行 ``result_path`` 必须指同一个字符串（判据
    ``test_successful_write_back_records_artifact`` 直接比对两者）：读侧一律经
    ``resolve_file_path`` 还原，而它把**相对**路径拼回 ``MEDIA_ROOT`` —— 若这里给
    ``../..`` 形态的相对路径，同一行在两个端点会指向两处。所以用与 executor 相同的
    「MEDIA_ROOT 前缀切片」，不用 ``os.path.relpath``（后者在 MEDIA_ROOT 之外会给出
    ``..``）。前缀不匹配（不该发生：作业产物都写在 ``MEDIA_ROOT/jobs`` 下）时原样
    返回绝对路径，与 ``store_file_path`` 的容忍口径一致。
    """
    if not abs_path:
        return ''
    media = str(settings.MEDIA_ROOT).rstrip('\\/')
    if media and abs_path.startswith(media):
        rel = abs_path[len(media):].lstrip('\\/')
        if rel:
            return rel
    return abs_path


def _source_label_from_params(job):
    """从作业参数快照拼 ``source_label``：最多 3 个文件名，超出追加「等」。

    参数只认 ``file_id``（单文件导出）与 ``file_ids``（多片导出）—— 都是提交那一刻
    的纯数据快照（``apps/jobs/views.py``）。按参数里的顺序查 ``DataFile``（一次
    ``in_bulk``），文件已删 / id 不是正整数 / 参数缺失都只是查不到 ⇒ 留空，
    绝不阻断登记。总长按列宽截断。
    """
    params = job.params if isinstance(job.params, dict) else {}
    raw_ids = []
    single = params.get('file_id')
    if single is not None:
        raw_ids.append(single)
    many = params.get('file_ids')
    if isinstance(many, (list, tuple)):
        raw_ids.extend(many)
    ids = []
    for value in raw_ids:
        try:
            file_id = int(value)
        except (TypeError, ValueError):
            continue
        if file_id > 0 and file_id not in ids:
            ids.append(file_id)
    if not ids:
        return ''
    rows = DataFile.objects.filter(pk__in=ids).in_bulk()
    names = [rows[file_id].filename for file_id in ids if file_id in rows]
    if not names:
        return ''
    label = LABEL_JOINER.join(names[:LABEL_MAX_ITEMS])
    if len(names) > LABEL_MAX_ITEMS:
        label += '等'
    return label[:ARTIFACT_LABEL_MAX]


def register_job_artifact(job, out_path):
    """作业完成后登记一条产物行（``_write_back`` 与历史回填命令共用，best-effort）。

    幂等按 ``job_id``（``Artifact.job`` 是一对一）：已有行**原样返回** —— 回填重跑
    与 ``_write_back`` 重试都不会多出一条，也不靠 ``rel_path`` 唯一键撞库。
    不可登记的 kind 直接返回 ``None`` 且不写行。任一步失败（文件不在盘上、取大小
    失败、写库失败）一律 warning + ``None``：作业终态已由调用方落库，产物层失败
    不该有第二条错误通路（与 ``persist_artifact`` 同一条降级承诺）。
    """
    if job is None or getattr(job, 'pk', None) is None:
        return None
    if job.kind not in JOB_ARTIFACT_KINDS:
        return None
    try:
        existing = Artifact.objects.filter(job_id=job.pk).first()
        if existing is not None:
            return existing
        rel_path = _media_relative(str(out_path or ''))
        if not rel_path or len(rel_path) > ARTIFACT_REL_MAX:
            logger.warning(
                'register_job_artifact 跳过：产物路径无效（job=%s, out_path=%s）',
                job.pk, out_path)
            return None
        # result_name 缺失（历史行）时回落盘上文件名：两者在正常路径下同值。
        display_name = str(job.result_name or os.path.basename(rel_path))
        artifact, _created = Artifact.objects.get_or_create(
            job_id=job.pk,
            defaults={
                'owner_id': job.owner_id,
                'kind': job.kind,
                'display_name': display_name[:ARTIFACT_NAME_MAX],
                'rel_path': rel_path,
                'size_bytes': os.path.getsize(out_path),
                'source_label': _source_label_from_params(job),
            },
        )
        return artifact
    except Exception:
        logger.warning(
            'register_job_artifact 失败（job=%s, kind=%s, out_path=%s）',
            getattr(job, 'pk', None), getattr(job, 'kind', ''), out_path,
            exc_info=True)
        return None
