"""T1：media 锁序纪律的**静态审计绊线**（OPS-6 深度复审 C1）。

动机（2026-11-30 复审实测）：``media_coordinator`` 的模块头宣称锁序形状「由
``test_media_coordinator.py`` 钉住」，但该文件里没有任何 AST/源码扫描——把
``combine_views.py`` 的 ``with media_guard(...)`` 换成 no-op，58/58 全绿；13 个包裹点里
只有 ``_helpers`` 上传那一处真有行为判据。**逐点删除**才是现实回归（任何重构或
DATA-2/3/5/7 都能顺手拆掉一个 with），本文件把它变成红。

钉住四层（全部走 AST，不数文档字符串里的「提及」——先例
``test_parse_cache_invariant_scan.py``；扫描器先自证抓得住形状——先例
``test_subprocess_capture_hygiene.py``）：
① ``with media_guard(...)`` 的**站点清单**逐模块点名 + 总数：删一处、挪个文件都得红，
   失败信息直接点名模块；
② 锁序嵌套：guard 段内不得出现 ``transaction.atomic`` / ``import_owner_lock`` /
   ``import_path_lock``；反向（atomic 段——含 ``@transaction.atomic`` 装饰体——内出现
   ``media_guard`` 或 ``media_publish`` 自带锁原语调用）同样红。
   owner/path→media 的既有方向（``_helpers`` 上传、ZIP 注册）是**允许**的，不误伤；
③ 最终名文件系统变更（``os.replace``/``os.remove``/``shutil.move``/``shutil.rmtree``）
   必须在 guard 段**词法**内，或在带一句理由的白名单里——白名单与实测集合**精确相等**，
   新增裸写不登记就红（``EXPECTED_SITES``/``TOTAL`` 同款账本纪律）；
④ 白名单里两条是**已知未接锁**（consolidate_uploads / migrate_user_paths，复审 C2 遗留）：
   本文件只点名、不修，改动它们时账本必须同步。C2 已收口的 ``prune_jobs`` 与作业产物写入
   按上面的纪律各自挪了条目（rmtree 进 guard、pool 侧裸 ``os.replace`` 单独登记理由）。

审计抓不住什么（写在这里，别让「绿」被读成「全保」）：跨过程调用——guard 段调用的
本地函数**内部**若有 atomic/裸写，词法扫描看不见（所以 ③ 的白名单显式列出
``backup_media._backup``/``backup_all._run`` 这类「运行时在锁内、词法在节点外」的
调用体）；``os.unlink``/``open(最终名,'wb')``/``shutil.copytree`` 等其它落盘形态不在
③ 的四个 op 名单内（判据范围 = 模块头规则 2 点名的四个；作业侧的 ``.progress`` 侧车正属
这一族：直写最终名，但只有 1–3 字节、每轮轮询重写，半截归档由 ``read_progress`` 兜成 0）；
动态派发（getattr 取函数）不在射程。行为面（跨进程互斥、持锁者被杀即释放、503 契约）仍由
``test_media_coordinator.py`` 现证，本文件与它是「形状/行为」两半。

跑法：
    LQDP_UNIT_DATA_DIR=/tmp/lqdp-ops6c1 python -X utf8 manage.py test \\
        test.backend.test_media_guard_sites test.backend.test_media_coordinator
"""
import ast
from pathlib import Path

from django.test import SimpleTestCase

REPO = Path(__file__).resolve().parents[2]
SKIP_DIRS = {'__pycache__', 'node_modules'}

