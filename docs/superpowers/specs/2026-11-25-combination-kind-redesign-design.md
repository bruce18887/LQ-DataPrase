# 组合类型重构：批次组合与普通组合同级

日期：2026-11-25
状态：待用户复核
范围：数据模型、组合/批次 API、导入与组合流程、数据管理前端、存量迁移

## 1. 背景与目标

上一轮「组合数据」（`2026-11-24-combination-data-design.md`）把组合做成了纯逻辑分组，但批次仍是物理目录概念，结果三套东西并存：逻辑组合、物理批次、组合内的文本批次号。用户看到的直接问题是：

- 「组合为批次」时批次是主体、组合只是可选项，层级倒置；
- 「组合数据」页里又嵌物理批次目录管理；
- 删组合保留文件、删批次目录删文件，两个「删除」语义相反；
- 文件组合成批次后从文件列表消失，用户以为文件丢了。

本轮目标：

1. **批次组合与普通组合同级**，都挂在 `DataCombination` 下，用 `kind` 区分。
2. **批次组合 = 工厂数据批次**（FT/QA 这类），与物理批次目录一一对应。
3. **普通组合 = 实验室数据**（gage、buyoff、特定 loop data 等），纯逻辑归组，不移动文件。
4. 选中文件后只有一个「组合」入口，先选「普通组合 / 批次组合」。
5. 组合管理页能删除两类组合；删除只解绑，不删文件。
6. 批次报表、批次目录解析、ZIP/目录导入链路保持不变。

## 2. 现状证据

- `apps/datafiles/models.py:5-30`：`DataCombination` 只有 owner/name/name_key/description/时间戳，没有类型字段。
- `apps/datafiles/models.py:48-51`：`file_type` 只有 `single` / `batch`；`models.py:62-64` 的 `batch_name/sub_batch` 是物理来源；`models.py:79-86` 的 `combination` 是逻辑组合、`batch_no` 是组合内文本批次号。
- `apps/datafiles/views/file_views.py:298-390`：`combine` 只接受 single 文件，物理移动到 `batch/<名称>/`，改 `file_type='batch'`；`file_views.py:392-467` 的 `uncombine` 反向移动，且当前**保留** `combination`。
- `apps/datafiles/views/combination_views.py:16-26`：组合 CRUD；`combination_views.py:61-119`：批量归组，当前不校验文件类型和组合类型。
- `apps/datafiles/views/batch_views.py:212-249`：删批次目录会删除该批次的 `DataFile` 行并 `rmtree`。
- `apps/datafiles/views/import_options.py:13-34`：组合 id 只校验 owner；`import_options.py:37-65` 的导入选项；`import_options.py:68-83` 的 `parse_combine_options` 仍接收组合。
- 前端：`frontend/src/pages/data/DataManagement.vue:238-246` 的 Tab key 仍是 `batch`、显示「组合数据」；`frontend/src/pages/data/components/CombineBatchDialog.vue:4` 标题「组合为批次」，`:16-19` 批次为主体，`:39-62` 组合只是可选项；`frontend/src/pages/data/components/combination/CombinationToolbar.vue:20-32` 已有新建/重命名/删除按钮；`CombinationDataTab.vue:243-263` 已有删除确认且文案说明文件保留；`frontend/src/pages/data/components/BatchDataTab.vue` 仍叫「批次」，删除会真删文件。
- 行数实测（2026-11-25）：`file_views.py` 599、`FileListTab.vue` 600、`BatchDataTab.vue` 592、`DataManagement.vue` 439、`CombinationDataTab.vue` 435、`batch_views.py` 298、`serializers.py` 186、`models.py` 131、`combination_views.py` 119、`combination_service.py` 50。
- 现有测试：`test/backend/test_combinations_api.py`、`test/backend/test_combination_import.py`、`apps/datafiles/tests.py` 的 combine/uncombine、`frontend/e2e/data/combination-data.spec.ts`、`combine.spec.ts` 已钉住上一轮行为，本轮需要同步改写。

## 3. 已确认的产品口径

