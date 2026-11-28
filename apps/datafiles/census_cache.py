"""测试项普查（有效 / 仅本项 Fail / 总 Fail）的进程内缓存。

普查是「解析后帧 + 失败集合」的纯函数：查看数据首包（include_counts=1 时才取）
与仪表板 summary 对同一只文件给出的读数必须逐位相同，而且两者各自都会打这个文件。``calculate_test_item_census``
在宽表上是全列扫描（2026-11-27 实测 1700 列 × 5000 行 ≈ 118ms 快路径），旧实现
每次 page==1 都重算一遍 —— 切回查看数据页就是再付一次。

缓存键与解析缓存、fail 缓存**同源**：``(绝对路径, 盘上 mtime_ns, format_type)``。
成功值随文件内容自动失效；``clear_parse_cache()`` 不会清这里（两者生命周期独立，
普查值很小、按自己的 4MB 预算淘汰），测试可显式调用
:func:`clear_test_item_census_cache`。

单飞与字节预算复用 ``services._BytesLRUCache``（与 fail 缓存同一实现）：
同一 key 的并发 miss 只算一次。为什么不放在 ``apps/analysis/...``：该包已被
``datafiles.services`` 导入，反向依赖会成环；本模块只做缓存壳，口径仍在
``analysis.services.statistics.limits``。
"""
import os

from apps.analysis.services.statistics import calculate_test_item_census
from apps.datafiles.services import _BytesLRUCache, get_cached_fail_data
from apps.datafiles.utils import resolve_file_path

#: 普查值 ≈ 参数数 × 每项三个计数（1728 列约 300KB），4MB 可容十余只宽文件。
CENSUS_CACHE_BUDGET_BYTES = 4 * 1024 * 1024

_census_cache = _BytesLRUCache(CENSUS_CACHE_BUDGET_BYTES)


def _census_value_bytes(census) -> int:
    return 256 + 128 * len(census or {})


def _census_key(datafile):
    abs_path = resolve_file_path(datafile.file_path)
    try:
        mtime_ns = os.stat(abs_path).st_mtime_ns
    except OSError:
        mtime_ns = 0
    return (abs_path, mtime_ns, getattr(datafile, 'format_type', None))


def get_cached_test_item_census(datafile, df, metadata):
    """返回 ``{param: {valid_count, only_item_fail_count, total_fail_count,
    total_fail_percentage}}``；每只文件每个内容版本只算一次。

    fail 缓存的命中与失败形状由 ``get_cached_fail_data`` 负责：命中时不再重扫红格；
    取不到时与既有降级路径一致 —— 让普查自己现算一次 ``detect_fail_data``。
    """
    key = _census_key(datafile)

    def compute():
        fail_indices, _cols, fail_cells, _borderline = get_cached_fail_data(
            datafile.id, getattr(datafile, 'owner_id', 0), datafile)
        if fail_cells is None:
            return calculate_test_item_census(
                df, metadata, include_total_fail=True)
        return calculate_test_item_census(
            df, metadata, fail_indices=fail_indices, fail_cells=fail_cells,
            include_total_fail=True)

    return _census_cache.get_or_compute(
        key, compute, size_of=_census_value_bytes)


def clear_test_item_census_cache() -> None:
    _census_cache.clear()
