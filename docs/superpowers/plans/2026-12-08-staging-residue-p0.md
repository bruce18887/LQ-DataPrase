# 2026-12-08 临时文件残留 P0 整改

来源：2026-12-08 对「前端关闭 / 后端被杀」场景的上传、下载临时文件审查结论。
工作树：`C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/staging-residue-p0`
分支：`fix/staging-residue-p0`
范围：P0 四项——启动清扫 staging 残留、目录下载断连窗口修复、ZIP 解压原子化、关停时活动临时文件清理。
不在范围：P1（修复中心 staging 残留页、非 SSE 下载取消语义、服务器档 signal/temp 策略、作业产物额外清扫）。

## Global Constraints

- 只在上述工作树内改代码；不得修改主工作树，不得触碰 `Data/`（私有真实样例）。
- Python 解释器固定为 `C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe`，命令一律在该工作树根执行。
- 严格 TDD：先写会红的测试并记录 RED 输出，再实现，最后记录 GREEN 输出。
- 每个 `.py` 文件（含测试文件）不得超过 600 行；改动后必须 `wc -l` 核对。
- `MEDIA_ROOT` 下的删除必须在 `media_guard` 词法段内，或按既有审计账本登记理由；`.bak-*` 永远不得自动删除。
- 所有清理都是 best-effort：单个文件失败只记日志，绝不让清理异常盖住主流程或阻塞启动。
- 不新增前端代码、不跑 Playwright；后端测试按 T1（`apps/*/tests_*.py` 或 `test/backend/`）落位。
- 每个任务独立提交，提交信息用 `fix(storage): ...` / `fix(sftp): ...` / `fix(datafiles): ...` / `test(...)` 的 Conventional Commits 风格；不 push。
- 不派子代理；实现者自己完成本任务，控制器在报告后派审查。

## Task 1: 启动清扫 staging 残留

新增启动清扫器，回收 `MEDIA_ROOT` 与 app 临时目录里已知的 staging 残留；`.bak-*` 只报告不删除。

### 文件与行为

1. 新建 `apps/common/staging_cleanup.py`，提供：
   - `sweep_stale_staging(*, media_root, temp_root, max_age_hours=24.0, now=None, dry_run=False) -> dict`
   - `sweep_stale_staging_from_settings(*, max_age_hours=24.0, dry_run=False) -> dict`，读取 `settings.MEDIA_ROOT` 与 `tempfile.gettempdir()`。
   - 返回字典键固定为：`removed_files`（int）、`removed_dirs`（int）、`reclaimed_bytes`（int）、`backups`（list[str]）、`errors`（list[str]）。
2. 清扫规则（只认这些模式）：
   - `media_root/data/**` 下文件名以 `.part` 结尾的文件 → 删除（超过 `max_age_hours`）。
   - `media_root/data/**` 下文件名以 `.upload-` 开头且以 `.tmp` 结尾的文件 → 删除。
   - `media_root/avatars/` 下文件名以 `.avatar-` 开头且以 `.tmp` 结尾的文件 → 删除。
   - `media_root/data/**` 下文件名包含 `.bak-` 的文件 → **不删除**，路径进 `backups`，日志 `warning` 汇总一条。
   - `temp_root` 下 `mpl_*` 目录与 `lqdp_export_*.xlsx` 文件 → 删除；其它文件一律不动。
   - 不跟随目录符号链接，不扫描 `media_root` 与 `temp_root` 之外的任何路径。
3. 删除段必须写在一个 `with media_guard(timeout=5, context='staging sweep'):` 词法段内；docs 删除调用只写两处 AST 变更原语：循环内一个 `os.remove`、循环内一个 `shutil.rmtree`。`dry_run=True` 只统计、不上锁、不删除。
4. 年龄判断用 `os.stat().st_mtime` 与注入的 `now`（缺省 `time.time()`）；取消/删除失败进 `errors` 并 `logger.warning`，继续下一个。
5. 修改 `apps/export/excelize_helpers.py::save_excelize`：`NamedTemporaryFile(prefix='lqdp_export_', suffix='.xlsx', delete=False)`，让临时中转可被上面的规则识别；保留现有 `finally: unlink`。
6. 接线：
   - `standalone.py::_bootstrap` 末尾调用 `sweep_stale_staging_from_settings()`，打印一行摘要；任何异常只打印 warning，不阻止启动。
   - `apps/common/management/commands/runserver.py::Command.run` 在 `super().run()` 之前调用同一个函数；异常只记 warning，不阻止启动。
