import re

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.db.models import QuerySet

from apps.datafiles.models import DataCombination, DataFile

_CONTROL_OR_SEPARATOR = re.compile(r'[\/\\\x00-\x1f\x7f]')
_BATCH_NAME_INVALID = re.compile(r'[\/\\\x00-\x1f\x7f]')


def normalize_combination_name(raw, max_length=40) -> str:
    if not isinstance(raw, str):
        raise ValueError('组合名必须是字符串')
    value = raw.strip()
    if not value:
        raise ValueError('组合名不能为空')
    if len(value) > max_length:
        raise ValueError(f'组合名最长 {max_length} 字符')
    if _CONTROL_OR_SEPARATOR.search(value):
        raise ValueError('组合名不能包含 /、\\ 或控制字符')
    return value


def normalize_batch_no(raw) -> str:
    if raw is None:
        return ''
    if not isinstance(raw, str):
        raise ValueError('批次号必须是字符串')
    value = raw.strip()
    if len(value) > 40:
        raise ValueError('批次号最长 40 字符')
    if _CONTROL_OR_SEPARATOR.search(value):
        raise ValueError('批次号不能包含 /、\\ 或控制字符')
    return value


def managed_tags_for(
    combination_name: str | None, batch_no: str, kind: str = 'lab',
) -> list[str]:
    if not combination_name:
        return []
    tags = [combination_name]
    # 批次号只属于批次语境：普通组合只维护组合名一个系统标签。
    if kind == 'batch' and batch_no:
        tags.append(f'{combination_name} / {batch_no}')
    return tags


def resolve_batch_no(explicit: str, metadata: dict) -> str:
    if explicit:
        return normalize_batch_no(explicit)
    raw = (metadata or {}).get('lot_id')
    if not isinstance(raw, str):
        return ''
    try:
        return normalize_batch_no(raw)
    except ValueError:
        return ''


def normalize_batch_name(raw):
    if not isinstance(raw, str):
        raise ValueError('批次名必须是字符串')
    value = raw.strip()
    if not value:
        raise ValueError('批次名不能为空')
    if value in ('.', '..'):
        raise ValueError('批次名不能是 . 或 ..')
    if len(value) > 255:
        raise ValueError('批次名最长 255 字符')
    if _BATCH_NAME_INVALID.search(value):
        raise ValueError('批次名不能包含 /、\\ 或控制字符')
    return value


def batch_combination_display_name(owner, batch_name):
    base = normalize_batch_name(batch_name)[:255]
    candidates = [base, f'{base[:250]} (批次)']
    candidates.extend(f'{base[:246]} ({index})' for index in range(2, 1000))
    for candidate in candidates:
        if not DataCombination.objects.filter(
            owner=owner, name_key=candidate.casefold(),
        ).exists():
            return candidate
    raise ValueError('无法生成唯一的批次组合名')


def ensure_batch_combination(owner, batch_name):
    """Create/reuse the batch combination and adopt every current member.

    Adoption closes the delete-combo loop: deleting a batch combination leaves
    its rows with ``combination=NULL`` (``on_delete=SET_NULL``), and an append
    (组合 → 批次组合 → 追加到已有批次) then linked only the files it moved — the
    older members stayed orphaned with no UI able to re-link them, so the combo
    showed partial members/tags. Every call re-links *all* current
    ``(file_type='batch', batch_name=name)`` rows of the owner instead.
    """
    name = normalize_batch_name(batch_name)
    existing = DataCombination.objects.filter(
        owner=owner, kind='batch', batch_name=name,
    ).first()
    if existing is not None:
        _adopt_batch_members(existing, name)
        return existing
    for _attempt in range(5):
        try:
            with transaction.atomic():
                combo = DataCombination.objects.create(
                    owner=owner,
                    kind='batch',
                    batch_name=name,
                    name=batch_combination_display_name(owner, name),
                )
                _adopt_batch_members(combo, name)
                return combo
        except IntegrityError:
            existing = DataCombination.objects.filter(
                owner=owner, kind='batch', batch_name=name,
            ).first()
            if existing is not None:
                _adopt_batch_members(existing, name)
                return existing
    raise IntegrityError('无法创建批次组合')


def _adopt_batch_members(combination, batch_name):
    """Link every existing row of this batch to ``combination``; returns count."""
    return assign_batch_files(
        combination,
        DataFile.objects.filter(
            owner_id=combination.owner_id,
            file_type='batch',
            batch_name=batch_name,
        ),
    )


def assign_batch_files(combination, files):
    """Link the given batch files to ``combination``.

    ``files`` may be a queryset (updated in one statement — a batch can hold
    more rows than SQLite accepts bind variables for a ``pk__in`` list) or an
    iterable of ``DataFile`` instances.
    """
    if isinstance(files, QuerySet):
        return files.update(combination=combination)
    ids = [file.pk for file in files]
    if ids:
        DataFile.objects.filter(pk__in=ids).update(combination=combination)
    return len(ids)


def remove_empty_batch_combination(owner, batch_name):
    if DataFile.objects.filter(
        owner=owner, file_type='batch', batch_name=batch_name,
    ).exists():
        return False
    deleted, _ = DataCombination.objects.filter(
        owner=owner, kind='batch', batch_name=batch_name,
    ).delete()
    return bool(deleted)


def backfill_batch_combinations(owner=None):
    # 「批量操作全有或全无」：一个不可规范化的历史 batch_name 也会让整批回滚，
    # 不能留下前几组已建好的组合和半截挂接。
    with transaction.atomic():
        queryset = DataFile.objects.filter(file_type='batch').exclude(batch_name='')
        if owner is not None:
            queryset = queryset.filter(owner=owner)
        User = get_user_model()
        groups = queryset.order_by().values_list('owner_id', 'batch_name').distinct()
        for owner_id, batch_name in groups.iterator():
            combo = ensure_batch_combination(User.objects.get(pk=owner_id), batch_name)
            DataFile.objects.filter(
                owner_id=owner_id, file_type='batch', batch_name=batch_name,
            ).update(combination=combo)


def validate_combination_membership(combination, files):
    if combination.kind == 'batch':
        return [
            file for file in files
            if file.file_type != 'batch' or file.batch_name != combination.batch_name
        ]
    return [file for file in files if file.file_type != 'single']
