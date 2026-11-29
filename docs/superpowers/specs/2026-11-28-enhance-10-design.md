# 功能增强批十项（认证 / 上传 / 数据页 / 图表跳转）设计

日期：2026-11-28
状态：设计已获用户批准（4 个口径已拍板），进入实施
范围：`feat/enhance-10` 分支，四个批次

## 1. 用户需求与已拍板口径

| # | 需求 | 口径 |
|---|---|---|
| 1 | 查看数据页导出 CSV 改为导出原始 CSV（源文件） | 直接流式返回上传时的原始文件，文件名用原始名；筛选导出仍由「导出标红Excel」承担 |
| 2 | 上传超时延长（150MB 常传不上） | 仅上传请求超时 120s → 30 分钟；服务端无超时需改 |
| 3 | 上传时校验数据行数与表头 Total | 解析器提取 `Total`；不一致**警告但允许上传**，列表/详情标注 |
| 4 | 头像设置 | 上传 + 前端裁剪 + 服务端统一压到 256×256 JPEG；无图回退首字母 |
| 5 | 60 分钟无服务器请求回登录页 | 客户端活动门；**「记住我」会话豁免** |
| 6 | 首次登录必须改密，此后每 6 个月重设，管理员除外 | 新建账号首次登录强制；存量不强制、6 个月自上线日起算；管理员豁免 |
| 7 | UI 图标化（文件列表操作列等） | 本次落地文件列表与用户管理两处操作列；主操作保留图标+文字 |
| 8 | 文件列表操作列增加「分析」 | 打开数据分析页并预选该文件（单文件 tab） |
| 9 | 账号有效期：新账号 3 个月，存量 6 个月，管理员可延期 | 到期拒绝登录/接口 403；**管理员豁免** |
| 10 | 直方图/序列分布圈选右键跳转查看数据 | 跳到 `/data` 查看标签，定位最小序列号行 + 当前测试项列并高亮 |

已拍板的四个决策：

1. 空闲超时与「记住我 30 天」共存：**记住我豁免空闲超时**；普通会话 60 分钟无请求回登录页。
2. 行数不一致：**警告但允许上传**，文件列表/详情标注 `Total=X / 实际=Y`。
3. 有效期到期：**管理员账号豁免**；普通账号登录与已登录接口一律 403 `account_expired`。
4. 存量账号**不强制**下次登录改密；6 个月周期从本版本上线时刻起算。

## 2. 现状事实（实施前已核实）

- Django 6.0.9 + DRF 3.18 + simplejwt 5.5.1；access 30 分钟、refresh 7 天、记住我 30 天，
  `ROTATE_REFRESH_TOKENS + BLACKLIST_AFTER_ROTATION` 开启。
- 上传解析**同步**在 HTTP 请求内完成（无 Celery）；前端上传超时硬编码 `120_000` ms
  （`frontend/src/api/datafiles.ts:178,194`）；后端、Electron、vite 代理无超时限制；
  `DATA_UPLOAD_MAX_MEMORY_SIZE` 不拦文件流，>2.5MB 走临时文件。
- 表头 `Total` 未解析；实测三格式解析行数与 `Total` 逐字相等：
  CTA 2525=2525、STS 14174=14174、CP 17159=17159；ETS88 表头无 `Total`。
- 查看数据 CSV 导出是重算（`/export/to_csv/` → `export_to_csv_file`），源文件完整保存在
  `MEDIA_ROOT/data/<user>/...`（`DataFile.file_path` 相对路径，`resolve_file_path` 还原）。
- 账号模型无头像/密码时间/有效期字段；已有改密端点、管理员重置、审计（10 个固定事件码）、
  登录锁定、管理员自锁保护。
- 查看数据是 `/data` 页签内的 AG Grid infinite row model；已有
  `ensureNodeVisible + ensureColumnVisible + flashCells` 定位先例（`useBinCellMenu.ts`）。
- 分析页圈选已有右键菜单；直方图值域选区经 `/analysis/histogram/` 顶层
  `selection_serials` 回传序列号；序列图矩形选区前端已知 `serials`。