7. 更新 `test/backend/test_media_guard_sites.py` 账本：`GUARD_SITES` 增加 `'apps/common/staging_cleanup.py': 1`，`GUARD_SITE_TOTAL` 13→14；`GUARDED_MUTATION_TOTAL` 8→10（新增一个 `os.remove` 与一个 `shutil.rmtree` 词法调用）。不得新增 `UNGUARDED_WRITES` 条目。

### 测试（先红后绿）

新建 `apps/common/tests_staging_cleanup.py`，至少覆盖：
- 老 `.part`、`.upload-*.tmp`、`.avatar-*.tmp` 被删；新文件（mtime 新）保留；
- 老 `.bak-*` 保留并出现在 `backups`；
- 普通 `.csv`、其它 `.tmp`、其它 `.xlsx` 保留；
- 老 `mpl_*` 目录被删、新 `mpl_*` 目录保留、老 `lqdp_export_*.xlsx` 被删；
- `dry_run=True` 不删除但返回候选计数；
- 与 `media_root` 同级的 `Data/` 目录内的同名文件不被触碰（把 `Data` 放在 `media_root` 之外构造）；
- 删除失败（monkeypatch `os.remove` 抛 `OSError`）只进 `errors`，不抛出。

测试隔离：`tempfile.TemporaryDirectory()` + `override_settings(BASE_DIR=<tmp>, MEDIA_ROOT=<tmp>/media)`；`media_guard` 的锁文件会落在 `BASE_DIR`，不得写仓库根。每个用例结束清理。

### 验证命令

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/staging-residue-p0"
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.common.tests_staging_cleanup test.backend.test_media_guard_sites
wc -l apps/common/staging_cleanup.py apps/common/tests_staging_cleanup.py apps/export/excelize_helpers.py standalone.py apps/common/management/commands/runserver.py
```

## Task 2: 目录下载断连窗口修复

修复 `download_dir_events` 在“远端列出的 size 大于实际字节、客户端在补偿进度事件处断开”时遗留完整 `.part` 的缺陷。

### 文件与行为

- `apps/sftp/downloads.py`：删除“文件已读完、补偿进度事件之前”的 `current_partial = None`，把清空保留到该文件发布/丢弃之后（`_publish_part` 失败已丢弃 part；成功则 part 已改名）。保留现有 `GeneratorExit` handler 按 `current_partial` 清理的语义。
- 不改变进度事件形状、注册语义、超时语义。

### 测试（先红后绿）

在 `apps/sftp/tests_download_dir.py` 的 `DownloadDirEventsTests` 增加：
- 名称：`test_generator_exit_on_compensating_progress_cleans_part`
- 构造：`FakeSftp({'/r/a.csv': b'a' * 1400}, chunk_size=700)`；`file_list=[('/r/a.csv','a.csv',2000,0)]`（列出的 size 大于实际 1400）。
- 用 `mock.patch('apps.sftp.downloads.time.time', return_value=1000.0)` 让第一个分块发进度、第二个分块因节流跳过，从而第一次 `next(gen)` 是循环内进度、第二次 `next(gen)` 是补偿进度。
- 第二次 `next` 后 `gen.throw(GeneratorExit)`；断言 `.part` 不存在、最终 `a.csv` 不存在、`DataFile.objects.count()==0`、`pool.invalidate` 被调用一次。
- 先在未修改实现上跑：必须 RED（`.part` 存在）；实现后 GREEN。

### 验证命令

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.sftp.tests_download_dir apps.sftp.tests_download_stream
wc -l apps/sftp/downloads.py
```

## Task 3: ZIP 解压原子化

把 ZIP 成员的落盘改成 `*.part` + 成功后 `os.replace`，失败清理 part，避免进程中断留下截断但以 `.csv` 结尾的文件。

### 文件与行为

- `apps/datafiles/views/_helpers.py::_safe_extract_zip`：
  - 每个成员先写 `target + '.part'`，写完 `os.replace(part, target)` 后才加入 `extracted`。
  - 任一成员失败（`OSError` / `ValueError` / `RuntimeError`）时调用 `discard_media_part(part)` 清理，再继续下一个成员；绝不把 part 计入返回值。
  - 保持 Zip-Slip 守卫、目录项跳过、逐成员失败不整体失败等既有语义。
- `os.replace` 在 `_register_zip_batch_locked` 的 `media_guard(context='zip extract')` 运行时锁内；因词法在 helper 内，更新 `test/backend/test_media_guard_sites.py` 的 `UNGUARDED_WRITES`，登记 `('apps/datafiles/views/_helpers.py', '_safe_extract_zip', 'os.replace')` 一次并写明“运行时在调用方 media_guard 段内；直接调用仅测试/受控入口”。不要改 `GUARD_SITES` 计数。
- 清理 part 用 `media_publish.discard_media_part`（best-effort、失败不抛）。
- `_helpers.py` 改动后仍须 `<600` 行；若接近上限，按 lessons 2026-11-29 先外移等量代码再接线，不得加豁免。