| 决策点 | 结论 |
|---|---|
| 组合类型 | `kind='batch'`（批次组合）与 `kind='lab'`（普通组合），同级 |
| 批次组合与物理批次 | 一一对应；一个物理批次最多一个批次组合 |
| 普通组合 | 实验室数据，纯逻辑归组，不移动文件 |
| 文件归属 | 一个文件最多属于一个组合（保持单 FK） |
| 批次组合成员 | 必须是 `file_type='batch'` 且 `batch_name` 与组合一致的文件 |
| 普通组合成员 | 只能是 `file_type='single'` 的文件 |
| 批次组合创建 | 批次导入、组合为批次组合、对未关联批次补挂；不凭空建空组合 |
| 批次组合改名 | 只改展示名，不改 `batch_name` / 目录 |
| 删除组合 | 两类都只删组合行，成员解绑，文件与目录保留 |
| 删除批次目录 | 仍是破坏性动作，删文件 + 目录，并连带删它的批次组合 |
| 批次号 | 保留为组合内可选子标签，标签规则不变 |
| 批次报表/目录/解析 | 不改查询口径，继续按 `file_type='batch' + batch_name` |
| 组合名唯一性 | 同一 owner 全局唯一（两类共用一个命名空间） |
| 普通组合名长度 | 手工命名最长 40 字符 |
| 批次组合名长度 | 自动取自 `batch_name`，最长 255；超长截断 |
| 存量数据 | 为现有批次补建批次组合；批次文件从普通组合改挂批次组合 |

## 4. 数据模型

### 4.1 `DataCombination` 新字段

```text
kind        CharField(max_length=10, choices=[('batch','批次组合'),('lab','普通组合')], default='lab')
batch_name  CharField(max_length=255, blank=True, default='')
```

- `kind` 创建后不可修改。
- `batch_name` 只在 `kind='batch'` 时有值，创建后不可修改；它指向物理批次目录名。
- 普通组合的 `batch_name` 必须为空字符串。

### 4.2 字段与约束调整

- `name` 从 `max_length=40` 放宽到 **255**；`name_key` 从 80 放宽到 **512**（casefold 可能膨胀）。
- 保留现有唯一约束 `(owner, name_key)`，两类组合共用一个命名空间，避免同名系统标签无法区分。
- 新增条件唯一约束：

```text
UniqueConstraint(
  fields=['owner', 'batch_name'],
  condition=Q(kind='batch'),
  name='uniq_batch_combination_owner_batch_name',
)
```

- 新增检查约束，保证 `kind` 与 `batch_name` 一致：

```text
Q(kind='lab', batch_name='') | (Q(kind='batch') & ~Q(batch_name=''))
```

- `DataFile` 不改：仍是单个 `combination` FK（`SET_NULL`），`batch_no` 保持 40 字符 + 索引。

### 4.3 名称规则