#: 与 ``media_coordinator.media_guard`` 同名即算（Name 或 module.media_guard）。
GUARD_LEAF = 'media_guard'
#: ``media_publish`` 里「自己拿锁」的原语：调用点等价于一个受锁段。
GUARDED_HELPERS = frozenset({
    'remove_media_files', 'delete_orphaned_disk_files',
    'remove_media_dir', 'publish_media_part',
})
#: 规则 1：guard 段内绝不新取这两把导入锁（owner/path→media 反方向才是既有合法序）。
IMPORT_LOCKS = frozenset({'import_owner_lock', 'import_path_lock'})
#: 规则 2：guard 与 atomic 永不相套（两个方向）。
ATOMIC_LEAF = 'atomic'
#: 模块头规则 2 点名的四个「最终名」变更原语。
MUTATION_OPS = frozenset({
    'os.replace', 'os.remove', 'shutil.move', 'shutil.rmtree',
})


def _dotted(expr):
    """Name/Attribute 链 → 点号串（``os.replace``/``transaction.atomic``），否则 None。"""
    parts = []
    while isinstance(expr, ast.Attribute):
        parts.append(expr.attr)
        expr = expr.value
    if not isinstance(expr, ast.Name):
        return None
    parts.append(expr.id)
    return '.'.join(reversed(parts))


def _call_leaf(node):
    """Call 节点被调名的最后一段（``a.b.f(...)`` → ``f``）；非 Call 返回 None。"""
    if not isinstance(node, ast.Call):
        return None
    dotted = _dotted(node.func)
    return dotted.rsplit('.', 1)[-1] if dotted else None


def _is_guard_call(node):
    return _call_leaf(node) == GUARD_LEAF


def _is_atomic_call(node):
    return _call_leaf(node) == ATOMIC_LEAF


def _parent_map(tree):
    parents = {}
    for node in ast.walk(tree):
        for child in ast.iter_child_nodes(node):
            parents[id(child)] = node
    return parents


def _enclosing_func(node, parents):
    cur = parents.get(id(node))
    while cur is not None:
        if isinstance(cur, (ast.FunctionDef, ast.AsyncFunctionDef)):
            return cur.name
        cur = parents.get(id(cur))
    return '<module>'


def _guard_with_nodes(tree):
    """所有 ``with media_guard(...)`` 的 With 节点（item 级判定，多上下文也认）。"""
    found = []
    for node in ast.walk(tree):
        if not isinstance(node, (ast.With, ast.AsyncWith)):
            continue
        if any(_is_guard_call(item.context_expr) for item in node.items):
            found.append(node)
    return found


def _atomic_regions(tree):
    """atomic 的两形态：``with transaction.atomic():`` 与 ``@transaction.atomic`` 函数。"""
    regions = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.With, ast.AsyncWith)):
            if any(_is_atomic_call(item.context_expr) for item in node.items):
                regions.append(node)
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for dec in node.decorator_list:
                dec_call = dec.func if isinstance(dec, ast.Call) else dec
                if _call_leaf(ast.Call(func=dec_call)) == ATOMIC_LEAF:
                    regions.append(node)
                    break
    return regions


def scan_source(text, label):
    """扫一份源码，返回该文件的全部审计事实（合成片段与真实文件共用同一入口）。

    返回 dict：
    - ``guards``/``helpers``：① 的站点计数；
    - ``violations``：② 的 ``(行号, 形状)`` 列表，``guard-in-atomic`` /
      ``atomic-in-guard`` / ``lock-in-guard``；
    - ``unguarded``：③ 的 ``(所在函数, op) -> 次数``（**不在**任何 guard 节点词法内）；
    - ``guarded``：③ 落在 guard 节点内的最终名变更次数。
    """
    tree = ast.parse(text)
    guards = _guard_with_nodes(tree)
    parents = _parent_map(tree)

    def inside_guard(node):
        cur = node
        guard_ids = {id(g) for g in guards}
        while cur is not None:
            if id(cur) in guard_ids:
                return True
            cur = parents.get(id(cur))
        return False

    violations = []
    for g in guards:
        for call in (n for n in ast.walk(g) if isinstance(n, ast.Call)):
            leaf = _call_leaf(call)
            if leaf == ATOMIC_LEAF:
                violations.append((call.lineno, 'atomic-in-guard'))
            elif leaf in IMPORT_LOCKS:
                violations.append((call.lineno, 'lock-in-guard'))
    for region in _atomic_regions(tree):
        for call in (n for n in ast.walk(region) if isinstance(n, ast.Call)):
            if _is_guard_call(call) or _call_leaf(call) in GUARDED_HELPERS:
                violations.append((call.lineno, 'guard-in-atomic'))

    helpers = {}
    unguarded = {}
    guarded = 0
    for node in ast.walk(tree):
        if not isinstance(node, ast.Call):
            continue
        leaf = _call_leaf(node)
        if leaf in GUARDED_HELPERS:
            helpers[leaf] = helpers.get(leaf, 0) + 1
        dotted = _dotted(node.func) if isinstance(node.func, ast.Attribute) else None
        if dotted in MUTATION_OPS:
            if inside_guard(node):
                guarded += 1
            else:
                key = (_enclosing_func(node, parents), dotted)
                unguarded[key] = unguarded.get(key, 0) + 1
    return {
        'file': label,
        'guards': len(guards),
        'helpers': helpers,
        'violations': violations,
        'unguarded': unguarded,
        'guarded': guarded,
    }