- 600 行红线附近：`apps/accounts/views.py` 587、`DataBrowserAgGrid.vue` 600、
  `FileListTab.vue` 579、`FileListTable.vue` 530。新逻辑必须外移。

## 3. 批次 1：认证与账号（#4 #5 #6 #9）

### 3.1 数据模型

`apps/accounts/models.py`（User）新增：

```python
must_change_password = models.BooleanField(default=False)
password_changed_at = models.DateTimeField(default=timezone.now)
valid_until = models.DateTimeField(null=True, blank=True)   # null = 不限
avatar_path = models.CharField(max_length=255, blank=True, default='')
avatar_updated_at = models.DateTimeField(null=True, blank=True)
```

迁移：

- `AddField` 五个字段；`password_changed_at` 的 one-off default 用 `timezone.now`。
- 数据迁移：非管理员 `valid_until = now + 180d`；管理员 `valid_until = None`；
  `must_change_password = False`（存量不强制）；`password_changed_at = now`。
- 新账号：模型默认值保证 `password_changed_at` 有值（测试里 `create_user` 也安全），
  `valid_until` 由创建 API 默认 +90 天；直接 ORM 创建的测试/运维账号为 null（不限）。

### 3.2 生命周期判定（纯函数）

`apps/accounts/lifecycle.py`：

```python
PASSWORD_MAX_AGE_DAYS = 180      # settings.ACCOUNT_PASSWORD_MAX_AGE_DAYS
ACCOUNT_DEFAULT_VALIDITY_DAYS = 90  # settings.ACCOUNT_DEFAULT_VALIDITY_DAYS

def is_admin(user) -> bool
def password_gate_reason(user, now=None) -> None | 'first_login' | 'expired'
def account_gate_reason(user, now=None) -> None | 'expired'
def days_remaining(until, now=None) -> int | None
```

- 管理员（`role == 'administrator'` 或 `is_superuser`）两个 gate 恒 None。
- 密码：`must_change_password` → first_login；`password_changed_at is None` → None
  （只可能来自异常数据，不误伤）；`now - changed >= 180d` → expired。
- 有效期：`valid_until is None` → None；`now >= valid_until` → expired。

### 3.3 认证门（全局）

新增 `apps/accounts/authentication.py` 的 `LifecycleJWTAuthentication(JWTAuthentication)`，
替换 `REST_FRAMEWORK.DEFAULT_AUTHENTICATION_CLASSES`：

- 认证成功后：先查 `account_gate_reason` → 403 `account_expired`；
  再查 `password_gate_reason` → 403 `password_change_required`。
- 豁免路径：`/api/v1/auth/change-password/`、`/api/v1/auth/profile/`、
  `/api/v1/auth/refresh/`、`/api/v1/auth/logout/`、`/api/v1/auth/avatar/`。
- 异常类定义在 `apps/common/exceptions.py`（`PasswordChangeRequired` / `AccountExpired`），
  加入 `_KNOWN_EXCEPTIONS` 以保留稳定机器码（否则全局处理器会退化成 `forbidden`）。
- `TokenRefreshView` 的 `authentication_classes=()`，需在 `LastLoginTokenRefreshView.post`
  里显式拒绝过期账号（返回同形 `error_response('account_expired', ..., 403)`）；
  改密门不拦 refresh（强制改密页需要续签）。

### 3.4 登录 / 资料 / 改密 / 重置

- `LoginView`：`account_gate_reason` 在发 token 前拒绝（403 `account_expired`，
  审计 `login_failure` reason `account_expired`）；成功响应增加
  `password_change_required`、`password_change_reason`、`valid_until`。
- `/auth/profile/` 增加 `password_change_required`、`password_change_reason`、
  `valid_until`、`days_remaining`。
- `ChangePasswordView`：拒绝新旧相同（400 `same_password`）；成功后
  `password_changed_at=now`、`must_change_password=False`、吊销 refresh（沿用现状）。
- 管理员重置密码：`must_change_password=True`、`password_changed_at=now`。
- 审计：沿用 `password_changed` / `password_reset` / `user_updated`，不新增事件码。
- `LOGIN_FAILURE_REASONS` 增加 `account_expired`（只加原因值，不加事件码）。

