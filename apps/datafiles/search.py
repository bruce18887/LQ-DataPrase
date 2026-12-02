"""File-list keyword search: visible text columns, tags, and numeric ID."""
from __future__ import annotations

from django.db.models import CharField, Q, QuerySet, Value
from django.db.models.functions import Coalesce, Concat

TEXT_LOOKUPS = (
    'filename',
    'program_name',
    'batch_name',
    'sub_batch',
    'product_code',
    'format_type',
    'batch_no',
    'combination__name',
)

MANAGED_TAG_ALIAS = '_search_managed_tag'


def parse_search_terms(raw: str) -> list[str]:
    return [term for term in (raw or '').lower().split() if term]


def annotate_managed_tag(queryset: QuerySet) -> QuerySet:
    return queryset.annotate(**{
        MANAGED_TAG_ALIAS: Concat(
            Coalesce('combination__name', Value('')),
            Value(' / '),
            Coalesce('batch_no', Value('')),
            output_field=CharField(),
        ),
    })


def _manual_tag_ids_by_term(queryset: QuerySet, terms: list[str]) -> dict[str, list[int]]:
    matched = {term: [] for term in terms}
    # 只有带标签的行才需要 Python 扫描；JSON 里的中文/大小写按真实值比。
    for row in queryset.exclude(tags=[]).values('id', 'tags'):
        values = [str(value).lower() for value in (row.get('tags') or [])]
        for term in terms:
            if any(term in value for value in values):
                matched[term].append(row['id'])
    return matched


def _term_q(term: str, manual_tag_ids: list[int]) -> Q:
    query = Q()
    for field in TEXT_LOOKUPS:
        query |= Q(**{f'{field}__icontains': term})
    query |= Q(**{f'{MANAGED_TAG_ALIAS}__icontains': term})
    if term.isdigit() and len(term) <= 18:
        query |= Q(id=int(term))
    if manual_tag_ids:
        query |= Q(id__in=manual_tag_ids)
    return query


def build_search_q(queryset: QuerySet, raw: str) -> Q | None:
    terms = parse_search_terms(raw)
    if not terms:
        return None
    manual = _manual_tag_ids_by_term(queryset, terms)
    query = _term_q(terms[0], manual[terms[0]])
    for term in terms[1:]:
        query &= _term_q(term, manual[term])
    return query