### 测试（先红后绿）

在 `apps/datafiles/tests.py` 的 `SafeExtractZipTests` 增加：
- `test_extract_failure_cleans_part_and_never_publishes_final`：zip 含 `a.csv`，monkeypatch `shutil.copyfileobj` 抛 `OSError('boom')`；断言 `extracted == []`、`a.csv` 不存在、`a.csv.part` 不存在。
- `test_success_leaves_no_part`：正常解压 `a.csv`，断言最终文件存在、`a.csv.part` 不存在。
- 先跑新增失败用例：RED（part 或截断 final 存在）；实现后 GREEN，并跑 `test.backend.test_media_guard_sites`。

### 验证命令

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.datafiles.tests.SafeExtractZipTests apps.datafiles.tests.ZipUploadTests test.backend.test_media_guard_sites
wc -l apps/datafiles/views/_helpers.py
```

## Task 4: 活动临时文件注册表 + 关停清理（下载侧）

新增进程级“活动临时文件”注册表，覆盖 SFTP 下载/落盘的 `*.part`；关停时 best-effort 删除仍在册的路径。

### 文件与行为

- 新建 `apps/common/active_temp.py`（纯 stdlib，不得 import Django）：
  - `register(path)` / `unregister(path)`：用 `os.path.normcase(os.path.abspath(str(path)))` 归一化，线程安全 set。
  - `snapshot() -> frozenset[str]`：当前在册路径。
  - `discard_all() -> list[str]`：取快照并清空，逐个 `os.remove`；`FileNotFoundError` 忽略，其它 `OSError` 记 warning 并返回失败路径；绝不抛。
- `apps/common/shutdown.py::_cleanup`：在 `_close_job_pools()` 之后、`_close_database_connections()` 之前调用 `active_temp.discard_all()`；失败不影响退出。
- **注销收敛在既有发布/丢弃原语**（避免在每个生成器分支重复接线，且 `downloads.py` 已 590 行）：
  - `apps/datafiles/views/media_publish.py::publish_media_part`：`os.replace` 成功后 `active_temp.unregister(part_path)`；replace 抛错时保留在册（由调用方 discard 或关停清理兜底）。
  - `media_publish.discard_media_part`：删除成功或文件本就不存在后 `active_temp.unregister(part_path)`；删除抛 `OSError` 时保留在册，留给关停清理。
  - `apps/sftp/local_paths.py::remove_partial`：`os.remove` 成功或 `FileNotFoundError` 后 `active_temp.unregister(file_path)`；其它 `OSError` 保留在册。
- 生产者只负责**注册**：
  - `apps/sftp/staging.py::fetch_media_file`：创建 part 前 `register(part_path)`；成功发布或失败 discard 会经上面的原语注销。
  - `apps/sftp/downloads.py::download_file_events`：`part_path` 确定后 `register`；后续发布/discard/`_remove_partial` 均走上面的原语注销。
  - `download_dir_events`：每个文件的 `part_path` 创建前 `register`；发布/discard/`_remove_partial` 同样由原语注销；`current_partial` 的清空仍按 Task 2 的时序。
- 更新 `test/backend/test_media_guard_sites.py` 的 `UNGUARDED_WRITES`：新增 `('apps/common/active_temp.py', 'discard_all', 'os.remove')`，次数 1，理由写明“关停路径 best-effort 清理，锁可能不可用/进程即将退出，不能被媒体锁阻塞”。

### 测试（先红后绿）

- 新建 `apps/common/tests_active_temp.py`：
  - register 后 `discard_all` 删除真实临时文件并清空注册表；
  - `unregister` 后 `discard_all` 不删该文件；
  - 不存在的路径不抛、不留在返回错误里；
  - `_cleanup` 调用 `discard_all`：用 `mock.patch('apps.common.shutdown.active_temp.discard_all')` + mock 掉 `_close_job_pools/_close_database_connections/_flush_output`，并复位 `shutdown._shutdown_started`，断言被调用一次。
- 在 `apps/sftp/tests_download_stream.py` 与 `apps/sftp/tests_download_dir.py` 各加一条注册表断言：成功消费事件后 `active_temp.snapshot()` 为空；`GeneratorExit` 清理后也为空。测试 `setUp` 中先 `active_temp.discard_all()` 防止跨用例污染。
- 先运行应 RED（新用例因注册表为空/行为未接而失败或断言失败），实现后 GREEN。

### 验证命令

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.common.tests_active_temp apps.sftp.tests_download_stream apps.sftp.tests_download_dir test.backend.test_media_guard_sites
wc -l apps/common/active_temp.py apps/common/shutdown.py apps/sftp/downloads.py apps/sftp/staging.py
```

