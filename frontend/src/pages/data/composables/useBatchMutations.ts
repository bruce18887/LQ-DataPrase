import { ElMessage, ElMessageBox } from 'element-plus'
import { datafilesApi, type BatchDirInfo } from '../../../api/datafiles'
import { groupFileCount, type BatchGroup } from './useBatchGroupStats'

/**
 * 「来源批次目录」的四条写操作（删目录 / 删批次 / 删子批次 / 移出批次）。
 *
 * 2026-11-30 从 `BatchDataTab.vue` 原样外移：四条流程本来就是同一个形状
 * （确认框 → 调接口 → 成功提示 → 重拉目录 → 通知全局失效），差别只有文案与端点；
 * 留在组件里既是 581/600 行闸的负担，也让「写后要让谁刷新」散在四处各写一遍
 * —— F3 的根因正是这一处冒泡漏了。收成一个入口后，补冒泡只需要接一次线。
 *
 * 外移不改行为：确认框标题/按钮文案、`await` 顺序（提示 → 清勾选 → 重拉 → 通知）、
 * 以及「取消与真实错误共用一个裸 catch」都逐字保留 —— 出错出声交给 axios 拦截器，
 * 是本页所有写路径的既有约定（对照组件里的 `importDir`）。
 */
export interface BatchMutationHooks {
  /** 写成功后重拉批次目录，把界面拉回服务端真值 */
  reload: () => Promise<void> | void
  /** 该批次当前的勾选 id（「移出选中的 N 个」按它取要移的成员） */
  selectionOf: (batchName: string) => number[]
  /** 写成功后清掉该批次的勾选集合（旧 id 已不在批次里，留着会让按钮数错对象） */
  clearSelection: (batchName: string) => void
  /**
   * 一次写操作真正落地后的收尾通知（组件用它 bump 全局 filesVersion）。
   * UI-3 的 F3 在这一处补上向父级冒泡，四条流程一起生效。
   */
  onChanged: () => void
}

export function useBatchMutations({ reload, selectionOf, clearSelection, onChanged }: BatchMutationHooks) {
  /**
   * 确认 → 执行 → 重拉 → 通知。
   *
   * 任一步抛错都停在这里：ElMessageBox 取消 reject `"cancel"`，真实错误的 toast 由
   * axios 拦截器弹，所以取消与失败必须走同一个 catch，否则一次取消就是一条未捕获异常。
   * 失败时**不**重拉、**不**通知 —— 界面继续拿着上一份真值，而不是被一次没落地的写搞成半更新。
   */
  async function runMutation(
    message: string,
    options: { title: string; confirmText: string },
    action: () => Promise<void>,
  ) {
    try {
      await ElMessageBox.confirm(message, options.title, {
        confirmButtonText: options.confirmText,
        cancelButtonText: '取消',
        type: 'warning',
      })
      await action()
      await reload()
      onChanged()
    } catch {
      // 取消与接口失败都不额外出声（理由见上面那段）
    }
  }

  async function deleteDir(dir: BatchDirInfo) {
    await runMutation(
      `确定删除目录 "${dir.name}" 及其 ${dir.file_count} 个文件吗？此操作不可恢复。`,
      { title: '确认删除', confirmText: '删除' },
      async () => {
        await datafilesApi.deleteBatchDir(dir.name)
        ElMessage.success(`目录 "${dir.name}" 已删除`)
      },
    )
  }

  async function deleteBatch(group: BatchGroup) {
    await runMutation(
      `确定删除批次 "${group.name}" 及其 ${groupFileCount(group)} 个文件吗？此操作不可恢复。`,
      { title: '确认删除批次', confirmText: '删除' },
      async () => {
        await datafilesApi.deleteBatchDir(group.name)
        ElMessage.success(`批次 "${group.name}" 已删除`)
      },
    )
  }

  async function deleteSubBatch(batchName: string, subBatchName: string) {
    await runMutation(
      `确定删除子批次 "${subBatchName}" 及其文件吗？此操作不可恢复。`,
      { title: '确认删除子批次', confirmText: '删除' },
      async () => {
        await datafilesApi.deleteSubBatch(batchName, subBatchName)
        ElMessage.success(`子批次 "${subBatchName}" 已删除`)
      },
    )
  }

  async function uncombine(paths: number[], batchName: string, count: number) {
    await runMutation(
      `确定将 ${count} 个文件从批次 "${batchName}" 移出吗？文件将恢复为单文件。`,
      { title: '移出批次', confirmText: '移出' },
      async () => {
        const { data } = await datafilesApi.uncombineFiles(paths)
        ElMessage.success(`已将 ${data.moved} 个文件移出批次 "${batchName}"`)
        clearSelection(batchName)
      },
    )
  }

  /** 「移出选中的 N 个」：ids 与按钮文案上的 N 同源，不会数出两个不同的数 */
  function uncombineSelected(group: { name: string }) {
    const ids = selectionOf(group.name)
    return uncombine(ids, group.name, ids.length)
  }

  function uncombineOne(group: { name: string }, row: { id: number }) {
    return uncombine([row.id], group.name, 1)
  }

  return { deleteDir, deleteBatch, deleteSubBatch, uncombine, uncombineSelected, uncombineOne }
}
