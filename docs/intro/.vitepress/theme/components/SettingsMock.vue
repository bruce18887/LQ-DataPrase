<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { dialog, toast } from '../useUi'

const groups = [['display', '显示设置'], ['table', '表格设置'], ['cpk', 'CPK 阈值'], ['template', '导出模板'], ['sftp', 'SFTP 设置'], ['conn', '连接'], ['paths', '存储路径']]
const cur = ref('display')
const templateMeta = [
  { key: 'to_excel', label: 'Excel 数据导出', def: '{filename}_analysis', ext: 'xlsx', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'to_csv', label: 'CSV 数据导出', def: '{filename}_data', ext: 'csv', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'sigma_limit', label: 'Sigma Limit', def: '{filename}_{sigma}sigma_Limit', ext: 'xlsx', vars: ['filename', 'sigma', 'date', 'time', 'datetime', 'user'] },
  { key: 'html_report', label: 'HTML 报告', def: '{filename}_report', ext: 'html', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'batch_charts', label: '批量图表', def: '{filename}_batch_charts', ext: 'xlsx', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'batch_report', label: '批次报表', def: 'Batch_Report_{datetime}', ext: 'xlsx', vars: ['batch_name', 'file_count', 'date', 'time', 'datetime', 'user'] },
  { key: 'buyoff', label: 'Buyoff 表单', def: 'Buyoff_Form_{datetime}', ext: 'xlsx', vars: ['file_count', 'date', 'time', 'datetime', 'user'] },
  { key: 'gage', label: 'Gage 汇总', def: 'Gage_Summary_{datetime}', ext: 'xlsx', vars: ['file_count', 'date', 'time', 'datetime', 'user'] },
  { key: 'file_correlation', label: '文件相关性对比', def: '{file1}_vs_{file2}_correlation', ext: 'xlsx', vars: ['file1', 'file2', 'date', 'time', 'datetime', 'user'] },
  { key: 'weight_plot', label: '权重画图导出', def: 'Weight_Plot_{filename}_{date}', ext: 'xlsx', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'weight_trimtable', label: 'Trim Table 导出', def: 'Weight_TrimTable_{filename}_{date}', ext: 'txt', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'weight_report', label: '权重图示报告', def: 'Weight_Report_{filename}_{date}', ext: 'html', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'weight_compare_csv', label: '权重对比 CSV', def: 'Weight_Compare_{filename}_{date}', ext: 'csv', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
  { key: 'weight_datalog_csv', label: 'datalog 权重 CSV', def: 'Weight_Datalog_{filename}_{date}', ext: 'csv', vars: ['filename', 'date', 'time', 'datetime', 'user'] },
]
const variableLabels: Record<string, string> = { filename: '源文件名', date: '日期', time: '时间', datetime: '时间戳', user: '用户名', sigma: 'Sigma 级别', batch_name: '批次名', file_count: '文件数量', file1: '文件1名', file2: '文件2名' }
const samples: Record<string, string> = { filename: 'DEMO_FT_LOTA', date: '20261123', time: '101530', datetime: '20261123_101530', user: 'demo_user', sigma: '3', batch_name: 'DEMO_BATCH_A', file_count: '5', file1: 'DEMO_FT_LOTA', file2: 'DEMO_FT_LOTB' }
const defaultHidden = ['Part_No', 'Dut_Pass', 'X_COORD', 'Y_COORD', 'QR_Code', 'Start_T', 'Alarm', 'Data_Cnt']
interface Platform { name: string; groups: [string, string[]][] }
const platforms: Platform[] = [
  { name: 'CTA8290D', groups: [['序列号', ['Serial_No']], ['料号', ['Part_No']], ['槽位', ['Dut_No', 'Site_No']], ['过点', ['Dut_Pass']], ['Bin', ['SW_Bin']], ['坐标', ['X_COORD', 'Y_COORD']], ['QR 码', ['QR_Code']], ['开始时间', ['Start_T']], ['测试时间', ['Test_Time']], ['告警', ['Alarm']], ['数据计数', ['Data_Cnt']]] },
  { name: 'CTA8280F', groups: [['编号', ['Index_No']], ['序列号', ['Serial_No']], ['槽位', ['Dut_No', 'Site_No']], ['过点', ['Dut_Pass']], ['Bin', ['SW_Bin']], ['坐标', ['X_COORD', 'Y_COORD']], ['QR 码', ['QR_Code']], ['开始时间', ['Start_Time']], ['测试时间', ['Test_Time']], ['Handler 时间', ['Handler_Time']], ['告警', ['Alarm']], ['数据计数', ['Data_Num']]] },
  { name: 'ETS88', groups: [['槽位', ['Site #']], ['序列号', ['Serial #']], ['Bin', ['Bin']], ['坐标', ['XCoord', 'YCoord']]] },
  { name: 'STS8200', groups: [['槽位', ['SITE_NUM']], ['料号', ['PART_ID']], ['过点', ['PASSFG']], ['Bin', ['SOFT_BIN']], ['测试时间', ['T_TIME']], ['坐标', ['X_COORD', 'Y_COORD']], ['数据计数', ['TEST_NUM']]] },
]
function defaults() {
  return { renderer: 'svg', dpi: 100, layout: true, wrap: true, pagesize: 100, a: 1.67, b: 1.33, c: 1, timeout: 600, sftpTimeout: 600, hidden: [...defaultHidden], templates: Object.fromEntries(templateMeta.map(t => [t.key, t.def])) as Record<string, string> }
}
const cfg = reactive(defaults())
const loaded = ref(JSON.stringify(cfg))
const dirty = computed(() => JSON.stringify(cfg) !== loaded.value)
const loadError = ref(false)
const connection = ref({ mode: 'local', url: '' })
const pathSaved = ref({ data: 'C:/DEMO/Data', temp: 'C:/DEMO/Temp' })
const pathDraft = ref({ ...pathSaved.value })
const pathView = ref('local-admin')
const pathError = ref('')
const restartPending = ref(false)
const canEditPaths = computed(() => pathView.value === 'local-admin')
const pathsDirty = computed(() => JSON.stringify(pathDraft.value) !== JSON.stringify(pathSaved.value))
const grades = computed(() => [
  { flex: Math.max(.4, cfg.c), bg: 'var(--intro-err)', t: `D <${cfg.c.toFixed(2)}` },
  { flex: Math.max(.4, cfg.b - cfg.c), bg: 'var(--intro-warn)', t: `C ≥${cfg.c.toFixed(2)}` },
  { flex: Math.max(.4, cfg.a - cfg.b), bg: 'var(--intro-info)', t: `B ≥${cfg.b.toFixed(2)}` },
  { flex: Math.max(.4, Math.max(2.2, cfg.a + .4) - cfg.a), bg: 'var(--intro-ok)', t: `A ≥${cfg.a.toFixed(2)}` },
])
function touch() { loadError.value = false }
function save() {
  if (!dirty.value) return
  cfg.dpi = Math.min(600, Math.max(72, Number(cfg.dpi) || 100))
  cfg.a = Math.min(3, Math.max(1, Number(cfg.a) || 1.67))
  cfg.b = Math.min(Number((cfg.a - .01).toFixed(2)), Math.max(.5, Number(cfg.b) || 1.33))
  cfg.c = Math.min(Number((cfg.b - .01).toFixed(2)), Math.max(0, Number(cfg.c) || 0))
  cfg.timeout = Math.min(3600, Math.max(30, Number(cfg.timeout) || 600))
  cfg.sftpTimeout = Math.min(3600, Math.max(30, Number(cfg.sftpTimeout) || 600))
  loaded.value = JSON.stringify(cfg)
  toast(cfg.layout ? '设置已保存（演示）· 公共设置立即生效' : '设置已保存（演示）· 布局记忆已关闭并清空')
}
function restoreDefaults() {
  dialog('恢复默认', '<p>确定恢复所有公共设置为默认值吗？连接与存储路径不会重置；恢复后仍需点击保存。</p>', [
    { label: '取消' },
    { label: '恢复', cls: 'pri', fn: () => { Object.assign(cfg, defaults()); touch(); toast('已恢复默认设置（演示）· 请点击保存以持久化') } },
  ])
}
function simulateLoadFailure() { Object.assign(cfg, defaults()); loaded.value = JSON.stringify(cfg); loadError.value = true; toast('设置读取失败（演示）· 已按默认值兜底','warn') }
function groupState(cols: string[]) { const n = cols.filter(c => cfg.hidden.includes(c)).length; return n === 0 ? 'none' : n === cols.length ? 'all' : 'some' }
function toggleGroup(cols: string[], event: Event) { const checked = (event.target as HTMLInputElement).checked; cfg.hidden = checked ? [...new Set([...cfg.hidden, ...cols])] : cfg.hidden.filter(c => !cols.includes(c)); touch() }
function toggleHidden(col: string, event: Event) { const checked = (event.target as HTMLInputElement).checked; cfg.hidden = checked ? [...new Set([...cfg.hidden, col])] : cfg.hidden.filter(c => c !== col); touch() }
function correctA() { if (cfg.b >= cfg.a) { cfg.b = Number((cfg.a - .34).toFixed(2)); toast('CPK B 已自动调整为低于 CPK A','warn') }; if (cfg.c >= cfg.b) { cfg.c = Number((cfg.b - .33).toFixed(2)); toast('CPK C 已自动调整为低于 CPK B','warn') } }
function correctB() { if (cfg.b >= cfg.a) { cfg.b = Number((cfg.a - .01).toFixed(2)); toast('CPK B 不能高于 CPK A，已自动调整', 'warn') }; if (cfg.c >= cfg.b) { cfg.c = Number((cfg.b - .01).toFixed(2)); toast('CPK C 已自动调整为低于 CPK B', 'warn') }; cfg.c = Math.max(0, cfg.c); touch() }
function insertVar(key: string, variable: string) { if (variable) { cfg.templates[key] += `{${variable}}`; touch() } }
function onInsertVar(key: string, event: Event) {
  const select = event.target as HTMLSelectElement
  insertVar(key, select.value)
  select.value = ''
}
function sanitize(name: string) { return name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '') }
function preview(t: typeof templateMeta[number]) {
  const render = (value: string) => value.replace(/\{(\w+)\}/g, (whole, name: string) => samples[name] ?? whole)
  const base = sanitize(render(cfg.templates[t.key] || t.def)) || sanitize(render(t.def))
  return base.toLowerCase().endsWith(`.${t.ext}`) ? base : `${base}.${t.ext}`
}
function savePaths() {
  pathError.value = ''
  if (!canEditPaths.value) return
  const data = pathDraft.value.data.trim()
  const temp = pathDraft.value.temp.trim()
  const absolute = (value: string) => /^[A-Za-z]:[\\/]/.test(value) || /^[\\/]{2}/.test(value) || value.startsWith('/')
  if ((data && !absolute(data)) || (temp && !absolute(temp))) return pathError.value = '必须使用绝对路径；留空则恢复默认'
  pathSaved.value = { data, temp }
  restartPending.value = true
  toast('路径已保存（演示）· 重启后生效')
  dialog('重启应用', '<p>路径修改需重启应用后生效，是否立即重启？迁移完成前不要断电。</p>', [
    { label: '稍后再说' },
    { label: '立即重启', cls: 'pri', fn: () => toast('已触发重启（演示）· 数据库与上传数据将迁移') },
  ])
}
</script>