def scan_repo():
    """全 ``apps/**/*.py`` 审计。测试模块命名法（test*/tests*）不进射程（先例同判）。"""
    results = []
    for path in sorted(REPO.glob('apps/**/*.py')):
        rel = path.relative_to(REPO).as_posix()
        if SKIP_DIRS & set(path.parts) or path.name.startswith('test'):
            continue
        results.append(scan_source(
            path.read_text(encoding='utf-8', errors='replace'), rel))
    return results


# ---------------------------------------------------------------- 账本（①/③）

#: ① ``with media_guard(...)`` 站点：模块 → 处数。删一处/搬家不改账本 → 红。
#: 逐点行为判据原本只有 ``_helpers`` 上传一处（复审 C1），其余各点由本账本点名钉住；
#: OPS-6 C2 起 ``prune_jobs`` 也有行为判据了（``test_jobs_artifact_publish
#: .PruneRmtreeMediaLockTests.test_rmtree_runs_inside_the_media_lock`` 现证「rmtree 跑在
#: 别的线程拿不到锁的那段里」）。
GUARD_SITES = {
    'apps/common/management/commands/backup_all.py': 1,
    'apps/common/management/commands/backup_media.py': 1,
    # 启动清扫（staging-residue-p0 Task 1）：删除段整块一个 guard，循环内两个原语
    # （``os.remove`` / ``shutil.rmtree``）⇒ 计入 GUARDED_MUTATION_TOTAL 的 +2。
    'apps/common/staging_cleanup.py': 1,
    # DATA-2 起上传发布整块挪进 ``upload_publish``（那里只调受锁原语、不自取 guard），
    # 本模块因此只剩 zip extract / zip cleanup 两处；上传那处的锁行为改由
    # ``test_upload_atomic_publish`` 现证。
    'apps/datafiles/views/_helpers.py': 2,
    'apps/datafiles/views/combine_views.py': 2,  # combine move / uncombine move
    'apps/datafiles/views/file_views.py': 1,     # bulk file delete
    'apps/datafiles/views/media_publish.py': 4,  # delete/orphan/rmtree/publish 四原语
    'apps/jobs/management/commands/prune_jobs.py': 1,  # 复审 C2：rmtree 接锁（13 → 14）
    'apps/jobs/sftp_job.py': 1,                  # sftp job dir
    'apps/personal/services.py': 1,              # 2026-12-08 同步导出产物发布（persist_artifact，.part→replace）
    'apps/personal/pruning.py': 1,               # T7 保留期清理：过期同步产物的 unlink（prune_personal/惰性清理）
}
GUARD_SITE_TOTAL = 16

