import type { DataCombination, DataFile } from '../../../../types'
import { dropStaleSelection } from '../../../../utils/staleSelection'

/**
 * 组合页那一份「组合 + 全量文件」快照的装载（2026-11-30 UI-3 / F5）。
 *
 * 为什么要把它从 `CombinationDataTab.vue` 的 `loadAll` 里搬出来：文件列表是**分页**拉的
 * （`page_size=100`，>100 个文件时两页以上），而搬出来之前 `combinations.value` 在翻页
 * **之前**就被赋值了 —— 于是「组合已换成新的、文件还是旧的」这种混合快照会真的落到界面上：
 * 统计带、组合列表按新数据画，右侧文件区还是上一个组合的成员，且没有任何一处提示两者不同源。
 * 一次中途失败（第 3 页 abort / 500）就把界面停在半更新态。
 *
 * 这里的不变量（T2 逐条钉在 `test/unit/combinationSnapshot.spec.ts`）：
 * **要么整体提交，要么一份都不动。** 两份 ref 只在「组合 + 全部分页都拿到」之后一次性写入，
 * 任一页失败直接抛出（调用方 catch 即可，两份 ref 仍是上一份成功快照）；
 * 被更晚一次刷新取代时返回 `false`，同样一个字都不写。
 */

/** 组合页拉全量文件用的页大小（e2e 侧靠 `page_size=100` 认这批请求，见 combination-final-fixes.spec.ts） */
export const FILES_PAGE_SIZE = 100

/** Vue ref 够用的最小面（T2 用普通对象当替身，不必拖进响应式运行时） */
export interface RefLike<T> {
  value: T
}

/** DRF 分页体是 `{results,next}`；裸数组是旧桩/无分页端的形状，两种都得容 */
type PageBody<F> = F[] | { results?: F[]; next?: string | null }

export interface CombinationSnapshotDeps {
  listCombinations: () => Promise<{ data: unknown }>
  listFilesPage: (page?: number) => Promise<{ data: unknown }>
}

export interface CombinationSnapshotState {
  combinations: RefLike<DataCombination[]>
  files: RefLike<DataFile[]>
  activeId: RefLike<number | null>
}

/**
 * 从 DRF 的 `next` 链接里取页码。
 * 取不到 `page` 参数就交回 `undefined`，让服务端按默认排序走下一批 —— 与搬出来之前
 * `Number(...) || undefined` 的口径逐字一致（`0`/`NaN` 都落回 undefined）。
 *
 * 基底从 `window.location.origin` 换成固定串：`next` 是绝对 URL 时基底根本不参与解析，
 * 是相对链接时这里只取 `page` 查询参数，换基底改不了它 —— 换来的是这个函数在
 * node 环境（T2 分层，无 DOM）里也能直接跑，不必为一次纯字符串解析造假 window。
 */
export function pageFromNextUrl(next: string | null | undefined): number | undefined {
  if (!next) return undefined
  return Number(new URL(next, 'http://snapshot.local').searchParams.get('page')) || undefined
}

/**
 * 拉齐「组合列表 + 全部分页文件」并一次性提交。
 *
 * @param isCancelled 序号守卫：更晚一次刷新已经开始时就返回 true，本次整体作废（不提交半份）。
 * @returns `true` = 已提交新快照；`false` = 被取代、什么都没写。
 * @throws 任一请求失败时抛出，且**不写任何 ref** —— 调用方 catch 住即可保住上一份快照。
 */
export async function refreshCombinationSnapshot(
  deps: CombinationSnapshotDeps,
  state: CombinationSnapshotState,
  isCancelled: () => boolean = () => false,
): Promise<boolean> {
  const [comboResp, fileResp] = await Promise.all([
    deps.listCombinations(),
    deps.listFilesPage(1),
  ])
  if (isCancelled()) return false
  const nextCombinations = Array.isArray(comboResp.data)
    ? (comboResp.data as DataCombination[])
    : []
  const firstBody = fileResp.data as PageBody<DataFile>
  const loaded: DataFile[] = Array.isArray(firstBody) ? [...firstBody] : [...(firstBody.results ?? [])]
  let next = Array.isArray(firstBody) ? null : (firstBody.next ?? null)
  while (next) {
    const response = await deps.listFilesPage(pageFromNextUrl(next))
    if (isCancelled()) return false
    const body = response.data as PageBody<DataFile>
    loaded.push(...(Array.isArray(body) ? body : (body.results ?? [])))
    next = Array.isArray(body) ? null : (body.next ?? null)
  }
  if (isCancelled()) return false
  // 提交点：三份状态一起换，界面上不存在「新组合 + 旧文件」的那一帧。
  state.combinations.value = nextCombinations
  state.files.value = loaded
  // activeId 最后校正：组合被删掉了就退回未选中，否则文件区会继续对着一个不存在的组合渲染。
  state.activeId.value = dropStaleSelection(state.activeId.value, nextCombinations)
  return true
}
