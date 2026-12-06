"""仪表板单文件汇总的可复用计算（从 views.py 抽出，供 API 与 HTML 报告共用）。

单一数据源：`DashboardSummaryView` 与 HTML 报表都调用 `compute_dashboard_summary`，
避免两处各自组装 payload 造成数字漂移。
"""

import logging
import math
import os

import pandas as pd

from apps.analysis.services.statistics import (
    calculate_fail_bin_statistics,
    calculate_test_item_census,
    get_site_column,
    get_columns_with_limits,
    compute_site_yield_data,
    get_bin_column_name,
    compute_pass_yield,
    filter_finite,
)
from apps.analysis.services.statistics.helpers import dedupe_by_coordinate
from apps.common.keyed_lru import KeyedLRU
from apps.datafiles.utils import resolve_file_path

logger = logging.getLogger(__name__)

# 汇总结果缓存：进程内 LRU（容量 32 条），实现复用 `apps/common/keyed_lru.py`。
# 不用 functools.lru_cache —— df 不可 hash，且这里需要按条数淘汰与整体清空。
# 多线程并发访问（Django 线程池）下由 `KeyedLRU` 的 Condition 保护：命中即刷新顺序、
# 超 32 条逐最久未用的一项、同 key 的并发 miss 只算一次；值本身是只读 payload。
_SUMMARY_CACHE_MAX_SIZE = 32
_summary_cache = KeyedLRU(_SUMMARY_CACHE_MAX_SIZE)


def clean_data(data):
    """`apps.analysis.views._helpers.clean_data` 的**本模块绑定**（NaN/±inf → None）。

    为什么不写成文件头那句 `from apps.analysis.views._helpers import clean_data`：
    `apps.analysis.views.__init__` 会连带拉起 DRF 视图与模型，而 `apps/jobs/runner.py`
    要在**没有 Django 的子进程**里 import 本模块（`apps.jobs` 有两条用例钉死
    「worker 侧模块必须脱离 Django 可导入」）——模块级 import 直接把 worker 炸掉。
    所以这里把 import 延迟到调用点，但名字**仍绑在本模块上**：写入侧的清洗调用与
    测试的 `mock.patch.object(dash_services, 'clean_data', …)` 都走这只绑定（R6③）。
    纯转发、无副作用，与 `_helpers` 那份逐字同语义。
    """
    from apps.analysis.views._helpers import clean_data as _helpers_clean_data
    return _helpers_clean_data(data)


def compute_bin_site_table(df, format_type, site_col):
    """计算Bin×Site交叉表"""
    if not site_col or site_col not in df.columns:
        return [], []

    bin_col = get_bin_column_name(format_type)
    if bin_col not in df.columns:
        return [], []

    try:
        # 使用pandas crosstab生成交叉表
        cross_table = pd.crosstab(
            df[bin_col],
            df[site_col],
            margins=True,
            margins_name='ALL'
        )

        # 转换为前端需要的格式
        bin_site_columns = [str(col) for col in cross_table.columns if col != 'ALL']
        bin_table_data = []

        for bin_value in cross_table.index:
            if bin_value == 'ALL':
                row = {'bin': 'Total'}
            else:
                try:
                    row = {'bin': f'Bin {int(float(bin_value))}'}
                except (ValueError, TypeError):
                    row = {'bin': f'Bin {bin_value}'}

            for col in cross_table.columns:
                if col == 'ALL':
                    row['all_site'] = int(cross_table.loc[bin_value, col])
                else:
                    row[str(col)] = int(cross_table.loc[bin_value, col])

            bin_table_data.append(row)

        return bin_table_data, bin_site_columns
    except Exception as e:
        logger.warning(f"compute_bin_site_table failed: {e}")
        return [], []


def _has_valid_limit(limit_str) -> bool:
    """规格限字符串是否为有效值（非空且非 NaN/None/N/A 等关键字）。"""
    if limit_str is None:
        return False
    s = str(limit_str).strip()
    return bool(s) and s.lower() not in ('', 'nan', 'none', 'n/a')


