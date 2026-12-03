/**
 * 文件信息编辑（显示名 / 产品 / 阶段覆盖）的请求载荷。
 *
 * 三个字段都是**手动列**（后端 `DataFileSerializer` 的 `validate_*` 只 strip、
 * `stage_override` 再 upper），语义是「留空 = 交还给自动口径」：
 *
 * - `display_name` 空 ⇒ 列表回退原名（`utils/fileName.ts`）；
 * - `product_code` 空 ⇒ 落回解析器从文件名识别出的值 / 待修复；
 * - `stage_override` 空 ⇒ `get_stage` 回退 `extract_stage(...)`。
 *
 * 因此**空串必须原样发出、三个键一个都不能省**：PATCH 省略键等于「保留旧值」，
 * 就永远清不掉一档手动覆盖。这也是这里不走 `api/datafiles.ts` 的 `cleanParams`
 * （它按 `v !== ''` 丢空串）的原因。
 */
export interface FileInfoForm {
  displayName: string
  productCode: string
  /** 输入框里是**覆盖值**本身（不是派生出的有效阶段） */
  stage: string
}

export interface FileInfoPayload {
  display_name: string
  product_code: string
  stage_override: string
}

export function buildFileInfoPayload(form: FileInfoForm): FileInfoPayload {
  return {
    display_name: (form.displayName || '').trim(),
    product_code: (form.productCode || '').trim(),
    stage_override: (form.stage || '').trim().toUpperCase(),
  }
}
