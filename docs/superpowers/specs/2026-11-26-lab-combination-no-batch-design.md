# 普通组合不带批次（2026-11-26）

## 背景

2026-11-25 的组合类型重构把 `batch_no` 定义为「组合内可选子标签」，对普通组合
（`kind='lab'`）同样生效：组合详情按批次号分「有批次/无批次」，系统标签生成
`组合名 / 批次号`，单文件导入还会把 parser 解析出的 `LotID` 自动写入 `batch_no`。
用户实测：四个 `gage_m_S*.csv` 以单文件上传后，组合成普通组合 `gage`，界面仍按
`LotID` 分成 4 个「有批次文件」组并生成 `gage / gage_m_S1` 等标签——这不是用户要的
普通组合语义。

## 决议：批次号只属于批次语境

1. **单文件导入不再写批次号**：`_register_file` 只对 `file_type='batch'` 解析
   `batch_no_override` / `metadata.lot_id`；单文件恒为 `''`。刷新导入同理
   （`_refresh_in_transaction` 只允许批次行更新 `batch_no`）。
2. **普通组合不接受批次号**：`/files/assign_combination/` 收到 `batch_no` 返回 400；
   单文件上传（`parse_import_options(allow_combination=True)`）收到 `batch_no`
   返回 400。批次导入（ZIP / 批次目录 / SFTP，`allow_combination=False`）与
   「组合为批次」的显式批次号不变。
3. **系统标签只对批次组合带子标签**：`managed_tags_for(name, batch_no, kind)`，
   仅 `kind='batch'` 生成 `组合名 / 批次号`；普通组合只有 `组合名`。
   后端四处调用（两个 serializer、`file_views` 搜索/筛选、`batch_views` 批次目录 DTO）
   同步传入 kind。
4. **组合详情展示**：普通组合的文件区为扁平列表——不出现「有批次文件/无批次文件」
   分节，分组头不显示「批次号：」；批次组合与「未分组文件」范围保持现状。
   分组本身只按 `file_type='batch'` 行的 `batch_no` 聚合，单文件恒为无批次。
5. **入口收窄**：存量归组弹窗删除「批次号覆盖」「当前批次号」与预览子标签；
   组合弹窗的 lab 分支删除批次号输入（batch 分支保留）；上传区的批次号输入
   明确仅对 ZIP 批次导入生效，CSV 上传不再发送。
6. **文件选择器 `metaText`**：`batch_no` 仅在 `file_type='batch'` 时展示。
7. **存量数据**：迁移 `0010_clear_single_file_batch_no` 清空 `file_type='single'`
   行的 `batch_no`（本机 2026-11-26 实测 4 条：gage_m_S1..S4）。

## 不变项

- `batch_no` 字段与批次组合的 lot 分组/标签不变；批次导入仍从 `LotID` 解析。
- 「组合为批次」仍可显式传批次号；此后批次内的 lot 分组照旧。
- 普通组合仍是逻辑分组：不移动文件、不动磁盘。

## 影响面

- 后端：`combination_service.managed_tags_for`、`_helpers._register_file`、
  `import_coordinator._refresh_in_transaction`、`combination_views.AssignCombinationView`、
  `import_options.parse_import_options`、`serializers`、`file_views`、`batch_views`、
  迁移 `0010`。
- 前端：`CombinationFileGroups.vue`、`CombinationDataTab.vue`、
  `ExistingAssignmentDialog.vue`、`CombineFilesDialog.vue`、`useFileCombine.ts`、
  `FileUploadArea.vue`、`fileSelectModel.ts`、`api/datafiles.ts`。
- 测试：后端 `test_combination_import.py` / `test_combination_file_queries.py` 等；
  单测 `fileSelectModel` 相关；e2e `combination-data.spec.ts`、
  `combination-final-fixes.spec.ts`（zip-upload 的 ZIP 批次号保留）。

## 补记：批次组合里的「缺批次号」措辞（2026-11-27）

批次组合（`kind='batch'`）的文件仍按 `batch_no` 分「有批次/缺批次号」两节，但缺号态
**不得称「无批次文件」**——批次组合本身有批次目录，缺的只是文件上的 LotID：

- 分节标题「缺批次号的文件」+ 一行说明（这些文件没有记录批次号（LotID））；
- 组头「批次号：缺失」（原「批次号：—」）；
- 存量数据用显式命令补齐，见 2026-11-24 设计 §11 的 `backfill_batch_no` 补记。
