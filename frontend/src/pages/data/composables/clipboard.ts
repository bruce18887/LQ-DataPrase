/**
 * 兼容旧导入面：查看数据表头菜单等仍从这里取 `copyText`，
 * 实现已统一到 `utils/clipboard.ts`（Electron 原生桥 + 浏览器回退）。
 */
export { copyText } from '../../../utils/clipboard'