## Task 5: 活动临时文件注册表（上传/头像侧）

把上传 staging 的 `.upload-*.tmp` 与头像 `_atomic_write` 的 `.avatar-*.tmp` 纳入同一个注册表；不登记 `.bak-*`。

### 文件与行为

- `apps/datafiles/views/_helpers.py::_stage_single_upload`：`mkstemp` 成功后立即 `active_temp.register(temp_path)`；现有异常分支 `unlink` 后 `unregister`。
- `apps/datafiles/views/upload_publish.py::publish_staged_upload`：`finally` 中 `discard_media_part(temp_path)` 已负责注销，不再重复调用；`.bak-*` 不注册。
- `apps/accounts/views_avatar.py::_atomic_write`：`mkstemp` 后 `register(temporary)`；异常分支 `unlink` 后仍要在 `finally` `unregister`；`os.replace` 成功后 `unregister`（该路径不经过 media_publish 原语）。
- 不改变上传补偿语义与头像原子替换语义；不新增 `.bak-*` 自动清理。

### 测试（先红后绿）

- 在 `test/backend/test_upload_atomic_publish.py` 增加一条注册表用例：直接驱动 `publish_staged_upload`，把 `apps.datafiles.views._helpers.parse_file_meta` 替换为“先断言 `active_temp.snapshot()` 中存在一个以 `.upload-` 开头、`.tmp` 结尾的路径，再返回 `('Unknown', None, {}, 0, 0, '')`”，并让 `write_row` 抛 `DatabaseError`；断言抛错后 `active_temp.snapshot()` 为空、目录无 `.upload-*.tmp`。实现前 RED 的原因是 `parse_file_meta` 调用时注册表里看不到该路径（发布原语在 `write_row` 之前就已注销，不能把观察点放在 `write_row`）。
- 在 `apps/accounts/tests_avatar.py` 增加 `test_avatar_upload_registers_and_releases_temp_path`：用 `mock.patch('apps.accounts.views_avatar.os.replace', side_effect=<断言注册表含 .avatar-*.tmp 后调用真实 replace>)`，走现有上传辅助函数；断言成功后 `active_temp.snapshot()` 为空。`setUp` 先 `active_temp.discard_all()`。
- 先跑新增用例 RED（注册表在操作中找不到临时路径），接完 GREEN；现有补偿/头像用例必须全绿。

### 验证命令

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test test.backend.test_upload_atomic_publish apps.accounts.tests_avatar apps.common.tests_active_temp
wc -l apps/datafiles/views/_helpers.py apps/datafiles/views/upload_publish.py apps/accounts/views_avatar.py
```

## 任务间接口与扫描结论

| 共用面 | Task 1 | Task 2 | Task 3 | Task 4 | Task 5 | 结论 |
|---|---|---|---|---|---|---|
| `test/backend/test_media_guard_sites.py` | 加 guard 站点/计数 | — | 加 UNGUARDED 条目 | 加 UNGUARDED 条目 | — | 顺序编辑，后任务先读现状再追加，不覆盖 |
| `apps/sftp/downloads.py` | — | 移除过早的 `current_partial=None` | — | 加 register/unregister，复用 Task 2 的清理时序 | — | Task 2 先完成，Task 4 依赖其结果 |
| `apps/datafiles/views/_helpers.py` | — | — | ZIP 原子化 | — | 上传 staging 注册 | 顺序编辑，Task 3 先完成 |
| `apps/common/shutdown.py` | — | — | — | 加 discard_all | — | 独立 |
| 活动临时文件 API | — | — | — | 定义 `register/unregister/snapshot/discard_all` | 复用 | Task 4 先完成 |

自洽检查：Task 1 的清扫模式与 Task 3 的 ZIP `.part`、Task 4 的下载 `.part` 同名族；清洗器不删 `.bak-*`，与 Task 5 不登记 `.bak-*` 一致；Task 2 的时序修复是 Task 4 注册表清理正确性的前提。无相互矛盾的 Global Constraints。

## 收口验证（全分支）

- 逐任务测试全绿、`test_media_guard_sites` 全绿、所有改动文件 `<600` 行。
- 后端相关套件：至少 `manage.py test apps.common apps.sftp apps.datafiles apps.accounts test.backend` 的相关标签；若时间允许按 `docs/reference/testing-gates.md` §1 跑后端全量。前端 e2e 本轮不涉及页面，按 affected 判据若判 `NO AFFECTED TESTS` 需在收口记录里写明。
- 不 push；本地分支完成后按用户偏好保留，等待合并指示。