### 3.5 管理员有效期 API / UI

- `UserCreateSerializer`：可选 `valid_until`；缺省 = now + 90 天；
  创建时 `must_change_password=True`。
- `UserSerializer`：`valid_until` 可写（仅管理员视图集可达），校验必须晚于当前时间
  （null 允许 = 不限）；`AUDITABLE_FIELDS += 'valid_until'`。
- 前端 `UserManagement.vue`：新增「有效期」列（剩余天数 ≤7 红、≤30 橙、null「不限」）；
  行操作新增「延期」弹窗（+3/+6/+12 月、自定义日期），PUT `valid_until`。
- `AccountDialog.vue` 展示自己的有效期与剩余天数。

### 3.6 头像

- `apps/accounts/avatar.py`：≤2MB、Pillow `verify()` + 重新打开、居中裁方、LANCZOS
  缩到 256×256、JPEG q85；原子写 `MEDIA_ROOT/avatars/<user_id>.jpg`。
- `apps/accounts/views_avatar.py`：`POST /auth/avatar/`（multipart `file`）返回
  `{avatar: dataURL}`；`DELETE /auth/avatar/` 清理文件与字段。
- `/auth/profile/` 返回 `avatar`（base64 data URL，25–40KB）。**不新增公开 media 路由**，
  避免把数据目录暴露出去。
- 前端：`UserAvatar.vue`（图片或首字母 + 用户名哈希稳定配色）、`AvatarCropDialog.vue`
  （canvas 拖拽/缩放）、`utils/avatarCrop.ts` 纯函数；顶栏与个人资料弹窗接入；
  `authApi.uploadAvatar / deleteAvatar`。

### 3.7 空闲超时（记住我豁免）

- `frontend/src/utils/idle.ts` 纯函数：

```ts
export const IDLE_LIMIT_MS = 60 * 60 * 1000
export const REMEMBER_KEY = 'lqdpr_remember_session'
export const ACTIVITY_KEY = 'lqdpr_last_activity_at'
export function shouldIdleLogout(lastAt: number | null, now: number,
                                 remember: boolean, limit = IDLE_LIMIT_MS): boolean
```

- axios 请求拦截器调用 `touchActivity()`（内存实时更新，localStorage 最多 30s 写一次）。
- 每 30s 检查；超时 → best-effort `/auth/logout/` + `clearSession()` →
  `/login?reason=idle`。
- 启动时（路由守卫拉 profile 之前）用持久化时间戳做同样判定，防「关掉 2 小时再打开」绕过。
- 登录时把 `remember` 写进 `REMEMBER_KEY`；`clearSession()` 一并清除。
- 登录页显示「超过 60 分钟未操作，请重新登录」。
- **安全边界**：这是客户端行为门；真正的令牌边界是 access 30 分钟 + refresh 轮换/黑名单。
  不做服务端 last-seen 表。

### 3.8 强制改密页

- 新路由 `/force-password-change`（MainLayout 之外，`requiresAuth`），
  `ForcePasswordChangePage.vue`：旧密码 + 新密码 + 确认，不可跳过；成功 → 清会话 →
  `/login?reason=password_changed`。
- 路由守卫：`user.password_change_required` 且不在该页 → 重定向；不再需要且在该页 → 回首页。
- axios 拦截器：403 `password_change_required` → 跳该页；403 `account_expired` →
  清会话 → `/login?reason=expired`。
- 登录页：登录响应带标记时直接进强制改密页。

## 4. 批次 2：上传链路（#2 #3）

### 4.1 超时

- `frontend/src/api/datafiles.ts` 导出 `UPLOAD_TIMEOUT_MS = 30 * 60 * 1000`，
  `upload` / `uploadMultiple` 使用它；全局 API 仍 30s。
- 上传区静态提示：「大文件（100MB 以上）上传与解析可能需要数分钟，请保持页面打开。」
- 验收：150MB 真文件人工上传一次（记录耗时）；现有上传 e2e 作为接线证明。

### 4.2 行数校验

- `apps/datafiles/parsers/base.py`：