#: ①' ``media_publish`` 自带锁原语的调用点：模块 → {原语: 次数}。
#: ``apps/jobs/runner.py`` 那条是复审 C2 的 Django 侧发布通路（池子进程取不到锁时
#: 退化成裸 ``os.replace``，那一半登记在 UNGUARDED_WRITES，别把它读成「已接锁」）。
#: ``apps/sftp/staging.py`` 是 b13b3ba5 落的站点（当时该文件的属主没有账本编辑权限，
#: 本账本由 C2 代理补登；同名的 ``downloads.py`` 那条是它拆出去之前的一笔，两条都在盘上）。
HELPER_SITES = {
    'apps/datafiles/views/_helpers.py': {'remove_media_files': 1},
    'apps/datafiles/views/batch_views.py': {'remove_media_dir': 2},
    'apps/datafiles/views/consistency_views.py': {'delete_orphaned_disk_files': 1},
    # DATA-2：单文件上传的发布段与补偿段各一次 ``publish_media_part``（后者把
    # ``.bak-*`` 原子换回最终名），首发失败回滚走 ``remove_media_files``。
    'apps/datafiles/views/upload_publish.py': {
        'publish_media_part': 2, 'remove_media_files': 1,
    },
    'apps/jobs/runner.py': {'publish_media_part': 1},
    # 2026-12-08：登记失败时回收「已发布」的最终名（与上传回滚同口径、受锁）。
    'apps/personal/services.py': {'remove_media_files': 1},
    'apps/sftp/downloads.py': {'publish_media_part': 1},
    'apps/sftp/staging.py': {'publish_media_part': 1},
}
HELPER_CALL_TOTAL = 11

