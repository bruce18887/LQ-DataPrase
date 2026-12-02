<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { FILES } from '../data'
import { toast, dialog } from '../useUi'

type DemoFile = {
  id: number
  name: string
  prod: string
  stage: string
  fmt: string
  program: string
  tags: string[]
  size: string
  rows: number
  cols: number
  uploaded: string
  tested: string
  status: 'ready' | 'error'
}
const files = ref<DemoFile[]>(Array.from({ length: 26 }, (_, i) => {
  const f = FILES[i % FILES.length]
  const copy = i < FILES.length ? '' : `_P${Math.floor(i / FILES.length) + 1}`
  return {
    id: 101 + i,
    name: f.name.replace('.csv', `${copy}.csv`),
    prod: f.prod,
    stage: f.stage,
    fmt: f.fmt,
    program: f.fmt,
    tags: [f.tag, ...(i % 3 === 0 ? ['复核'] : [])],
    size: f.size,
    rows: f.rows,
    cols: f.cols,
    uploaded: `2026-11-${String(12 + (i % 9)).padStart(2, '0')} 09:${String(40 + i).padStart(2, '0')}`,
    tested: `2026-11-${String(2 + (i % 9)).padStart(2, '0')}`,
    status: i === 24 ? 'error' : 'ready',
  }
}))
const q = ref('')
const filters = reactive({ filename: '', product: '', format: '', program: '', tag: '' })
const ordering = ref<{ prop: string; dir: 1 | -1 }>({ prop: 'uploaded', dir: -1 })
const page = ref(1)
const pageSize = 20
const sel = reactive<Record<number, boolean>>({})
const open = reactive<Record<number, boolean>>({})
const editing = ref<number | null>(null)
const newTag = ref('')
const showUpload = ref(false)
const usageOpen = ref(false)
const uploadProgress = ref(0)
const products = [...new Set(files.value.map(f => f.prod))]
const formats = [...new Set(files.value.map(f => f.fmt))]
const tags = [...new Set(files.value.flatMap(f => f.tags))]
const filtered = computed(() => {
  const keyword = q.value.trim().toLowerCase()
  return files.value.filter(f =>
    (!keyword || [f.name, f.program, f.tags.join(' ')].some(v => v.toLowerCase().includes(keyword))) &&
    (!filters.filename || f.name.toLowerCase().includes(filters.filename.toLowerCase())) &&
    (!filters.product || f.prod === filters.product) &&
    (!filters.format || f.fmt === filters.format) &&
    (!filters.program || f.program.toLowerCase().includes(filters.program.toLowerCase())) &&
    (!filters.tag || f.tags.includes(filters.tag)),
  ).sort((a, b) => {
    const av = a[ordering.value.prop as keyof DemoFile]
    const bv = b[ordering.value.prop as keyof DemoFile]
    return String(av).localeCompare(String(bv), 'zh-CN', { numeric: true }) * ordering.value.dir
  })
})
const pages = computed(() => Math.max(1, Math.ceil(filtered.value.length / pageSize)))
const visible = computed(() => filtered.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const selected = computed(() => Object.keys(sel).filter(k => sel[+k]).map(Number))
const activeFilters = computed(() => Object.values(filters).filter(Boolean).length)
function resetView() {
  page.value = 1
  Object.keys(sel).forEach(k => delete sel[+k])
}
function clearFilters() {
  q.value = ''
  Object.keys(filters).forEach(k => filters[k as keyof typeof filters] = '')
  resetView()
}
function sort(prop: string) {
  ordering.value = ordering.value.prop === prop
    ? { prop, dir: ordering.value.dir === 1 ? -1 : 1 }
    : { prop, dir: 1 }
  resetView()
}
function addTag(f: DemoFile) {
  const value = newTag.value.trim()
  if (!value) return
  if (value.length > 50) { toast('标签最长 50 个字符', 'warn'); return }
  if (!f.tags.some(t => t.toLowerCase() === value.toLowerCase())) f.tags.push(value)
  newTag.value = ''
  editing.value = null
  toast('标签已保存（演示）')
}
function removeTag(f: DemoFile, tag: string) {
  f.tags = f.tags.filter(t => t !== tag)
  toast(`已移除标签 ${tag}（演示）`)
}
function upload() {
  dialog('上传文件', '<p>拖拽 CSV / ZIP 到列表区，或点击选择。</p><p><b>CSV</b>：可多选，注册为单文件并自动解析。<br><b>ZIP</b>：解压其中 CSV，注册为批次数据。</p><p>仅支持 .csv / .zip；文件名会做安全校验。</p>', [
    { label: '关闭' },
    { label: '模拟上传 CSV', cls: 'pri', fn: () => {
      const id = Math.max(...files.value.map(f => f.id)) + 1
      files.value.unshift({ id, name: `DEMO_UPLOAD_${id}.csv`, prod: 'DEMO_P1', stage: 'FT', fmt: 'CTA8290D', program: 'CTA8290D', tags: ['新导入'], size: '198.2 KB', rows: 80, cols: 271, uploaded: '2026-11-28 10:30', tested: '2026-11-28', status: 'ready' })
      uploadProgress.value = 100
      clearFilters()
      toast('CSV 解析入库（演示）')
    } },
  ])
}
function combine() {
  const n = selected.value.length
  if (!n) return
  dialog('组合为批次', `<p>将选中的 <b>${n}</b> 个文件移动到批次目录。</p><p>可选「新建批次」或「追加到已有批次」。</p><p>新建需至少 2 个文件；追加已有批次可移入 1 个。</p>`, [
    { label: '取消' },
    { label: n < 2 ? '只能追加已有批次' : '组合为新批次', cls: n < 2 ? '' : 'pri', fn: () => {
      if (n < 2) { toast('新建批次至少需要 2 个文件', 'warn'); return }
      for (const f of files.value) if (sel[f.id]) { f.tags = [...new Set([...f.tags, 'BATCH-NEW'])] }
      resetView()
      toast(`已组合 ${n} 个文件为批次（演示）`)
    } },
  ])
}
function confirmDelete(ids: number[]) {
  if (!ids.length) return
  dialog(ids.length === 1 ? '确认删除' : '批量删除确认', `<p>确定删除 <b>${ids.length}</b> 个文件吗？</p><p>数据库记录、解析结果与磁盘源文件会一并移除。<strong>此操作不可恢复。</strong></p>`, [
    { label: '取消' },
    { label: '删除', cls: 'danger', fn: () => {
      files.value = files.value.filter(f => !ids.includes(f.id))
      resetView()
      page.value = Math.min(page.value, pages.value)
      toast(`已删除 ${ids.length} 个文件（演示）`, 'warn')
    } },
  ])
}
function repair() {
  dialog('数据修复中心', '<p>检查四类不一致：</p><p>① 孤立 DB 记录：删除记录<br>② 孤立磁盘文件：导入或删除<br>③ 产品名缺失：尝试补全<br>④ 重复文件：每组选择保留项，仅管理员可删除</p><p>修复后可「重新检查」。</p>', [
    { label: '关闭' },
    { label: '开始检查', cls: 'pri', fn: () => toast('检查完成：四类问题均为 0（演示）') },
  ])
}
</script>

<template>
  <MockFrame title="数据管理 · 文件列表">
    <div class="m-toolbar">
      <strong>文件列表</strong><span class="m-label">{{ filtered.length }} 个文件</span>
      <span class="usage-wrap">
        <button class="usage-chip" @click="usageOpen = !usageOpen">占用 2.6 MB</button>
        <div v-if="usageOpen" class="usage-pop">
          <b>数据目录占用</b>
          <p>单文件：1.8 MB · 22 个</p><p>批次：0.7 MB · 8 个</p>
          <p>根目录散文件：0.1 MB · 2 个</p><p>作业产物：12.0 KB</p>
          <p class="muted">统计时间：2026-11-28 10:30</p>
        </div>
      </span>
      <span class="grow"></span>
      <input v-model="q" class="m-input" style="width:210px" placeholder="搜索文件名/产品/格式/标签">
      <button class="m-btn" :disabled="!selected.length" @click="combine">组合为批次</button>
      <button class="m-btn pri" @click="showUpload = !showUpload">上传文件</button>
      <button class="m-btn danger" :disabled="!selected.length" @click="confirmDelete(selected)">批量删除{{ selected.length ? ` (${selected.length})` : '' }}</button>
      <button class="m-btn" @click="repair">数据修复</button>
    </div>
    <div v-if="showUpload" class="upload-zone">
      <b>拖拽文件到此处 或 点击上传</b>
      <p>支持 CSV 与 ZIP 压缩包，ZIP 自动解析为批次数据</p>
      <button class="m-btn pri" @click="upload">选择文件</button>
      <div v-if="uploadProgress" class="upload-progress"><i></i></div>
    </div>
    <div v-if="activeFilters" class="filter-note">已启用 {{ activeFilters }} 项表头筛选 <button class="m-btn" @click="clearFilters">清除全部</button></div>
    <div class="m-table-wrap">
      <table class="m-table file-table">
        <thead><tr>
          <th class="toggle-col"></th><th class="toggle-col"><input type="checkbox" :checked="visible.length > 0 && visible.every(f => sel[f.id])" @change="visible.forEach(f => sel[f.id] = ($event.target as HTMLInputElement).checked)"></th>
          <th><button class="sort-btn" @click="sort('id')">ID ↕</button></th>
          <th>文件名<input v-model="filters.filename" class="head-input" placeholder="筛选" @input="resetView"></th>
          <th>产品<select v-model="filters.product" class="head-input" @change="resetView"><option value="">全部</option><option v-for="p in products" :key="p">{{ p }}</option></select></th>
          <th>格式<select v-model="filters.format" class="head-input" @change="resetView"><option value="">全部</option><option v-for="f in formats" :key="f">{{ f }}</option></select></th>
          <th>阶段</th>
          <th>测试程序<input v-model="filters.program" class="head-input" placeholder="筛选" @input="resetView"></th>
          <th>标签<select v-model="filters.tag" class="head-input" @change="resetView"><option value="">全部</option><option v-for="t in tags" :key="t">{{ t }}</option></select></th>
          <th><button class="sort-btn" @click="sort('uploaded')">上传时间 ↕</button></th><th>测试日期</th>
          <th><button class="sort-btn" @click="sort('size')">大小 ↕</button></th><th class="fixed-head">操作</th>
        </tr></thead>
        <tbody>
          <template v-for="f in visible" :key="f.id">
            <tr>
              <td><button class="m-btn tiny" @click="open[f.id] = !open[f.id]">{{ open[f.id] ? '▾' : '▸' }}</button></td>
              <td><input type="checkbox" v-model="sel[f.id]"></td><td class="num">#{{ f.id }}</td>
              <td><span v-if="f.status === 'error'" class="error-mark" title="解析失败或未就绪">!</span>{{ f.name }}</td>
              <td>{{ f.prod }}</td><td>{{ f.fmt }}</td><td><span class="tag info">{{ f.stage }}</span></td><td>{{ f.program }}</td>
              <td><div class="tag-cell">
                <span v-for="t in f.tags" :key="t" class="tag">{{ t }}<button class="tag-x" @click="removeTag(f, t)">×</button></span>
                <template v-if="editing === f.id"><input v-model="newTag" class="head-input" placeholder="新标签+回车" maxlength="50" @keydown.enter="addTag(f)" @blur="addTag(f)"></template>
                <button v-else class="m-btn tiny" @click="editing = f.id; newTag = ''">+</button>
              </div></td>
              <td class="num">{{ f.uploaded }}</td><td>{{ f.tested }}</td><td class="num">{{ f.size }}</td>
              <td class="fixed-head"><button class="m-btn tiny" @click="toast(`在查看数据打开 ${f.name}（演示）`)">查看</button> <button class="m-btn tiny danger" @click="confirmDelete([f.id])">删除</button></td>
            </tr>
            <tr v-if="open[f.id]"><td></td><td colspan="11" class="row-detail">完整文件名 {{ f.name }} · {{ f.rows }} 行 × {{ f.cols }} 列 · 程序 {{ f.program }} · 所有标签 {{ f.tags.join('、') || '无' }}</td><td></td></tr>
          </template>
          <tr v-if="!visible.length"><td colspan="13" class="empty-cell">无匹配文件</td></tr>
        </tbody>
      </table>
    </div>
    <div class="m-foot pager"><span>共 {{ filtered.length }} 个 · 每页 20 条 · 已选 {{ selected.length }}</span><span><button class="m-btn tiny" :disabled="page === 1" @click="page--; Object.keys(sel).forEach(k => delete sel[+k])">上一页</button> {{ page }} / {{ pages }} <button class="m-btn tiny" :disabled="page === pages" @click="page++; Object.keys(sel).forEach(k => delete sel[+k])">下一页</button></span></div>
    <div class="m-foot"><span>13 列：展开 / 选择 / ID / 文件名 / 产品 / 格式 / 阶段 / 测试程序 / 标签 / 上传时间 / 测试日期 / 大小 / 操作。</span><span>删除不可撤销；所有写操作仅限当前用户。</span></div>
  </MockFrame>
</template>

<style scoped>
.usage-wrap { position: relative; }
.usage-chip { padding: 3px 9px; color: var(--vp-c-text-2); background: var(--vp-c-bg-soft); border: 1px solid var(--vp-c-border); border-radius: 999px; cursor: pointer; }
.usage-pop { position: absolute; z-index: 5; top: calc(100% + 6px); left: 0; width: 265px; padding: 12px; color: var(--vp-c-text-1); background: var(--vp-c-bg); border: 1px solid var(--vp-c-border); border-radius: 10px; box-shadow: 0 8px 24px rgb(0 0 0 / 16%); }
.usage-pop p { margin: 7px 0; color: var(--vp-c-text-2); font-size: 12px; }
.usage-pop .muted { color: var(--vp-c-text-3); }
.upload-zone { margin-bottom: 12px; padding: 20px; text-align: center; background: var(--vp-c-bg-soft); border: 1px dashed var(--vp-c-border); border-radius: 10px; }
.upload-zone p { color: var(--vp-c-text-2); font-size: 12px; }
.upload-progress { height: 6px; margin-top: 12px; overflow: hidden; background: var(--vp-c-border); border-radius: 9px; }
.upload-progress i { display: block; width: 100%; height: 100%; background: var(--vp-c-brand-1); }
.filter-note { margin-bottom: 8px; color: var(--vp-c-text-2); font-size: 12px; }
.file-table { min-width: 1250px; }
.file-table th { vertical-align: top; }
.toggle-col { width: 30px; }
.fixed-head { position: sticky; right: 0; z-index: 1; background: var(--vp-c-bg-soft); box-shadow: -2px 0 5px rgb(0 0 0 / 6%); }
.head-input { display: block; width: 100%; min-width: 62px; margin-top: 4px; padding: 2px 4px; color: var(--vp-c-text-1); background: var(--vp-c-bg); border: 1px solid var(--vp-c-border); border-radius: 4px; font-size: 10px; font-weight: 400; }
.sort-btn { padding: 0; color: inherit; background: none; border: 0; cursor: pointer; }
.tag-cell { display: flex; flex-wrap: wrap; gap: 4px; min-width: 145px; }
.tag-x { margin-left: 3px; padding: 0; color: inherit; background: none; border: 0; cursor: pointer; }
.row-detail { padding: 9px 14px !important; color: var(--vp-c-text-2) !important; background: var(--vp-c-bg-soft); font-size: 12px; }
.error-mark { display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px; margin-right: 4px; color: #fff; background: var(--intro-err); border-radius: 50%; font-size: 10px; font-weight: 700; }
.empty-cell { padding: 28px; color: var(--vp-c-text-2); text-align: center; }
.pager { align-items: center; }
</style>