def compute_test_item_overview(df, metadata, fail_stats, thresholds=None):
    """合并「CPK 参数表」与「Fail 测试项明细」：一行一个测试项。

    ``thresholds``（CpkThresholds）= 当前账号的 CPK 分级阈值，决定 cpk_level /
    cpk_color；None 时用默认 1.67/1.33/1.0。

    行集 = 有规格限的参数（全部，不再 Top10）∪ 出现 Fail 的测试项；
    行序 = df.columns 原始顺序（前端默认排序）。
    无规格限的 fail 项：统计列返回 None（前端显示 N/A）；
    无 fail 的参数：fail_count / percentage 返回 0。
    """
    from apps.analysis.services.statistics import compute_cpk, resolve_spec_limits
    from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS

    th = thresholds or DEFAULT_CPK_THRESHOLDS

    # 限值判定沿用原 compute_parameter_summary 的宽松语义：单边限参数也保留
    # （缺失侧以 -inf/+inf 传入 compute_cpk 计算单边 CPK，输出时转 None）。
    fail_set = set(fail_stats)
    rows = []

    for param in df.columns:
        has_valid_lsl = _has_valid_limit(metadata.get('mins', {}).get(param, ''))
        has_valid_usl = _has_valid_limit(metadata.get('maxs', {}).get(param, ''))
        is_limit_param = has_valid_lsl or has_valid_usl

        if not is_limit_param and param not in fail_set:
            continue

        row = {
            'name': param,
            'data_count': 0,
            'mean': None, 'std': None, 'min': None, 'max': None, 'range': None,
            'lsl': None, 'usl': None,
            'cpk': None, 'cpk_level': None, 'cpk_color': None,
            'unit': metadata.get('units', {}).get(param, ''),
            'fail_count': int(fail_stats.get(param, {}).get('fail_count', 0)),
            # 透传 limits 已保 6 位小数的值，不再二次 round(…, 2)（0.002% 会被再吞一次）
            'percentage': float(fail_stats.get(param, {}).get('percentage', 0.0)),
            # 总 Fail（含同时在其他项失败）：与「仅本项 Fail」并列展示，避免后者被误读为全部失败
            'total_fail_count': int(fail_stats.get(param, {}).get('total_fail_count', 0)),
            'total_fail_percentage': float(
                fail_stats.get(param, {}).get('total_fail_percentage', 0.0)),
        }

        if is_limit_param:
            try:
                series = df[param]
                if isinstance(series, pd.DataFrame):  # 重复列名兜底，取第一列
                    series = series.iloc[:, 0]
                # filter_finite 而非 to_numeric().dropna()：dropna 只滤 NaN 不滤 ±inf，
                # 而 ATE 把超量程读数写成字面 `inf` 时 pd.to_numeric 认它是合法浮点
                # （真实案例 BPD96079 / ETS88 / PG_RES 一列一格）—— mean 变 inf、
                # std(ddof=0) 变 nan，DRF 严格渲染器随后 500 整个仪表板。
                # 与分析页 25 个统计站点同源：非有限读数不参与统计。
                data_series = filter_finite(series)
                if len(data_series) > 0:
                    row['data_count'] = int(len(data_series))
                    row['mean'] = round(float(data_series.mean()), 4)
                    row['std'] = round(float(data_series.std(ddof=0)), 4)
                    # min/max 只取一次原始值，range 由同一组值相减（避免二次取极值口径漂移）
                    min_v = float(data_series.min())
                    max_v = float(data_series.max())
                    row['min'] = round(min_v, 4)
                    row['max'] = round(max_v, 4)
                    row['range'] = round(max_v - min_v, 4)

                    # resolve_spec_limits 对缺失/占位/字面 'Min'/'Max' 返回 None。
                    # 旧写法用 parse_limit_string(..., 0.0, 0.0) + _has_valid_limit，
                    # 而 _has_valid_limit 只排除 ''/nan/none/n/a，**不排除 'Min'/'Max'**
                    # —— 于是这类参数把数据自身极值当 LSL/USL，CPK 数学上必然
                    # ≤ 0.5 而永远判红。此处沿用本函数既有约定：缺失侧以
                    # -inf/+inf 传入 compute_cpk 算单边 CPK，输出时转 None。
                    # 注意：行集口径（_has_valid_limit）刻意未改，只修限值取值，
                    # 以保证测试项总览表的行数与既有 e2e 断言不变。
                    lsl_raw, usl_raw = resolve_spec_limits(metadata, param)
                    lsl = float('-inf') if lsl_raw is None else lsl_raw
                    usl = float('inf') if usl_raw is None else usl_raw
                    row['lsl'] = round(lsl, 4) if lsl != float('-inf') else None
                    row['usl'] = round(usl, 4) if usl != float('inf') else None

                    if not (lsl == float('-inf') and usl == float('inf')):
                        cpk_result = compute_cpk(row['mean'], row['std'], lsl, usl,
                                                 **th.as_kwargs())
                        if math.isfinite(cpk_result['cpk']):  # 防 inf 破坏 JSON
                            row['cpk'] = round(cpk_result['cpk'], 3)
                            row['cpk_level'] = cpk_result['cpk_level']
                            row['cpk_color'] = cpk_result['cpk_color']
            except Exception as e:
                logger.warning(f"compute_test_item_overview failed for {param}: {e}")

        rows.append(row)

    return rows


