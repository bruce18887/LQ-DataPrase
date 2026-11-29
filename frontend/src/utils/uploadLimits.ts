/** 150MB 文件在 LAN + 同步解析下可超过 2 分钟；只放宽上传，其它请求仍 30s。 */
export const UPLOAD_TIMEOUT_MS = 30 * 60 * 1000