<template>
  <MockFrame title="系统设置">
    <div v-if="loadError" class="intro-note warn">设置读取失败（演示）：真实应用按默认值兜底且本次页面生命周期不自动重试。<button class="m-btn" @click="loadError = false; toast('已重新读取（演示）')">重新读取</button></div>
    <div class="rail">
      <div class="rail-nav"><button v-for="g in groups" :key="g[0]" :class="{ on: cur === g[0] }" @click="cur = g[0]">{{ g[1] }}</button></div>
      <div class="rail-pane">
        <div v-if="cur === 'display'">
          <div class="setrow"><span class="sl"><b>ECharts 渲染器</b><span>SVG 无损缩放；Canvas 更适合大数据量</span></span><select v-model="cfg.renderer" class="m-select" @change="touch"><option value="svg">SVG（推荐）</option><option value="canvas">Canvas</option></select><span class="eff now">保存即生效</span></div>
          <div class="setrow"><span class="sl"><b>图表 DPI</b><span>默认 100 · 范围 72–600；只影响导出图像</span></span><input v-model.number="cfg.dpi" type="number" min="72" max="600" class="m-input" style="width:90px" @input="touch"><span class="eff now">保存即生效</span></div>
          <div class="setrow"><span class="sl"><b>3D Site 柱阵</b><span>固定渲染管线，不跟随普通图表选择</span></span><span class="tag info">Canvas · WebGL</span><span class="eff now">无需设置</span></div>
          <div class="setrow"><span class="sl"><b>图表布局记忆</b><span>按账号记住布局、勾选与 3D 视角</span></span><label class="m-label"><input v-model="cfg.layout" type="checkbox" @change="touch"> 开启</label><button class="m-btn" @click="toast('已清除账号与本机布局记忆（演示）· 下次进入分析页生效')">恢复默认布局</button><span class="eff now">立即清除</span></div>
        </div>
        <div v-else-if="cur === 'table'">
          <div class="setrow"><span class="sl"><b>文件名自动换行</b><span>默认开启，最多 3 行；关闭时悬停看全名</span></span><label class="m-label"><input v-model="cfg.wrap" type="checkbox" @change="touch"> 开启</label><span class="eff now">保存即生效</span></div>
          <div class="setrow"><span class="sl"><b>默认每页行数</b><span>仅影响查看数据取数块，滚动到底自动续取</span></span><select v-model.number="cfg.pagesize" class="m-select" @change="touch"><option :value="50">50</option><option :value="100">100</option><option :value="200">200</option><option :value="500">500</option></select><span class="eff now">保存即生效</span></div>
          <div class="hidden-head"><b>默认隐藏列</b><span class="m-label">已选 {{ cfg.hidden.length }} 列 · 属性组支持全选 / 半选 / 未选</span></div>
          <div v-for="p in platforms" :key="p.name" class="platform"><b>{{ p.name }}</b><div v-for="g in p.groups" :key="g[0]" class="property-row"><label><input type="checkbox" :checked="groupState(g[1]) === 'all'" :indeterminate="groupState(g[1]) === 'some'" @change="toggleGroup(g[1], $event)"> {{ g[0] }}</label><span class="m-label">{{ g[1].join(' / ') }}</span><span class="chips"><button v-for="col in g[1]" :key="col" class="chipx" :class="{ on: cfg.hidden.includes(col) }" @click="toggleHidden(col, $event)">{{ col }}</button></span></div></div>
          <div class="m-foot">仅对文件中存在的列生效；查看数据可从列菜单重新显示，Excel 导出保留数据但设置隐藏属性。</div>
        </div>
        <div v-else-if="cur === 'cpk'">
          <div class="setrow"><span class="sl"><b>CPK A 级阈值</b><span>范围 1–3，默认 1.67</span></span><input v-model.number="cfg.a" type="number" min="1" max="3" step="0.01" class="m-input" style="width:90px" @input="correctA; touch()"><span class="eff now">保存即生效</span></div>
          <div class="setrow"><span class="sl"><b>CPK B 级阈值</b><span>范围 0.5 至 A−0.01，默认 1.33</span></span><input v-model.number="cfg.b" type="number" min="0.5" :max="Number((cfg.a - .01).toFixed(2))" step="0.01" class="m-input" style="width:90px" @input="correctB"><span class="eff now">保存即生效</span></div>
          <div class="setrow"><span class="sl"><b>CPK C 级阈值</b><span>范围 0 至 B−0.01，默认 1.00</span></span><input v-model.number="cfg.c" type="number" min="0" :max="Number((cfg.b - .01).toFixed(2))" step="0.01" class="m-input" style="width:90px" @input="touch()"><span class="eff now">保存即生效</span></div>
          <div class="gradestrip"><div v-for="g in grades" :key="g.t" :style="{ flex: g.flex, background: g.bg }">{{ g.t }}</div></div><div class="m-foot">A ≥ 阈值；B ≥ B 且 &lt; A；C ≥ C 且 &lt; B；其余 D。调高 A 会递推检查 B、C。</div>
        </div>
        <div v-else-if="cur === 'template'">
          <div class="setrow"><span class="sl"><b>导出超时（秒）</b><span>默认 600 · 范围 30–3600 · 步长 10；仅同步导出</span></span><input v-model.number="cfg.timeout" type="number" min="30" max="3600" step="10" class="m-input" style="width:100px" @input="touch"><span class="eff now">保存即生效</span></div>
          <div class="m-foot">CSV、Sigma Limit、批次报告 HTML 受此超时限制；Excel、批量图表、HTML 报表后台作业不受限制。</div>
          <div v-for="t in templateMeta" :key="t.key" class="template-row"><b>{{ t.label }} <span class="tag mut">.{{ t.ext }}</span></b><div class="template-controls"><input v-model="cfg.templates[t.key]" class="m-input" maxlength="200" :placeholder="t.def" @input="touch"><select class="m-select" :value="''" @change="onInsertVar(t.key, $event)"><option value="">插入变量</option><option v-for="v in t.vars" :key="v" :value="v">{{ '{' + v + '}' }} {{ variableLabels[v] }}</option></select><button class="m-btn" @click="cfg.templates[t.key] = t.def; touch()">恢复默认</button></div><div class="preview">预览：{{ preview(t) }}</div></div>
          <div class="m-foot">已知变量替换为 DEMO 样例，未知占位符保留；非法字符清洗为空时回退默认，扩展名自动补齐。模板最多 200 字符。</div>
        </div>
        <div v-else-if="cur === 'sftp'">
          <div class="setrow"><span class="sl"><b>SFTP 下载超时（秒）</b><span>默认 600 · 范围 30–3600 · 步长 30</span></span><input v-model.number="cfg.sftpTimeout" type="number" min="30" max="3600" step="30" class="m-input" style="width:100px" @input="touch"><span class="eff now">保存即生效</span></div><div class="m-foot">作用于单文件/批量下载；搜索并发（1–8，默认 4）仍在搜索页控制。</div>
        </div>
        <div v-else-if="cur === 'conn'">
          <div class="demo-control"><span class="m-label">只读现状演示</span><button class="m-btn" @click="connection = { mode: 'local', url: '' }">本机</button><button class="m-btn" @click="connection = { mode: 'remote', url: 'https://demo.example.invalid:8443' }">远端</button></div>
          <div class="setrow"><span class="sl"><b>当前后端</b><span>本页只读，不重复地址表单</span></span><span class="tag" :class="connection.mode === 'remote' ? 'warn' : 'ok'">{{ connection.mode === 'remote' ? '远端服务器' : '本机内嵌' }}</span><span class="eff restart">切换需重启</span></div>
          <div v-if="connection.mode === 'remote'" class="setrow"><span class="sl"><b>服务器地址</b></span><code>{{ connection.url }}</code></div>
          <div v-else class="m-foot">随应用在本机启动，端口自动分配。</div>
          <div class="m-toolbar"><a class="m-btn pri" href="./02-quickstart#step-connect">更改连接方式</a><span class="m-label">跳转到连接页选择、校验并保存</span></div>
          <div class="m-foot">浏览器形态不能切换桌面连接方式：访问哪个地址就使用哪个后端；需要本机内嵌模式时运行桌面客户端。</div>
        </div>
        <div v-else>
          <div class="demo-control"><span class="m-label">权限视角演示</span><select v-model="pathView" class="m-select"><option value="local-admin">本机 · 管理员</option><option value="local-user">本机 · 普通用户</option><option value="remote-admin">远端 · 管理员</option><option value="server-user">服务器 profile · 普通用户</option></select></div>
          <div v-if="pathView === 'server-user'" class="intro-note info">存储路径仅管理员可见：这里显示服务器上的目录，普通账号读不到；请联系管理员。</div>
          <template v-else>
            <div v-if="pathView === 'remote-admin'" class="intro-note warn">当前连接服务器：路径属于服务器磁盘，只能查看，不能在本机修改。</div>
            <div v-if="restartPending" class="intro-note warn">路径已修改，重启应用后生效。<button class="m-btn" @click="restartPending = false">关闭提示</button></div>
            <div class="setrow"><span class="sl"><b>数据目录</b><span>数据库与上传数据；空值恢复默认</span></span><input v-model="pathDraft.data" class="m-input" :disabled="!canEditPaths" style="flex:1" @input="pathError = ''"><button v-if="canEditPaths" class="m-btn" @click="pathDraft.data = 'C:/DEMO/Data'; pathError = ''">选择目录</button></div>
            <div class="setrow"><span class="sl"><b>临时文件目录</b><span>导出与图表缓存；空值恢复默认</span></span><input v-model="pathDraft.temp" class="m-input" :disabled="!canEditPaths" style="flex:1" @input="pathError = ''"><button v-if="canEditPaths" class="m-btn" @click="pathDraft.temp = 'C:/DEMO/Temp'; pathError = ''">选择目录</button></div>
            <div class="setrow"><span class="sl"><b>数据库文件</b><span>只读</span></span><code>C:/DEMO/Data/db.sqlite3</code></div>
            <div class="setrow"><span class="sl"><b>上传数据目录</b><span>只读</span></span><code>C:/DEMO/Data/media</code></div>
            <div class="setrow"><span class="sl"><b>配置文件</b><span>只读</span></span><code>C:/DEMO/system_config.json</code></div>
            <p v-if="pathError" class="form-error">{{ pathError }}</p>
            <div v-if="canEditPaths" class="m-toolbar"><button class="m-btn pri" :disabled="!pathsDirty" @click="savePaths">保存路径</button><span class="m-label">独立保存 · 重启时迁移数据库与上传数据</span></div>
            <div v-else class="m-foot">仅管理员可修改；远端路径只能由服务器机器上的管理员修改。</div>
          </template>
        </div>
      </div>
    </div>
    <div class="m-toolbar settings-actions"><button class="m-btn pri" :disabled="!dirty" @click="save">保存设置</button><button class="m-btn" @click="restoreDefaults">恢复默认</button><button class="m-btn" @click="simulateLoadFailure">模拟读取失败</button><span class="m-label">{{ dirty ? '有未保存改动' : '没有需要保存的改动' }}</span></div>
  </MockFrame>
