"""从本机既有副本恢复 `Data/SampleData` 种子目录（默认 dry-run，`--apply` 才写盘）。

背景：`/Data/` 被 `.gitignore` 整目录忽略，换 clone / worktree / 误跑 `git clean -fdx`
都会让本机私有种子消失，而 e2e 跟后端部分用例按固定路径读它。三处恢复源都是
`seed_test_data` 当年 `copy2` 出来的扁平副本（文件名保留原大小写），任缺一处不影响。

用法（仓库根）：
    python scripts/restore_sample_data.py            # 只恢复 e2e/后端硬编码的 11 份（dry-run）
    python scripts/restore_sample_data.py --all      # 恢复三处源里全部唯一 CSV（dry-run）
    python scripts/restore_sample_data.py --all --apply

布局口径：
* 11 份按代码硬编码的子目录还原（`frontend/e2e/fixtures/test-data.ts:106`、
  `apps/dashboard/tests.py:26-28`、`apps/export/tests.py:36-40`、池失败原文的 `Buyoff/`）。
* `--all` 的其余文件：`C01Q_BP01-2605220057_*` 按文件名里的 run 号落
  `Batch/FT/BP01-2605220057/<run>/`（`scripts/perf_load20.py` / `perf_baseline.py`
  点名的两个文件因此回到原路径），其余落 `Batch/Restored/`。原 22 层目录结构已不可考，
  `seed_test_data` 是递归 walk + 扁平复制，位置不影响导入。
"""

import argparse
import os
import re
import shutil
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_TARGET = REPO_ROOT / 'Data' / 'SampleData'

# (子目录, 文件名) —— 文件名逐字来自 frontend/e2e/fixtures/test-data.ts 的 SEEDED_FILES
E2E_SEEDS = [
    ('CTA8290D', 'BPD60320_C01F40#AAA12603030006_FT1-FT1-1_R2603030042_20260305_204439.csv'),
    ('CTA8280F', 'DA35_BPC50338_CL08D4.01#AEA3_414A07_2604140567_FT_20260420_164504.csv'),
    ('ETS88', 'BPD93204_FT1_ETS163550_12252024.csv'),
    ('STS8200', 'BN281R3CYCAA_2604160006_TTTA803100.03_06_CP1_20260418161733.csv'),
    ('Buyoff', 'BPD60320_FT.csv'),
    ('Buyoff', 'BPD60320_QA1.csv'),
    ('Buyoff', 'BPD60320_QA2.csv'),
    ('Gage', 'gage_m_S1.csv'),
    ('Gage', 'gage_m_S2.csv'),
    ('Gage', 'gage_m_S3.csv'),
    ('Gage', 'gage_m_S4.csv'),
]

C01Q_PREFIX = 'C01Q_BP01-2605220057_'
_RUN_RE = re.compile(r'_(R\d{9,})_')


def default_sources():
    """返回 `(完整种子集源, 兜底源)`。

    前两处是 `seed_test_data` 铸模板/串行 e2e 时按 SampleData 全量复制出来的副本
    （实测各 87 份、文件名集合逐字相同）；用户真实数据区只作为 11 份夹具的兜底
    —— 它同时装着 11 份用户后传的文件（实测 98 - 87），`--all` 不能把它们当种子。
    """
    e2e_root = Path(os.environ.get('LQDP_E2E_ROOT') or 'C:/lqdp-e2e')
    full = [
        REPO_ROOT / 'test' / 'e2e-data' / 'media' / 'data' / 'admin' / 'single',
        e2e_root / 'template' / 'media' / 'data' / 'admin' / 'single',
    ]
    fallback = Path.home() / 'LQ-DataPrase' / 'media' / 'data' / 'admin' / 'single'
    return full, fallback


def discover(sources) -> dict:
    """`lower(basename) -> Path`，按源优先级取第一份（大小写不敏感去重）。"""
    found = {}
    for src in sources:
        src = Path(src)
        if not src.is_dir():
            continue
        for p in sorted(src.rglob('*')):
            if not p.is_file() or p.suffix.lower() != '.csv':
                continue
            found.setdefault(p.name.lower(), p)
    return found