def _derive_param_stats(overview_rows):
    """从 overview 派生原 param_stats 字段契约（CPK 升序，最差在前）。

    与旧 compute_parameter_summary 的键集/舍入一致，compute_quality_alerts
    依赖其 cpk 键；从 overview 派生保证两处数据不会漂移。
    """
    return sorted(
        (
            {
                'param': r['name'], 'mean': r['mean'], 'std': r['std'],
                'cpk': r['cpk'], 'cpk_level': r['cpk_level'], 'cpk_color': r['cpk_color'],
                'unit': r['unit'], 'lsl': r['lsl'], 'usl': r['usl'],
            }
            for r in overview_rows if r['cpk'] is not None
        ),
        key=lambda x: x['cpk'],
    )


def compute_quality_alerts(yield_pct, param_stats, site_yield_data, thresholds=None):
    """生成质量警报

    ``thresholds``（CpkThresholds）里的 B 阈就是「低 CPK」警报的判定线，与
    分析页「仅低 CPK 项」筛选、总览表分级共用同一个账号设置值；文案内插该值，
    不再写死 1.33（否则用户改了阈值后警报与界面判定线不一致）。
    """
    from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS

    cpk_b = (thresholds or DEFAULT_CPK_THRESHOLDS).cpk_b
    alerts = []

    # 警报1：低良率
    if yield_pct < 90:
        alerts.append({
            'level': 'error',
            'type': 'low_yield',
            'message': f'整体良率过低: {yield_pct:.2f}% (目标: ≥90%)',
        })
    elif yield_pct < 95:
        alerts.append({
            'level': 'warning',
            'type': 'low_yield',
            'message': f'良率需要关注: {yield_pct:.2f}% (目标: ≥95%)',
        })

    # 警报2：低CPK参数
    low_cpk_params = [p for p in param_stats if p['cpk'] < cpk_b]
    if low_cpk_params:
        alerts.append({
            'level': 'warning',
            'type': 'low_cpk',
            'message': f'{len(low_cpk_params)}个参数CPK不足 (CPK < {cpk_b:g})',
            'params': [p['param'] for p in low_cpk_params[:3]]
        })

    # 警报3：Site间差异大
    if site_yield_data and len(site_yield_data) > 1:
        yields = []
        for s in site_yield_data:
            if s['Site'] != 'ALL':
                try:
                    yields.append((float(s['Yield']), s['Site']))
                except (ValueError, TypeError):
                    continue

        if len(yields) > 1:
            yields.sort(key=lambda x: x[0])
            yield_diff = yields[-1][0] - yields[0][0]
            if yield_diff > 5:
                alerts.append({
                    'level': 'warning',
                    'type': 'site_variation',
                    'message': f'Site间良率差异过大: {yield_diff:.2f}%',
                    'max_site': yields[-1][1],
                    'min_site': yields[0][1]
                })

    return alerts