</template>

<style scoped>
.rail { display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 16px; }
.rail-nav { display: flex; flex-direction: column; gap: 4px; }
.rail-nav button { padding: 8px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--vp-c-text-2); text-align: left; cursor: pointer; }
.rail-nav button.on { background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-weight: 700; }
.rail-pane { min-width: 0; }
.hidden-head, .demo-control { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; margin: 12px 0 8px; }
.platform { margin: 8px 0; padding: 8px 10px; border: 1px solid var(--vp-c-border); border-radius: 8px; background: var(--vp-c-bg-soft); }
.property-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; padding: 5px 0; border-bottom: 1px solid var(--vp-c-border); }
.property-row:last-child { border-bottom: 0; }
.property-row label { min-width: 76px; }
.gradestrip { display: flex; gap: 3px; margin: 16px 0 10px; }
.gradestrip div { min-width: 70px; padding: 9px 6px; border-radius: 5px; color: var(--vp-c-bg); text-align: center; font-size: 11px; font-weight: 700; }
.template-row { margin: 14px 0; padding-bottom: 10px; border-bottom: 1px solid var(--vp-c-border); }
.template-controls { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 6px; }
.template-controls .m-input { flex: 1; min-width: 210px; }
.preview { margin-top: 5px; color: var(--vp-c-text-2); font-size: 11px; overflow-wrap: anywhere; }
.settings-actions { position: sticky; bottom: 0; padding: 9px; border: 1px solid var(--vp-c-border); border-radius: 8px; background: var(--vp-c-bg); }
.form-error { color: var(--intro-err); font-size: 12px; }
code { overflow-wrap: anywhere; font-size: 11px; }
@media (max-width: 720px) { .rail { grid-template-columns: 1fr; } .rail-nav { flex-direction: row; flex-wrap: wrap; } }
</style>