```python
_TOTAL_LINE_RE = re.compile(r'^Total\s*[,:]\s*(\d+)')
def extract_declared_total(lines, scan_limit=HEADER_KEEP) -> int | None
```

  `BaseAteCsvParser.parse` 的 metadata 增加 `declared_total`（None 允许）；
  ETS88 无此项，保持缺省。
- `DataFile` 新增 `declared_row_count = IntegerField(null=True, blank=True)` + 迁移。
- `_register_file` 写入 `declared_row_count`；`_refresh_in_transaction` 在同路径重传时
  同步更新 `row_count/col_count/declared_row_count/metadata`（内容已变，旧值会撒谎）。
- `DataFileSerializer` 暴露 `declared_row_count` 与 `row_count_mismatch`
  （`declared is not None and declared != row_count`）。
- 前端：上传响应出现 mismatch → `ElMessage.warning` 列出文件与两数；
  文件列表文件名旁警告图标（tooltip 两数）；`FileRowDetail` 展示两数。
- ZIP 批量逐文件生效（每条 DataFile 自带 mismatch）。

## 5. 批次 3：查看数据与文件列表（#1 #7 #8）

### 5.1 导出原始 CSV

- 后端 `GET /export/to_source/?file_id=`（`ExportViewSet` 新 action）：
  所有者校验（与 `load_user_file` 同口径，不加载 DataFrame）→ `resolve_file_path` →
  `FileResponse(open(path,'rb'), as_attachment=True, filename=datafile.filename,
  content_type='text/csv')`；缺失 → 404 `file_not_found`。
- 前端 `useBrowserExport.exportCsv` → GET 上述端点；按钮「导出原始CSV」；
  tooltip「下载上传时的原始文件（含表头），不受当前筛选影响」；文件名取
  `Content-Disposition`，回退 `datafile.filename`。

### 5.2 图标化 + 分析入口

- 新组件 `FileRowActions.vue`：查看数据（View）、分析（TrendCharts）、隐藏/取消隐藏
  （Hide/View）、删除（Delete），`el-button text circle + el-tooltip + aria-label`，
  `data-testid="file-action-{view|analyze|hide|delete}"`；操作列 240 → ~140。
- 「分析」：`FileListTab` → `DataManagement.analyzeFile(id)`：
  `useSingleTabStore().fileId = id`、`selectedParam = ''`、
  `analysisStore.activeTab = 'single-param'` → `router.push('/analysis')`。
- 用户管理抽出 `UserRowActions.vue`：编辑（Edit）、重置密码（Key）、解锁（Unlock）、
  停用/启用（CircleClose/CircleCheck）、删除（Delete），同样 tooltip + aria-label。
- 主操作（上传、加载数据、导出）保持图标+文字；完整清单见 §7。

## 6. 批次 4：图表跳转查看数据（#10）

### 6.1 后端行定位

`/browse/` 新增可选 `locate_serial` 与 `locate_serial_col`（仅 `page==1` 计算）：

- 序列列：显式列名若存在则用；否则回退 `column_profile.serial_column`；都没有 → 忽略。
- 在**已应用 filter_model/sort/pass_filter 的 df** 上做精确匹配（数值列按数值，
  字符串列按字符串），返回首个匹配的 0-based 行号 `locate_index`；未命中 → `null`。
- 响应新增 `locate_index`、`locate_serial`、`locate_col`（仅 page==1）。
- 成本：一次 O(n) 比较，与首包序列化同量级；不做缓存。

### 6.2 分析页右键

- `ChartContextMenu` 增加「查看数据」项（有选区时显示）。
- 序列图：`ChartSelection.serials` 已知 → `firstSerial()` 取数值最小（全部可数值化时），
  否则字符串最小；带 `serial_col`。
- 直方图：值域选区 → 复用 histogram 请求（带 selection、同当前排除/过滤口径），
  读顶层 `selection_serials` → 取最小；字段缺席（无序列列/超上限）→
  toast「该选区无法定位到芯片」并且不跳转。
- 跳转 `/data?tab=view&fileId=…&serial=…&serialCol=…&param=…`。

### 6.3 查看数据定位

