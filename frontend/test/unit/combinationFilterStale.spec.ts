import { describe, expect, it, vi } from 'vitest'

/**
 * T2：文件列表「组合筛选」的失效自愈接线（2026-11-30 UI-3 / F10）。
 *
 * `dropStaleSelection` 那条纯判据钉在 `combinationSnapshot.spec.ts`，但**判据得有人调**才算修好：
 * 2026-11-30 验齿时把 `useCombinationSelection.ts` 里那三行消费代码整块删掉，全量 vitest
 * 1552 例照绿 —— 也就是说 F10 当时只有浏览器档（`combination-final-fixes.spec.ts` 的
 * light/night 那条）兜着。本文件把接线挪到最便宜的一档：入参→副作用，无 DOM、无真网络
 * （`combinationsApi` 走 `vi.hoisted` 替身，与 `batchExport.spec.ts` 同一套写法）。
 *
 * 四条各钉一段散文（见 composable 里的行内注释）：失效即归零并重查、仍成立就不许动用户输入、
 * 没选就一次都不发、请求失败时**不清**（别把一次瞬时故障转嫁成用户的输入丢失）。
 */
const { list } = vi.hoisted(() => ({ list: vi.fn() }))

vi.mock('../../src/api/combinations', () => ({ combinationsApi: { list } }))

// vitest 会把 vi.mock 提到 import 之前，所以这里照常静态引入被测模块（同 batchExport.spec.ts）。
import { useCombinationSelection } from '../../src/pages/data/composables/useCombinationSelection'

function row(id: number) {
  return { id, name: `combo-${id}` } as never
}

function harness(onFilterChange = vi.fn()) {
  const api = useCombinationSelection({ onFilterChange })
  return { ...api, onFilterChange }
}

// 刻意没有 `beforeEach(() => list.mockReset())`：断言只看 `onFilterChange`，不看 `list` 被调几次；
// 而 vitest 5 里「reset 之后再挂新的 reject 实现」会让那条已被 catch 的 rejection 变成
// 测试级未处理错误（实测 BODY FINISHED 照打、用例照红）。别顺手把它加回来。

describe('loadCombinations 清掉指向已删除组合的筛选（F10）', () => {
  it('筛选中的组合已不在候选项里 ⇒ 归零并重查一次列表', async () => {
    list.mockResolvedValue({ data: [row(1), row(2)] })
    const { combinationFilter, loadCombinations, onFilterChange } = harness()
    combinationFilter.value = 9
    await loadCombinations()
    expect(combinationFilter.value).toBeNull()
    expect(onFilterChange).toHaveBeenCalledTimes(1)
  })

  it('筛选仍成立 ⇒ 一个字节都不动（不许顺手清掉用户的输入）', async () => {
    list.mockResolvedValue({ data: [row(1), row(2)] })
    const { combinationFilter, loadCombinations, onFilterChange } = harness()
    combinationFilter.value = 2
    await loadCombinations()
    expect(combinationFilter.value).toBe(2)
    expect(onFilterChange).not.toHaveBeenCalled()
  })

  it('本来就没选 ⇒ 归零判据返回 null，等于原值，不发多余一次查询', async () => {
    list.mockResolvedValue({ data: [row(1)] })
    const { combinationFilter, loadCombinations, onFilterChange } = harness()
    await loadCombinations()
    expect(combinationFilter.value).toBeNull()
    expect(onFilterChange).not.toHaveBeenCalled()
  })

  it('候选项请求失败 ⇒ 不清筛选、不重查（瞬时故障不该变成用户的丢失）', async () => {
    list.mockImplementation(async () => { throw new Error('network down') })
    const { combinations, combinationFilter, loadCombinations, onFilterChange } = harness()
    combinationFilter.value = 9
    await loadCombinations()
    expect(combinations.value).toEqual([])
    expect(combinationFilter.value).toBe(9)
    expect(onFilterChange).not.toHaveBeenCalled()
  })
})