#: ③ 不在 guard 节点词法内的最终名变更账本：``(模块, 所在函数, op) -> (次数, 一句理由)``。
#: 键集合必须与实测**精确相等**：新增裸写不登记、把裸写包进 guard 却不缩账本，都红。
#: 已知未接锁（复审 C2 遗留，本文件只点名不修）：consolidate_uploads、
#: migrate_user_paths。C2 已收口的两条不再留条目：``prune_jobs._remove_dir`` 的 rmtree
#: 现在 guard 里（计入 GUARD_SITES/GUARDED_MUTATION_TOTAL），作业产物改为 staging 发布。
UNGUARDED_WRITES = {
    ('apps/accounts/views_avatar.py', '_atomic_write', 'os.replace'):
        (1, 'media/avatars 同目录 temp→replace 原子改名，无截断窗口；头像与数据行无跨文件一致性要求。'),
    ('apps/accounts/views_avatar.py', '_remove_avatar_file', 'os.remove'):
        (1, '只删单个头像最终名：tar 拍到「有/无头像」皆完整状态，无半截文件风险。'),
    ('apps/common/active_temp.py', 'discard_all', 'os.remove'):
        (1, '关停路径 best-effort 清理：进程即将退出，media 锁可能不可用（持锁进程已走/'
            '锁文件已删）或本就不该再排队，清理不能被媒体锁阻塞；只删在册的暂存 part/tmp，'
            '不碰最终名，删不掉只记 warning。'),
    ('apps/common/backup.py', 'vacuum_into', 'os.replace'):
        (1, 'backup_db 产物发布（BASE_DIR/backups，非 MEDIA_ROOT 树）；经 backup_all 调用时已在同线程外层锁内。'),
    ('apps/common/management/commands/backup_all.py', '_run', 'os.replace'):
        (1, '词法在 handle 的 with 节点外，但 handle 整段调用被 media_guard(600) 包裹，运行时在锁内。'),
    ('apps/common/management/commands/backup_media.py', '_backup', 'os.replace'):
        (2, '同上：handle 的 media_guard(600) 段内唯一调用就是 _backup，运行时在锁内（归档+latest.json 两处 replace）。'),
    ('apps/common/system_config.py', '_migrate', 'shutil.rmtree'):
        (1, '启动独占段的数据目录迁移（.lqdp_startup.lock 之后、服务接单之前），搬的是旧根 media/。'),
    ('apps/datafiles/management/commands/consolidate_uploads.py', 'handle', 'os.remove'):
        (2, '已知未接锁：手动维护命令（copy2 校验后删源/回滚副本），需要时接锁并缩账本'
            '（OPS-6 C2 只收口 jobs 那两处，未含本条）。'),
    ('apps/datafiles/management/commands/migrate_user_paths.py', '_merge_tree', 'shutil.move'):
        (1, '已知未接锁：一次性路径迁移命令，约定停服维护窗口执行。'),
    ('apps/datafiles/views/_helpers.py', '_safe_extract_zip', 'os.replace'):
        (1, '词法在 helper 内，但整个 _safe_extract_zip 调用都在 '
            '_register_zip_batch_locked 的 media_guard(context=\'zip extract\') 段内执行，'
            '运行时在锁内；直接调用仅限测试/受控入口。'),
    ('apps/datafiles/views/media_publish.py', 'discard_media_part', 'os.remove'):
        (1, '只删 ``.part`` 残片（最终名从未出现），且失败清理绝不能被锁超时挡住。'),
    ('apps/jobs/runner.py', '_publish_part', 'os.replace'):
        (1, '池子进程（ProcessPoolExecutor spawn）里没有 app registry，本模块的 import 链在'
            '那里当场 AppRegistryNotReady ⇒ 取不到 media 锁，退化成同目录一次原子改名。'
            '挡得住「tar 拍到半截文件」，挡不住与持锁侧删除/移动的**顺序**交错 —— 缺口登记在'
            'media_coordinator 模块头「覆盖面」一节，补齐要先让锁核心 Django-free。'
            'Django 侧同一行走的是 media_publish.publish_media_part（见 HELPER_SITES）。'),
    ('apps/jobs/runner.py', '_discard_part', 'os.remove'):
        (1, '只删 ``*.part`` 残片（最终名从未出现），且失败清理绝不能被锁超时挡住'
            '（与 media_publish.discard_media_part 同一条理由；不复用它是因为 pool '
            '子进程 import 不了那个包，见 runner._app_registry_ready 的 docstring）。'),
    ('apps/personal/services.py', '_cleanup_failed_artifact', 'os.remove'):
        (1, '只删产物 staging 的 ``*.part`` 残片（最终名从未出现），且失败清理绝不能被'
            '锁超时挡住（同 runner._discard_part）；同函数里「已发布最终名」的回收走'
            ' media_publish.remove_media_files（见 HELPER_SITES），不在本条账上。'),
    ('apps/sftp/host_keys.py', '_save', 'os.replace'):
        (1, 'known_hosts 写在 BASE_DIR 下（非 media 树），同目录 temp→replace 原子改名。'),
    ('apps/sftp/local_paths.py', 'remove_partial', 'os.remove'):
        (1, '只删下载失败残片（partial 命名，最终名从未出现），best-effort 清理不被锁阻塞。'),
}
#: ③ 落在 guard 节点词法内的最终名变更总数：media_publish 四原语 + zip cleanup rmtree
#: + combine/uncombine 两移（复审 C1 报告的「11/13」按入口计，本账本按 with 节点计，
#: 见 GUARD_SITES 注）+ 复审 C2 的 prune_jobs rmtree + staging 清扫的一删一 rmtree
#: （staging-residue-p0 Task 1：两个原语都在循环内、且**不许**藏进 helper，
#: 否则这条词法判据看不见）+ 2026-12-08 个人中心产物发布 replace + T7 保留期清理的
#: 产物 unlink。DATA-2 起没有「上传发布 replace」这一条：那次改名改调
#: ``media_publish.publish_media_part``，已经算在四原语里，
#: 上传侧因此少一个自持 guard、补偿侧多一次同原语调用（受锁写点总数不变）。
GUARDED_MUTATION_TOTAL = 12