def compute_dashboard_summary(df, datafile, fmt, metadata, thresholds=None,
                              census=None):
    """组装仪表板单文件汇总 payload（`/summary/` 响应体同形）。

    ``thresholds`` = 当前账号 CPK 分级阈值（get_cpk_thresholds(user)）；None 用默认。
    ``census`` = 可选的测试项普查结果（含 total_fail 字段）；API 路径由
    ``get_dashboard_summary`` 传入进程内缓存的那份，HTML 报告/测试直接调用时
    本函数自己算一遍（此时不依赖 datafile 的磁盘路径，兼容纯内存调用方）。

    良率口径按 die 算：CP 重测记录只保留每个坐标的最新一条，Bin 统计、
    ``compute_pass_yield``、Site 良率与质量警报都基于去重后的 df，``total_rows``
    也是去重后的 die 数；``test_item_overview`` / 参数普查仍按原始记录（参数分析
    不去重，用户已定范围），payload 顶层带回 ``dedupe`` 供前端提示。
    """
    raw_df = df
    df, dedupe = dedupe_by_coordinate(df)
    total_rows = df.shape[0]
    bin_stats = calculate_fail_bin_statistics(df, metadata)
    site_col = get_site_column(df)

    yield_result = compute_pass_yield(bin_stats, total_rows)
    total_pass = yield_result['pass_count']
    fail_count = yield_result['fail_count']
    yield_pct = yield_result['yield_pct']

    bin_pie_data = []
    for bv, s in bin_stats.items():
        try:
            label = f"Bin {int(float(bv))}" if bv is not None else "Bin 0"
        except Exception:
            label = f"Bin {bv}"
        bin_pie_data.append({'name': label, 'value': s['count']})

    site_yield_data = []
    if site_col:
        bin_col = get_bin_column_name(fmt)
        if bin_col in df.columns:
            try:
                yd = compute_site_yield_data(df, bin_col, site_col)
                site_yield_data = yd.get('yield_data', [])
            except Exception as e:
                logger.warning(f"compute_site_yield_data failed: {e}")

    # 仪表板 Fail 口径 = 「仅本项 Fail」（2026-11-26 设计）：fail_count 取该行
    # 失败格恰为本项的个数，percentage 的分母是同项有效到达数 valid_count，
    # 不再是失败事件总份额。2026-11-27 起同时下发 total_fail_count / total_fail_percentage
    # （总 Fail，含多因失败），供总览并列展示；排行仍按 only 计数降序。
    # test_item_overview 行序仍是 df 列序（见 compute_test_item_overview）。
    # API 路径的普查按内容坐标缓存（每文件一次），与查看数据首包共用同一份结果。
    if census is None:
        census = calculate_test_item_census(
            raw_df, metadata, include_total_fail=True)
    census_stats = {}
    for param, counts in census.items():
        only = int(counts['only_item_fail_count'])
        total = int(counts.get('total_fail_count', 0))
        if only <= 0 and total <= 0:
            continue
        valid = int(counts['valid_count'])
        census_stats[param] = {
            'fail_count': only,
            'percentage': round(only / valid * 100, 6) if valid else 0.0,
            'total_fail_count': total,
            'total_fail_percentage': float(
                counts.get('total_fail_percentage', 0.0)),
        }
    only_stats = {
        p: v for p, v in census_stats.items() if v['fail_count'] > 0}
    test_item_stats = dict(sorted(
        only_stats.items(), key=lambda kv: kv[1]['fail_count'], reverse=True))
    fail_test_items = [
        {'name': k, 'fail_count': v['fail_count'], 'percentage': v['percentage']}
        for k, v in list(test_item_stats.items())[:20]
    ]

    numeric_cols = [c for c in df.columns if df[c].dtype in ('int64', 'float64')]
    cols_with_limits = get_columns_with_limits(df, metadata)

    # 计算Bin×Site交叉表
    bin_table_data, bin_site_columns = compute_bin_site_table(df, fmt, site_col)

    # 合并参数CPK统计与Fail测试项明细为测试项总览（行序=原始列序）
    # CPK 分级阈值取当前账号的系统设置，与「低 CPK」警报判定线同源，
    # 避免总览说 A 级而警报按 1.33 判。
    test_item_overview = compute_test_item_overview(
        raw_df, metadata, census_stats, thresholds=thresholds)
    param_stats = _derive_param_stats(test_item_overview)

    # 生成质量警报
    quality_alerts = compute_quality_alerts(
        yield_pct, param_stats, site_yield_data, thresholds=thresholds)

    return {
        'file_id': datafile.id,
        'filename': datafile.filename,
        'program_name': datafile.program_name,
        'metrics': {
            'total_rows': total_rows,
            'pass_count': total_pass,
            'fail_count': fail_count,
            'yield_pct': yield_pct,
            'format': fmt,
        },
        # 良率口径的去重读数（顶层键，与晶圆图/分区/相关性同形）：
        # rows_before 是文件记录数，rows_after 是 die 数。
        'dedupe': dedupe,
        'bin_pie_data': bin_pie_data,
        'site_yield_data': site_yield_data,
        'fail_test_items': fail_test_items,
        'quality_overview': {
            'numeric_items': len(numeric_cols),
            'items_with_limits': len(cols_with_limits),
            'site_count': len(site_yield_data) - 1 if site_yield_data else 0,
            'bin_types': len(bin_stats),
            'fail_bin_count': sum(1 for bv in bin_stats if bv != 1),
        },
        'bin_table_data': bin_table_data,
        'bin_site_columns': bin_site_columns,
        'param_stats': param_stats,
        'test_item_overview': test_item_overview,
        'quality_alerts': quality_alerts,
    }