- `DataManagement` 读 query：`viewFile(fileId)`，把一次性 `gotoTarget`
  `{serial, serialCol, param}` 传给对应 `DataBrowserAgGrid`；消费后
  `router.replace` 清掉 goto 参数（保留 tab/fileId 无意义，直接清空 query）。
- `DataBrowserAgGrid` 新 prop `gotoTarget`；首包 browse 请求带
  `locate_serial / locate_serial_col`；响应 `locate_index` 非 null 时：
  - 若 `param` 不在当前显示列 → 自动加入 `selectedTestCols`；
  - `ensureIndexVisible(index, 'middle')` → `ensureColumnVisible(param, 'middle')`；
  - 轮询 `getDisplayedRowAtIndex(index)` 直到渲染（≤10s），然后
    `flashCells({rowNodes:[node], columns:[param]})` 并 toast「已定位到序列号 X」。
- 逻辑外移到 `frontend/src/pages/data/composables/useSerialGoto.ts`，保持
  `DataBrowserAgGrid.vue ≤ 600`。

## 7. 图标化清单（回答 #7）

| UI | 处理 |
|---|---|
| 文件列表操作列（查看/分析/隐藏/删除） | 本次纯图标 + tooltip |
| 用户管理操作列（编辑/重置/解锁/停用启用/删除） | 本次纯图标 + tooltip |
| 文件列表工具栏（上传/SFTP/搜索） | 保留图标+文字（主操作，可发现性优先） |
| 查看数据工具栏（加载/导出） | 保留图标+文字 |
| 分析页/导出页/设置页 | 已足够稀疏，不改 |
| 组合管理行操作 | 后续批次评估（本批不动） |

无障碍：每个纯图标按钮必须有 `aria-label` 与 `el-tooltip`，保留或新增 `data-testid`；
e2e 选择器从 `hasText` 迁移到 `getByTestId` / `getByRole(name)`。

## 8. 测试分层与门禁

- T1（后端契约）：生命周期边界、认证门、登录/刷新/改密/重置、有效期默认与延期、
  头像处理、`declared_total` 三格式、定位索引、原始下载字节级相等。
- T2（前端纯函数）：`shouldIdleLogout`、`firstSerial`、`avatarCrop` 源矩形、
  上传超时常量回归。
- T3（浏览器）：强制改密闭环、空闲超时（Playwright clock 快进）、头像上传回显、
  行数不一致提示、原始 CSV 下载、文件操作图标与分析跳转、图表圈选右键跳转定位、
  管理员延期。双主题覆盖新增 UI。
- 每批 commit 前 `npm run test:e2e:affected`；收口 `node scripts/e2e_pool.mjs --slots=4`
  + 后端全套；判绿取末尾 `RESULT:` 行。
- e2e 账号态：`auth.setup` 写入 `lqdpr_remember_session=1` 与新鲜活动时间，
  避免长套件被空闲门误踢；空闲用例自建 context 清掉该标记。

## 9. 600 行与拆分

- `apps/accounts/views.py`：先把 `UserManagementViewSet` 拆到
  `apps/accounts/views_users.py`（urls 改导入），登录/资料/改密留在原文件；
  头像另起 `views_avatar.py`。
- `DataBrowserAgGrid.vue`（600）：定位逻辑进 `useSerialGoto.ts`。
- `FileListTable.vue`（530）/`FileListTab.vue`（579）：行操作进 `FileRowActions.vue`。
- `UserManagement.vue`（392）：行操作/延期弹窗进子组件。

## 10. 不做的事

- 不做分片/断点续传；不做服务端空闲计时；不做公开 media 路由；不引入裁剪依赖；
  不做主工具栏纯图标化；不为 ETS88 凭空发明 Total 校验；不改「记住我」30 天令牌策略。

## 11. 发布注意

- 迁移对存量非管理员写入 180 天有效期；上线前管理员应核对是否存在长期离线账号。
- 本批进入下一个 release；1.0 RC 计划不受影响（本分支独立）。
- 介绍书同步因主工作树另一会话在改 `docs/intro/`，等其收口后按触发项补：
  数据管理操作列图标、分析入口、账号有效期/头像/强制改密、登录空闲提示。