class ScannerSelfTests(SimpleTestCase):
    """扫描器先自证抓得住形状 —— 否则下面的全仓断言是在比空集合。"""

    def _one(self, src):
        return scan_source(src, '<synthetic>')

    def test_catches_atomic_in_guard_nested(self):
        v = self._one(
            "def view(u):\n"
            "    with media_guard(context='x'):\n"
            "        with transaction.atomic():\n"
            "            row.save()\n")
        self.assertIn('atomic-in-guard', [k for _l, k in v['violations']])

    def test_catches_atomic_in_guard_single_line(self):
        """压平成 ``with media_guard(), transaction.atomic():`` 一项一上下文的同义形状。"""
        v = self._one("def view(u):\n    with media_guard(), transaction.atomic(): pass\n")
        self.assertIn('atomic-in-guard', [k for _l, k in v['violations']])

    def test_catches_import_locks_in_guard(self):
        for lock in sorted(IMPORT_LOCKS):
            v = self._one(f"def view(u, p):\n    with media_guard():\n        with {lock}(u):\n            pass\n")
            self.assertIn('lock-in-guard', [k for _l, k in v['violations']], lock)

    def test_catches_guard_in_atomic_nested_and_decorator(self):
        nested = self._one(
            "def view(u):\n"
            "    with transaction.atomic():\n"
            "        with media_guard():\n"
            "            pass\n")
        self.assertIn('guard-in-atomic', [k for _l, k in nested['violations']])
        decorated = self._one(
            "@transaction.atomic\n"
            "def do(d):\n"
            "    remove_media_dir(d)\n")
        self.assertIn('guard-in-atomic', [k for _l, k in decorated['violations']],
                      'media_publish 自带锁原语被 atomic 段包住，同样是规则 2 的反方向')

    def test_catches_unguarded_mutation_and_folds_guarded_one(self):
        v = self._one("def cleanup(p):\n    os.remove(p)\n")
        self.assertEqual({('cleanup', 'os.remove'): 1}, v['unguarded'])
        g = self._one("def pub(t, f):\n    with media_guard():\n        os.replace(t, f)\n")
        self.assertEqual({}, g['unguarded'])
        self.assertEqual(1, g['guarded'])

    def test_does_not_flag_allowed_shapes(self):
        """owner/path→media 嵌套（既有上传序）与 atomic/guard 先后为邻都不许误伤。"""
        allowed = self._one(
            "def view(u, p, t):\n"
            "    with import_owner_lock(u):\n"
            "        with import_path_lock(u, p):\n"
            "            with media_guard():\n"
            "                os.replace(t, p)\n"
            "    with transaction.atomic():\n"
            "        row.save()\n")
        self.assertEqual([], allowed['violations'])
        self.assertEqual(1, allowed['guarded'])
        self.assertEqual({}, allowed['unguarded'])


class CarrierTests(SimpleTestCase):
    """账本载体读不到就当场红，绝不让「空集合 == 空集合」变成假绿。"""

    def test_ledger_carrier_files_exist_and_parse(self):
        modules = (set(GUARD_SITES) | set(HELPER_SITES)
                   | {m for m, _f, _o in UNGUARDED_WRITES})
        for rel in sorted(modules):
            path = REPO / rel
            self.assertTrue(path.is_file(), f'账本载体过期：{rel} 读不到')
            ast.parse(path.read_text(encoding='utf-8', errors='replace'))

    def test_repo_scan_is_not_empty(self):
        results = scan_repo()
        self.assertGreater(len(results), 50, 'apps/ 扫描近乎空跑，绊线本身可疑')
        self.assertGreater(sum(r['guards'] for r in results), 0,
                           '一个 media_guard 站点都扫不到 = 扫描器或调用约定变了')