- `normalize_combination_name(raw, max_length)` 参数化：普通组合 40，批次组合 255。
- 普通组合沿用现有规则：trim 后必填、禁止 `/`、`\` 和控制字符。
- 批次组合默认名取 `batch_name`；超长截断；与已有组合（任何类型）重名时依次追加 ` (批次)`、` (2)`、` (3)`……并保证总长不超 255。
- 批次组合改名只走普通组合同样的重名检查；改名不触碰 `batch_name`、成员文件和目录。
- 模型 `save()` 继续统一维护 `name/name_key`，按 `kind` 选择长度上限。

### 4.4 成员不变量

这些是跨表约束，数据库无法用单表 CheckConstraint 表达，由服务层统一校验并用 T1 钉住：

1. `combination.kind='batch'` 的文件必须满足 `file_type='batch'` 且 `batch_name == combination.batch_name`。
2. `combination.kind='lab'` 的文件必须满足 `file_type='single'`。
3. 一个文件最多一个组合（FK 天然保证）。
4. 一个 `(owner, batch_name)` 最多一个批次组合（条件唯一约束保证）。

### 4.5 批次号与系统标签

- `batch_no` 语义不变：组合内可选子标签。
- 系统标签规则不变：

```text
managed_tags = [combination.name] + ([f'{combination.name} / {batch_no}'] if batch_no else [])
```

- 批次组合的 `batch_no` 来源仍是显式值优先、其次 parser 的 `lot_id`；批次导入和组合为批次组合都继续支持。

## 5. API 契约

### 5.1 `/api/v1/combinations/` CRUD

列表响应在现有字段上增加：

```text
kind            "batch" | "lab"
batch_name      批次组合的物理目录名；普通组合为 ""
```

按 `name` 排序不变；管理页可按 `kind` 客户端分组。

创建：

- `kind` 缺省 `lab`。
- `kind='lab'`：`name` 必填，最长 40；`batch_name` 必须为空；重名检查沿用现有逻辑。
- `kind='batch'`：`batch_name` 必填，必须是当前 owner 已存在的物理批次目录（`_safe_batch_dir` + `os.path.isdir`）；`name` 可选，缺省用 `batch_name`，最长 255；同一 `(owner, batch_name)` 已有批次组合返回 400。
- 创建批次组合时，把该 `(owner, batch_name)` 下所有 `file_type='batch'` 文件一次性挂到该组合（用于删组合后的补挂、存量补挂）。
- 批次目录不存在返回 404 `batch_not_found`；参数非法返回 400。

更新：

- 只允许改 `name` / `description`。
- 请求体出现 `kind` 或 `batch_name` 且与当前值不同，返回 400 `validation_error`（字段只读）。
- 普通组合名最长 40，批次组合名最长 255；两类共用全局重名检查。

删除：

- 两类组合统一 `DELETE /api/v1/combinations/{id}/`。
- 只删除组合行；成员 `combination` 置 NULL；文件、批次目录、手动标签、`batch_no` 全部保留。
- 批次组合删除后，该批次在批次目录管理中显示为「未关联批次组合」，可通过 `POST /combinations/ kind='batch'` 重新补挂。

### 5.2 `/api/v1/files/assign_combination/`

- 目标组合必须是 `kind='lab'`；批次组合返回 400 `combination_kind_mismatch`。
- 所有文件必须是 `file_type='single'`；出现批次文件返回 400 `combination_kind_mismatch`，不做部分成功。
- `combination_id=null` 仅允许用于 single 文件的解绑；批次文件请走 `uncombine`。
- `batch_no` 行为不变：缺省保留原值，显式空串清空。

### 5.3 `/api/v1/files/combine/`

- 保留现有 single-only、owner、物理移动、commit 后移动文件、缓存淘汰等行为。
- **移除 `combination_id` 参数**：批次组合由 `batch_name` 自动维护。客户端仍传 `combination_id` 时返回 400 `batch_combination_automatic`。
- 进入事务前调用 `ensure_batch_combination(owner, batch_name)`，把移动后的文件全部挂到该批次组合。
- `batch_no` 仍可显式传入；未传时按现有规则保留/解析。
- 响应沿用 `combined/batch_name/files`，文件序列化新增 `combination_kind`。

### 5.4 `/api/v1/files/uncombine/`

- 除现有 `file_type='single'`、清 `batch_name/sub_batch` 外，**同时清 `combination`**（批次组合不变量要求）。
- `batch_no` 保留为来源元数据；系统标签因组合为空而消失。
- 文件移动和空目录清理完成后，若该 `(owner, batch_name)` 已无任何批次文件，删除对应批次组合（`remove_empty_batch_combination`）。
- 响应沿用 `moved/files`。

### 5.5 `/api/v1/batch-dirs/`

- 列表每行增加 `combination_id` / `combination_name` / `combination_kind`；未关联时为 null。
- 导入：不再接受 `combination_id`，传入返回 400 `batch_combination_automatic`；导入成功后自动建/取批次组合并挂载文件。
- 删除批次目录：现有删文件 + `rmtree` 之外，连带删除该批次的批次组合；响应增加 `deleted_combination` 布尔值。
- 删除子批次：文件删除后若该批次已无文件，同样删除空的批次组合。
- 批次目录改名仍不支持（不在本轮范围）。

### 5.6 上传与导入

- 单文件上传：`combination_id` 可选，但必须是 `kind='lab'`；批次组合返回 400 `combination_kind_mismatch`。
- ZIP 上传、目录导入、SFTP 下载目录导入：不再接受 `combination_id`，传入返回 400；批次组合按 `batch_name` 自动建立并挂载。
- 所有注册入口（ZIP、目录、SFTP、重传已存在路径）必须走同一个批次组合挂载服务，不能只在某一个入口接线；上一轮 `3151f30 fix(data): cover all import registration entry points` 已是先例。
- 重传幂等：组合已存在则复用；组合被删过则重建；已存在的文件行也补挂组合。
- `tags`、`batch_no` 的现有校验和语义不变。

### 5.7 序列化与 DTO

- `DataFileSerializer` / `DataFileListSerializer` 增加只读 `combination_kind`；查询继续 `select_related('combination')`，避免 N+1。
- `/api/v1/files/options/` 增加标量 `combination_kind`，不返回标签数组。
- `/api/v1/files/list_tags/` 形态不变；系统标签会包含批次组合名。
- 标签筛选、搜索继续使用动态 `managed_tags`，不解析字符串反推归属。

### 5.8 错误码

| 场景 | 响应 |
|---|---|
| 组合名为空 | 400 `combination_name_required` |
| 组合名重复 | 400 `duplicate_combination` |
| 组合类型与操作不匹配 | 400 `combination_kind_mismatch` |
| 批次组合由导入/组合维护，不接受手工组合 id | 400 `batch_combination_automatic` |
| 批次目录不存在 | 404 `batch_not_found` |
| 同一批次已有批次组合 | 400 `duplicate_batch_combination` |
| `kind` / `batch_name` 试图修改 | 400 `validation_error` |
| 组合不属于当前用户 | 404 |
| 批量归组包含非本人或非 single 文件 | 404 / 400，整体不修改 |

所有错误继续使用项目统一异常信封。

## 6. 服务层

### 6.1 `combination_service.py`

新增/调整：

```text
normalize_combination_name(raw, max_length=40)
ensure_batch_combination(owner, batch_name) -> DataCombination
batch_combination_name(batch_name) -> str          # 截断 + 重名后缀
assign_batch_files(combination, files_or_qs)       # bulk update
remove_empty_batch_combination(owner, batch_name)
backfill_batch_combinations()                      # 存量迁移/补挂，幂等
validate_combination_membership(combination, files)
```

### 6.2 `ensure_batch_combination`

- 先按 `(owner, batch_name, kind='batch')` 查，存在直接复用。
- 不存在则生成不重名的展示名并创建；创建与查询都要防并发。
- 并发策略：沿用当前「按 owner 串行导入」的既有约束，`IntegrityError` 时回查一次。
- 批次名来自目录名，已通过路径安全校验；仍统一 trim，禁止控制字符。

### 6.3 名称冲突

- 批次组合默认名 = `batch_name`；超过 255 截断。
- `name_key` 已被占用时依次尝试 `"<base> (批次)"`、`"<base> (2)"`……每次保证总长 ≤ 255。
- 名称冲突只影响展示名，不改变 `batch_name` 和成员归属。

### 6.4 存量补挂

- `backfill_batch_combinations()` 按 `(owner_id, batch_name)` 分组处理 `file_type='batch'` 且 `batch_name != ''` 的文件。
- 每组 ensure 组合后 bulk update 成员；幂等，可重复执行。
- 不移动文件、不改 `batch_no`、不删除普通组合。

### 6.5 事务与性能

- 导入组合的创建/挂载与文件行写入在同一事务内；物理移动仍在 commit 后执行（沿用 combine 现有顺序）。
- 导入循环内按 `batch_name` 缓存组合对象，避免逐文件查询。
- 迁移按批分组处理，避免一次性加载全部文件。
- 删除组合是单行删除 + FK `SET_NULL`，不触发逐文件业务逻辑。

## 7. 迁移 0009

### 7.1 结构变更

迁移名：`0009_combination_kind_batch_name`。

1. `DataCombination` 增加 `kind`（默认 `lab`）、`batch_name`（默认 `''`）。
2. `name` 改为 `max_length=255`，`name_key` 改为 `max_length=512`。
3. 增加条件唯一约束 `uniq_batch_combination_owner_batch_name`。
4. 增加 `kind/batch_name` 一致性检查约束。
5. 现有行全部满足 `kind='lab', batch_name=''`，不需要额外回填。

### 7.2 数据迁移

按 `(owner_id, batch_name)` 分组处理 `file_type='batch'` 且 `batch_name != ''` 的文件：

1. 若该组已有批次组合则复用；否则创建，展示名取 `batch_name`，按 255 截断并做重名后缀。
2. 把该组所有文件 `combination_id` 更新为批次组合 id。
3. 原先挂在普通组合上的批次文件会被改挂到批次组合；普通组合本身保留，不删除。
4. 不改 `file_type/batch_name/sub_batch/batch_no`，不移动任何物理文件。
5. `batch_name=''` 的批次文件保持未分组，不猜归属。

迁移实现要求：

- 迁移内使用历史模型（`apps.get_model`），不 import 运行期 `combination_service`，避免未来服务变更让旧迁移失效。
- 迁移内自带最小化的 trim/截断/casefold/重名后缀逻辑。
- 按组处理和 bulk update，避免把全部文件一次载入内存。
- 迁移的成员改挂不可逆：`reverse` 只能删除批次组合并回退字段，不能恢复批次文件原先挂在哪一个普通组合上；在迁移注释和发布说明中写明。

### 7.3 反向迁移

- 删除所有 `kind='batch'` 组合（成员 FK 置 NULL）。
- 恢复 `name/name_key` 长度和约束。
- 移除 `kind/batch_name` 字段。
- 批次文件保持 `file_type='batch'`、`batch_name`、`batch_no` 不变，只是组合归属丢失。

### 7.4 迁移后的运行态

- 管理页会列出所有补建的批次组合。
- 批次报表、批次目录列表、解析缓存、导出分组不读取 `kind`，行为不变。
- 若某批次目录没有任何 `DataFile` 行，迁移不会为它建组合；后续导入或手工补挂时再建。

## 8. 前端设计

### 8.1 信息架构

数据管理 Tab 保留内部 key `batch`，显示名改为 **组合管理**。内容分三层：

1. **组合列表**（新 `CombinationManagePanel.vue`）：全部组合一行一个，列包含名称、类型徽标、批次目录（仅批次组合）、文件数、操作。
2. **组合详情**：选中行后展示现有 `CombinationFileGroups.vue`（按 `batch_no` 分有批次/无批次），以及上传区、Gage/Buyoff 快捷入口。
3. **批次目录**：保留 `BatchDirectorySection.vue` 折叠区，负责 ZIP/SFTP 来源批次、未关联批次和破坏性删除。

组合详情的上传区、「存量文件归组」以及所有归组下拉（导入设置、文件列表、管理页）**只允许普通组合**；选中批次组合时隐藏单文件上传/归组入口，改为提示走批次导入或「组合为批次组合」。否则会产生「single 文件挂批次组合」的非法状态。

管理面板保留现有 testid 语义：`combination-select`、`combination-create`、`combination-rename`、`combination-delete` 继续存在，减少 e2e 改写量；行级新增 `combination-kind-badge`。

按钮语义：

- 「新建组合」只创建普通组合；
- 批次组合由导入、组合为批次组合、对未关联批次补挂产生；
- 删除按钮对当前选中组合生效，两类组合都可用。

### 8.2 文件列表「组合」入口

`FileListToolbar.vue` 的「加入组合」和「组合为批次」合并为一个 **组合** 按钮，打开新 `CombineFilesDialog.vue`。

弹窗结构：

```text
组合类型： (•) 普通组合（实验室数据）   ( ) 批次组合（工厂数据）
普通组合：选择已有普通组合 / 新建组合名；可选批次号
批次组合：新建批次名 / 追加到已有批次；可选批次号
提示：批次组合会把文件移动到批次目录并进入批次报表；普通组合不移动文件
```

规则：

- 普通组合提交走 `assign_combination`，只列 `kind='lab'` 的组合。
- 批次组合提交走 `combine`，批次组合自动建立，不再出现「加入组合（可选）」。
- 新建批次仍要求至少 2 个文件；追加允许 1 个。
- 成功后：普通组合文件留在文件列表；批次组合文件离开文件列表，toast 与跳转组合页沿用现有行为。
- 保留现有 testid：`combine-new-name`、`combine-existing-select`、`combine-batch-no`、`combine-submit`；新增 `combine-kind-lab`、`combine-kind-batch`、`combine-lab-combination`。

### 8.3 删除交互

组合管理页删除确认按类型显示：

- 普通组合：「删除组合后，文件保留为未分组文件。」
- 批次组合：「删除组合后，批次文件仍保留在批次目录中，只是不再属于任何组合；不会删除文件。可在批次目录中重新创建批次组合。」

两类删除都调用同一个 `DELETE /combinations/{id}/`；不出现「同时删除文件」选项。

### 8.4 批次目录区

- 每个批次显示关联状态：批次组合名，或「未关联批次组合」。
- 未关联批次提供「创建批次组合」，调用 `POST /combinations/ kind='batch'` 并挂载现有文件。
- 破坏性「删除批次」仍在这里，确认文案明确：删除文件 + 目录 + 它的批次组合；与组合删除分开。
- 该区的新增动作放在 `BatchDirectorySection.vue`，不要继续堆进 `BatchDataTab.vue`（当前 592 行）。

### 8.5 文案与双主题

- 统一使用「批次组合（工厂数据）」/「普通组合（实验室数据）」，不再用「组合为批次」这种动词式文案。
- 类型徽标使用语义 token：批次组合与普通组合各一色，light/night 分别验证对比度。
- 文件下拉富信息行显示「批次组合 · 名称」或「普通组合 · 名称」。
- 空态、删除确认、批次未关联提示都要在双主题下走查。

### 8.6 组件拆分与 600 行

- 新增 `frontend/src/pages/data/components/CombineFilesDialog.vue`，替代并删除 `CombineBatchDialog.vue`。
- 新增 `frontend/src/pages/data/components/combination/CombinationManagePanel.vue`。
- 新增 `frontend/src/pages/data/components/combination/CombinationKindBadge.vue`。
- `FileListTab.vue` 当前正好 600 行：把组合弹窗的状态与提交逻辑抽到 `frontend/src/pages/data/composables/useFileCombine.ts`，确保整文件行数不增。
- `BatchDataTab.vue` 592 行：只保留原有职责，新增入口放 `BatchDirectorySection.vue`。
- `CombinationDataTab.vue` 435 行：接入管理面板，成员分组逻辑继续留在 `CombinationFileGroups.vue`。
- `DataManagement.vue` 只改 Tab 显示名。
- 后端：把 `combine/uncombine` 及其私有辅助从 `file_views.py`（599 行）外移到新 `apps/datafiles/views/combine_views.py`，URL 不变；`file_views.py` 必须降到 600 以下。
- 新文件本身也要低于 600 行，由 `frontend/test/unit/lineLimit.spec.ts` 兜底。

## 9. 权限与数据隔离

- 组合 CRUD 继续只允许当前 owner；批次组合补挂也只能挂当前 owner 的批次目录。
- 批次目录名继续走 `_safe_batch_dir`，禁止 `..`、路径分隔符和控制字符，防止越权建组合或遍历目录。
- 批量归组/组合/移出仍要求全部文件属于当前 owner，任一不满足整体失败，不做部分成功。
- 管理员跨用户文件列表仍按现有 `owner_id + data_view_all` 规则展示组合名与类型，但不获得组合写权限。
- 隐藏文件：组合列表计数包含隐藏文件（管理面口径不变）；`files/options` 和标签联想继续排除隐藏文件。
- 删除组合不触发任何文件删除，因此不会绕过文件权限或回收站逻辑。

## 10. 性能与一致性

- 文件列表和详情继续 `select_related('combination')`；新增 `combination_kind` 只是同一次 join 的标量字段。
- `files/options` 只增加一个标量字段，不返回标签数组，避免 2 万项响应放大。
- 导入时按 `batch_name` 缓存批次组合，一次导入只查/建一次；沿用「按 owner 串行导入」的既有约束。
- `ensure_batch_combination` 依赖条件唯一约束兜底；并发创建时捕获 `IntegrityError` 后回查。
- 迁移按 `(owner, batch_name)` 分组 bulk update，避免逐文件读写；迁移只改组合归属，不动物理文件。
- `combine` 仍保持「DB 先提交、文件后移动」；批次组合挂载在 DB 事务内完成。
- `uncombine` 在 DB 事务内清组合并按剩余文件数删除空批次组合；物理移动失败时的既有风险与日志行为不变。
- 删除批次目录的 `rmtree` 仍在事务外；批次组合删除放在文件行删除之后，避免组合先消失导致页面误判。

## 11. 验收标准

### 11.1 模型与成员

1. 普通组合只能挂 `file_type='single'`；挂批次文件返回 400。
2. 批次组合只能含 `batch_name` 相同的批次文件；跨批次挂载被拒绝。
3. 同一 `(owner, batch_name)` 只能有一个批次组合，重复创建返回 400。
4. `kind` 和 `batch_name` 创建后不可修改。
5. 一个文件最多属于一个组合；新写入路径都满足该约束。
6. 批次组合改名后系统标签立即变化，成员文件的 `batch_name/file_path/updated_at` 不变。

### 11.2 写入流程

7. ZIP、目录、SFTP 导入自动建/取批次组合并挂载文件；传入 `combination_id` 返回 400。
8. 单文件上传可挂普通组合；挂批次组合返回 400。
9. `combine` 自动建/取批次组合，不再接收 `combination_id`。
10. `uncombine` 清组合并保留 `batch_no`；最后一条文件移出后批次组合被删除。
11. 对未关联批次补挂时，该批次所有现有文件一次性挂上。
12. 重传同一路径幂等：不重复建组合，已存在文件行也补挂。

### 11.3 删除

13. 删除批次组合后文件、目录、批次报表数据都还在；批次目录显示「未关联批次组合」，可再次补挂。
14. 删除普通组合后文件保留为未分组。
15. 删除批次目录会删文件、目录和它的批次组合。
16. 删除子批次导致批次为空时，批次组合一并删除。

### 11.4 迁移

17. 存量批次按 `(owner, batch_name)` 补建批次组合并挂载。
18. 原先挂在普通组合上的批次文件改挂批次组合；普通组合保留，不自动删除。
19. `batch_no`、`file_type`、物理路径不变。
20. 批次组合名超长/重名时按规则截断加后缀，迁移可重复执行。

### 11.5 前端

21. 组合管理页同时列出批次组合与普通组合，类型徽标、文件数、批次目录正确。
22. 文件列表只有一个「组合」入口，切换类型时调用正确的 API。
23. 两类组合的删除确认文案区分清楚，都不删文件。
24. 未关联批次可在批次目录区一键创建批次组合。
25. light/night 双主题下徽标、弹窗、空态、确认框均可用。
26. 所有改动文件低于 600 行，`lineLimit.spec.ts` 通过。

## 12. 测试分层

### T1 后端契约

新增 `test/backend/test_combination_kinds.py`：

- 组合 CRUD：默认 `lab`、`kind`/`batch_name` 只读、名称长度与重名；
- 批次组合补挂：目录不存在、重复批次、挂载已有文件；
- 成员不变量：普通组合拒批次文件、批次组合拒跨批次；
- 删除组合保留文件、批次目录删除连带组合；
- 空批次组合清理、补挂幂等。

扩展 `test/backend/test_combination_import.py`：

- ZIP/目录/SFTP 导入自动建组合；
- 传入 `combination_id` 被拒绝；
- 重传幂等；
- 单文件上传只能挂普通组合。

扩展 `test/backend/test_combinations_api.py`、`apps/datafiles/tests.py`：

- 组合 DTO 新增 `kind/batch_name/combination_kind`；
- `combine/uncombine` 的组合归属与空组合清理；
- 批次目录 DTO 的关联字段与删除行为。

新增 `test/backend/test_combination_migration.py`：

- 用 `MigrationExecutor` 从 0008 迁到 0009，构造存量批次/普通组合，断言补建、改挂和幂等。

### T2 前端纯函数

新增 `frontend/test/unit/combinationKind.spec.ts`：

- 两类组合的文案、徽标、可选项过滤；
- 普通组合下拉只含 `kind='lab'`；
- 类型切换后的默认值与校验。

更新 `frontend/test/unit/combinationTags.spec.ts`、`fileSelectModel.spec.ts`：

- 批次组合名参与系统标签与搜索；
- 类型标签参与富信息行展示。

`lineLimit.spec.ts` 继续作为 600 行机械门禁。

### T3 浏览器

- 更新 `frontend/e2e/data/combination-data.spec.ts`：管理列表、批次组合删除保留文件、改名同步标签。
- 更新 `frontend/e2e/data/combine.spec.ts`：类型切换、批次组合自动建立。
- 新增 `frontend/e2e/data/combination-management.spec.ts`：两类组合列表、删除两类组合、未关联批次补挂。
- light/night 双主题各走一遍关键路径。
- T3 只保留接线证明，完整组合矩阵由 T1 覆盖。

### 门禁节奏

- 每批 commit 前：`cd frontend && npm run test:e2e:affected`。
- 功能收口：`node scripts/e2e_pool.mjs --slots=4` + 后端全套。
- 本改动包含迁移、前端类型与公共 utils，命中全量档，不能只跑模块档。
- Tab 改名和按钮变更触发介绍书：`npm run intro:build` + `node scripts/intro/check.mjs`。

## 13. 文件落点

后端：

- `apps/datafiles/models.py`：`kind/batch_name` 字段与约束；
- `apps/datafiles/migrations/0009_combination_kind_batch_name.py`：结构 + 数据迁移；
- `apps/datafiles/combination_service.py`：名称、ensure、补挂、空组合清理；
- `apps/datafiles/views/combination_views.py`：kind-aware CRUD 与删除；
- `apps/datafiles/views/combine_views.py`：从 `file_views.py` 外移 combine/uncombine；
- `apps/datafiles/views/batch_views.py`：批次目录 DTO、删除连带组合、子批次空组合清理；
- `apps/datafiles/views/import_options.py`、`import_coordinator.py`、`views/_helpers.py`：导入接线与参数拒绝；
- `apps/datafiles/serializers.py`：`kind/batch_name/combination_kind`；
- `apps/datafiles/urls.py`：combine/uncombine 路由指向新模块（路径不变）。

前端：

- `frontend/src/types/index.ts`、`api/combinations.ts`、`api/datafiles.ts`；
- 新增 `pages/data/components/CombineFilesDialog.vue`；
- 新增 `pages/data/composables/useFileCombine.ts`；
- 新增 `pages/data/components/combination/CombinationManagePanel.vue`；
- 新增 `pages/data/components/combination/CombinationKindBadge.vue`；
- 修改 `FileListToolbar.vue`、`FileListTab.vue`（不得增行）、`CombinationDataTab.vue`、`BatchDirectorySection.vue`、`DataManagement.vue`；
- 退役 `CombineBatchDialog.vue`；
- `components/common/fileSelectModel.ts`、`FileSelect.vue` 展示类型。

测试与文档：

- `test/backend/test_combination_kinds.py`、`test_combination_migration.py`；
- `frontend/test/unit/combinationKind.spec.ts`；
- `frontend/e2e/data/combination-management.spec.ts`；
- `docs/intro/guide/04-data.md`、`docs/intro/.vitepress/theme/data.ts`；
- 本规格文档。

## 14. 非目标

本轮不做：

- 一个文件属于多个组合（多对多/双 FK）；
- 没有物理批次的凭空批次组合；
- 修改批次报表、导出分组、SFTP 搜索的查询口径；
- 普通组合移动文件；
- 自动删除空普通组合；
- 批次目录改名；
- `lab` 与 `batch` 类型互相转换；
- 修改 `batch_name`；
- 为没有 `DataFile` 行的空批次目录自动建组合；
- 修改手动标签 20 条/50 字符限制。

## 15. 实施顺序

1. 模型、迁移 0009、`combination_service` 与 T1（含迁移测试）。
2. API：组合 CRUD、assign/combine/uncombine、批次目录、导入接线与 T1。
3. 前端数据层与组件：类型/API、`CombineFilesDialog`、`CombinationManagePanel`、批次目录补挂、双主题。
4. T2/T3、介绍书、全量门禁、发布说明。

每步完成即更新 `docs/tasks/todo.md`；收口前按 `docs/reference/testing-gates.md` 跑全量档。