def _summary_cache_key(datafile, fmt, thresholds, top_n):
    """构造汇总缓存 key：文件身份 + 内容 mtime + CPK 阈值 + 展示字段 + top_n。

    必须包含 mtime_ns：同一 file_id 重新上传/覆盖后内容会变，仅靠 id 会返回
    旧数字。os.stat 失败（文件被删/不可读）回落 0，仍可命中「无文件」口径。
    top_n 也必须进 key：总览行数不同的两份 payload 不能互相串（B4）。
    """
    from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS

    th = thresholds or DEFAULT_CPK_THRESHOLDS
    try:
        mtime_ns = os.stat(resolve_file_path(datafile.file_path)).st_mtime_ns
    except OSError:
        mtime_ns = 0
    return (
        datafile.id,
        getattr(datafile, 'owner_id', 0),
        mtime_ns,
        th.cpk_a, th.cpk_b, th.cpk_c,
        datafile.filename,
        datafile.program_name,
        fmt,
        top_n,
    )


#: B4 载荷封顶（2026-11-01 引入，2026-11-27 用户要求放开到全部）：
#: `/summary/` 不带 `top_n` 时返回**全部**参数行（None = 不封顶）；显式 `top_n`
#: 仍接受 1..10000，供外部调用与测试压小载荷。封顶提示由前端按
#: `param_total`/`top_n` 自行判断，默认路径下自然消失。
TOP_N_DEFAULT = None
TOP_N_MAX = 10000


def _cap_overview(payload, top_n):
    """把逐参数总览截到前 ``top_n`` 行，并记下总量与实际生效值。

    ``top_n=None`` = 不封顶（2026-11-27 起的默认值）：列表原样保留，不产生切片拷贝。
    显式 ``top_n`` 时截在**写入侧**（清洗之后、进缓存之前）：`get_dashboard_summary`
    的返回值仍是同一只对象（视图出口不重建 payload 的既有契约不改），不同 top_n
    各有自己的缓存条目。``quality_alerts`` / ``quality_overview`` 用的是截断前的
    全量，不受影响。
    """
    rows = payload.get('test_item_overview')
    stats = payload.get('param_stats')
    payload['param_total'] = len(rows) if rows is not None else 0
    if top_n is not None:
        if rows is not None:
            payload['test_item_overview'] = rows[:top_n]
        if stats is not None:
            payload['param_stats'] = stats[:top_n]
    payload['top_n'] = top_n
    return payload


def get_dashboard_summary(datafile, df, fmt, metadata, thresholds=None,
                          top_n=TOP_N_DEFAULT):
    """``compute_dashboard_summary`` 的进程内 LRU 缓存包装（计算实现仍只有一份）。

    命中直接返回缓存对象；未命中先算再存入，超 32 条淘汰最久未用的一项。
    存入的是**已清洗、已按 top_n 截断**的结果，命中直接返回；出口侧不再过 `clean_data`。
    （`clean_data` 是纯函数、递归新建 list/dict —— 放在视图出口就是「每次命中都把整份
    几十 KB 的 payload 重建一遍」，挪到写入侧后每只 key 只付一次，且缓存里不再有 NaN/±inf。）
    ``top_n`` 进缓存 key：总览行数不同的两份 payload 各有条目，不会互相串
    （None = 不封顶，仍是独立的一条）。
    **返回值是共享只读对象，调用方不得修改**（现有调用方只读取/序列化）。
    """
    # 延迟导入：本模块被 `apps.jobs.runner` 顶层导入，而 worker 子进程没有
    # `django.setup()`。`census_cache` 会拉 `datafiles.services → models`，写成
    # 文件头 import 就是「一行 import 让整条导出作业池崩掉」——API 路径才需要它。
    from apps.datafiles.census_cache import get_cached_test_item_census

    key = _summary_cache_key(datafile, fmt, thresholds, top_n)
    return _summary_cache.get_or_compute(
        key,
        lambda: _cap_overview(clean_data(compute_dashboard_summary(
            df, datafile, fmt, metadata, thresholds=thresholds,
            census=get_cached_test_item_census(datafile, df, metadata))), top_n))


def summary_cache_stats() -> dict:
    """汇总缓存的条目读数，给 `/api/v1/metrics/`（apps/common/metrics.py）。

    只有条目数与上限：这个缓存按 key 计件（payload 几十 KB 量级），不像解析缓存那样
    按字节预算，所以这里报 `entries/max_entries` 就够 —— 编一个不存在的「字节数」
    只会让运维页显示一个假指标。
    """
    return {'entries': len(_summary_cache),
            'max_entries': _summary_cache.max_entries}


def clear_dashboard_summary_cache():
    """清空汇总缓存（供测试隔离；将来删除文件路径时也可复用）。"""
    _summary_cache.clear()