class GuardLedgerTests(SimpleTestCase):
    """① 包裹点逐模块点名：删掉任一 ``with media_guard(...)`` 红在这里并点名模块。"""

    def _counts(self):
        return {r['file']: r['guards'] for r in scan_repo() if r['guards']}

    def test_guard_sites_are_exactly_the_pinned_set(self):
        got = self._counts()
        extra = sorted(set(got) - set(GUARD_SITES))
        missing = sorted(set(GUARD_SITES) - set(got))
        count_diff = sorted(
            f'{rel}: 实测 {got.get(rel)}，账本 {want}'
            for rel, want in GUARD_SITES.items() if got.get(rel) != want)
        self.assertEqual(
            got, GUARD_SITES,
            f'media_guard 包裹点与账本不符：多了 {extra}，少了 {missing}，'
            f'处数不符 {count_diff}。少了 = 有人删了一个受锁段（OPS-6 C1 的回归本身）；'
            '新增/搬模块要连着账本一起改')

    def test_guard_site_total(self):
        self.assertEqual(GUARD_SITE_TOTAL, sum(self._counts().values()),
                         '本账本的总数必须等于逐模块点名之和（现为 16）：'
                         '2026-12-08 个人中心同步导出产物发布（persist_artifact）与'
                         'staging 清扫接入后逐次上调。删掉一处旧包裹点要连账本一起改，'
                         '新增站点同理')


class HelperLedgerTests(SimpleTestCase):
    """①' media_publish 自带锁原语的调用点同样点名（把入口拆出 guard 也算删包裹）。"""

    def _helper_counts(self):
        return {r['file']: r['helpers'] for r in scan_repo() if r['helpers']}

    def test_helper_call_sites_are_exactly_the_pinned_set(self):
        got = self._helper_counts()
        self.assertEqual(
            got, HELPER_SITES,
            'media_publish 受锁原语的调用点与账本不符：新增调用点必须登记，'
            '删调用点（把受锁收拢改回散装）同样要过这里')
        self.assertEqual(HELPER_CALL_TOTAL,
                         sum(sum(v.values()) for v in got.values()))


class LockDisciplineTests(SimpleTestCase):
    """② 锁序嵌套：guard↔atomic、guard×import lock 双向都必须是零。"""

    def test_no_forbidden_nesting_anywhere_in_apps(self):
        offenders = []
        for r in scan_repo():
            for lineno, kind in r['violations']:
                offenders.append(f'{r["file"]}:{lineno} {kind}')
        self.assertEqual(
            [], offenders,
            'media_coordinator 模块头规则 1/2 被破坏：guard 与 transaction.atomic '
            '相套（任一方向）或在 guard 段内新取 import_owner_lock/import_path_lock')


class MutationLedgerTests(SimpleTestCase):
    """③ 最终名变更：要么在 guard 段内，要么在带理由的账本里，且账本与实测精确相等。"""

    def _unguarded(self):
        merged = {}
        for r in scan_repo():
            for key, n in r['unguarded'].items():
                merged[(r['file'],) + key] = merged.get((r['file'],) + key, 0) + n
        return merged

    def test_unguarded_writes_are_exactly_the_ledger(self):
        got = self._unguarded()
        want = {k: c for k, (c, _r) in UNGUARDED_WRITES.items()}
        extra = sorted(set(got) - set(want))
        missing = sorted(set(want) - set(got))
        count_diff = sorted(f'{k}: 实测 {got.get(k)}，账本 {want[k]}'
                            for k in want if got.get(k) != want[k])
        self.assertEqual(
            got, want,
            f'guard 外的最终名写操作与账本不符：新增裸写 {extra}（要接锁或登记理由），'
            f'账本条目消失 {missing}，次数不符 {count_diff}')

    def test_every_ledger_entry_carries_a_reason(self):
        for key, (_count, reason) in UNGUARDED_WRITES.items():
            self.assertTrue(reason.strip(), f'{key} 缺一句书面理由')

    def test_guarded_mutation_total(self):
        got = sum(r['guarded'] for r in scan_repo())
        self.assertEqual(
            GUARDED_MUTATION_TOTAL, got,
            'guard 段内的最终名变更总数变了：要么新增了受锁写点（好，缩 ③ 账本一起改），'
            '要么有写点滑出了 guard（坏，正是本绊线要抓的）')
