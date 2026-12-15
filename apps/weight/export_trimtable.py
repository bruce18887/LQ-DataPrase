# apps/weight/export_trimtable.py
"""C++ Trim Table 导出（spec §7.2；格式对齐参考工程 export.js）。"""
from __future__ import annotations

import re

from .parser import WeightError

TOOL_VERSION = '2.0.0'


def trim_table_ident(name: str) -> str:
    s = re.sub(r'[^A-Za-z0-9_]', '_', str(name or ''))
    s += '_TrimWeight'
    if re.match(r'^[0-9]', s):
        s = 'TW_' + s
    return s


def fmt_num(v) -> str:
    """等价 JS String(+v.toPrecision(9))；缺失/非有限 → NAN。"""
    if v is None or isinstance(v, bool) or not isinstance(v, (int, float)):
        return 'NAN'
    if v != v or abs(v) == float('inf'):
        return 'NAN'
    f = float(v)
    if f.is_integer() and abs(f) < 1e21:
        return str(int(f))
    return re.sub(r'e([+-])0+(\d+)', r'e\1\2', f'{f:.9g}')


def _scope_data(item: dict, scope: str):
    if scope == 'all':
        return item['combined']['mean'], item['combined']['flip']
    g = item['groups'][str(scope)]
    return g['mean'], g['flip']


def _sample_n(doc: dict, scope: str) -> int:
    counts = []
    for it in doc.get('items', []):
        counts.append(sum(1 for s in it['series']
                          if scope == 'all' or str(s['group']) == str(scope)))
    return max(counts, default=0)


def build_trim_table(doc: dict, *, scope: str = 'all', allow_missing: bool = False,
                     meta: dict | None = None) -> str:
    meta = meta or {}
    generated_at = meta.get('generated_at') or ''
    tool_version = meta.get('tool_version') or TOOL_VERSION
    ok_sources = [s for s in doc.get('sources', []) if s.get('ok')]
    sample_n = _sample_n(doc, str(scope))
    missing_trace = []
    if not generated_at:
        missing_trace.append('generatedAt')
    if not ok_sources:
        missing_trace.append('sources')
    if sample_n <= 0:
        missing_trace.append('sampleN')
    if missing_trace:
        raise WeightError('weight_untraceable', missing=missing_trace)

    means: list[tuple[dict, list, dict | None]] = []
    bad: list[dict] = []
    for it in doc['items']:
        mean, flip = _scope_data(it, str(scope))
        means.append((it, mean, flip))
        codes = [b for b, v in enumerate(mean) if v is None]
        if codes:
            bad.append({'name': it['name'], 'codes': codes})
    if bad and not allow_missing:
        raise WeightError('weight_missing_values', items=bad)

    total_filtered = sum(s.get('filtered_values', 0) for s in ok_sources)
    excluded = sum(len(it.get('excluded_chips', [])) for it in doc['items'])
    L = ['// ' + '=' * 66, '// Trim Weight Table', '// ' + '-' * 66,
         f'// 生成时间 : {generated_at}',
         f'// 工具版本 : {tool_version}',
         f'// 样本数   : {sample_n} 条曲线',
         f"// 参与均值 : {meta.get('basis') or ('全部曲线' if str(scope) == 'all' else f'组{scope}')}",
         f'// 异常剔除 : {total_filtered} 个值（|v| >= 1e30 一类无效标记）']
    if excluded:
        names = [c for it in doc['items'] for c in it.get('excluded_chips', [])]
        shown = ', '.join(names[:8]) + (' …' if len(names) > 8 else '')
        L.append(f'// 离群剔除 : {excluded} 条（{shown}）')
    if allow_missing:
        L += ['// 缺失处理 : ⚠ 用户已确认「仍要导出」；带缺失的 code 写 NAN（非 0），',
              '//            缺失值本身未参与均值（N 只数有效曲线）。下 ATE 前请人工复核 NAN！']
    else:
        L.append('// 缺失处理 : 存在缺失值的 Item 会被拒绝导出，不做任何填充。')
    L.append('//            注意：0 是合法权重值，绝不可当作缺失的替代表达。')
    L.append('// 源文件   :')
    for s in ok_sources:
        L.append(f"//   - {s['name']}  hash={s.get('hash', '')}")
    L += ['// ' + '-' * 66,
          '// trim code 为有符号补码，部分 Item 的曲线会在中位点翻转；',
          '// 数组上方 flip@N 表示 code N 是翻转后的第一个点（与前一 code 方向相反）。',
          '// ' + '=' * 66, '']

    for it, mean, flip in means:
        raw = str(it['name'])
        notes = []
        if it.get('unit'):
            notes.append(f"单位={it['unit']}")
        if flip and isinstance(flip.get('index'), int):
            notes.append(f"flip@{flip['index']}（翻转后第一个点；前一 code {flip['index'] - 1} 与其方向相反）")
        if re.match(r'^[0-9]', raw) or re.search(r'[^A-Za-z0-9_]', raw):
            notes.append(f'原名={raw}（非合法 C 标识符，已改写）')
        elif re.match(r'^TW_', raw, flags=re.I):
            notes.append(f'原名={raw}（保留 TW_ 前缀）')
        if notes:
            L.append('// ' + '  '.join(notes))
        row = ','.join(fmt_num(v) for v in mean)
        L.append(f"double {trim_table_ident(raw)}[{it['width']}] = {{ {row} ")
        L.append('};')
        L.append('')
    return '\n'.join(L)