def build_plan(available: dict, target: Path, restore_all: bool) -> list:
    """返回 `[(src, dst, note)]`；`available` 是 :func:`discover` 的结果。"""
    plan, placed = [], set()
    for sub, name in E2E_SEEDS:
        src = available.get(name.lower())
        if src is None:
            continue
        plan.append((src, Path(target) / sub / name, 'e2e'))
        placed.add(name.lower())
    if not restore_all:
        return plan
    for low, src in sorted(available.items()):
        if low in placed:
            continue
        name = src.name
        if name.startswith(C01Q_PREFIX):
            runs = _RUN_RE.findall(name)
            dst = (Path(target) / 'Batch' / 'FT' / 'BP01-2605220057' / (runs[-1] if runs else 'unknown')
                   / name)
        else:
            dst = Path(target) / 'Batch' / 'Restored' / name
        plan.append((src, dst, 'all'))
    return plan


def apply_plan(plan, force: bool = False):
    """执行复制。同尺寸已存在则跳过；异尺寸已存在默认拒绝覆盖。"""
    written = skipped = conflicts = failed = 0
    total_bytes = 0
    for src, dst, _note in plan:
        size = src.stat().st_size
        if dst.exists():
            if dst.stat().st_size == size:
                skipped += 1
                continue
            if not force:
                conflicts += 1
                print(f'  [冲突] {dst} 已存在且尺寸不同（{dst.stat().st_size} != {size}），未覆盖')
                continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(src, dst)
        except OSError as exc:
            failed += 1
            print(f'  [失败] {dst}: {exc}')
            continue
        if dst.stat().st_size != size:
            failed += 1
            print(f'  [失败] 尺寸不符 {dst}')
            continue
        written += 1
        total_bytes += size
    return written, skipped, conflicts, failed, total_bytes


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description='恢复 Data/SampleData 本机种子副本')
    parser.add_argument('--apply', action='store_true', help='真写盘（默认只预报）')
    parser.add_argument('--all', action='store_true', help='恢复源里全部唯一 CSV（默认只 11 份）')
    parser.add_argument('--force', action='store_true', help='目标已存在但尺寸不同时覆盖')
    parser.add_argument('--target', default=str(DEFAULT_TARGET), help='目标目录（测试用）')
    parser.add_argument('--source', action='append', default=None,
                        help='追加恢复源（可重复；给定时不与默认源合并）')
    args = parser.parse_args(argv)

    if args.source:
        sources = [Path(p) for p in args.source]
        available = discover(sources)
    else:
        sources, fallback = default_sources()
        full_set = discover(sources)
        with_fallback = dict(full_set)
        for low, p in discover([fallback]).items():
            with_fallback.setdefault(low, p)
        # --all 只吃「完整种子集」那两个源；11 份夹具允许用兜底源补齐
        available = full_set if (args.all and full_set) else with_fallback
        for _sub, name in E2E_SEEDS:
            if name.lower() not in available and name.lower() in with_fallback:
                available[name.lower()] = with_fallback[name.lower()]
    target = Path(args.target)
    plan = build_plan(available, target, args.all)

    print(f'源目录（{len(sources)} 个，命中 {len(available)} 份唯一 CSV）：')
    for s in sources:
        print(f'  {"[有]" if Path(s).is_dir() else "[缺]"} {s}')
    print(f'目标：{target}  模式：{"全部" if args.all else "仅 11 份 e2e 种子"}'
          f' / {"执行" if args.apply else "dry-run"}')
    missing = [name for _sub, name in E2E_SEEDS if name.lower() not in available]
    for name in missing:
        print(f'  [缺源] {name}')
    if not plan:
        print('没有可恢复的文件。')
        return 1 if missing else 0

    total = sum(src.stat().st_size for src, _dst, _n in plan)
    print(f'计划 {len(plan)} 份，合计 {total / 1024 / 1024:.1f} MB')
    if not args.apply:
        for src, dst, _note in plan[:12]:
            print(f'  {src.name} -> {dst.relative_to(target)}')
        if len(plan) > 12:
            print(f'  ……其余 {len(plan) - 12} 份略')
        print('dry-run 未写盘；确认后加 --apply。')
        return 0

    written, skipped, conflicts, failed, _bytes = apply_plan(plan, force=args.force)
    print(f'结果：写入 {written}，跳过（已存在同尺寸）{skipped}，冲突 {conflicts}，失败 {failed}')
    return 1 if (failed or conflicts) else 0


if __name__ == '__main__':
    sys.exit(main())
