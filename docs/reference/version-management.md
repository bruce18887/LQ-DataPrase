# 版本管理规范

## 单一事实源

**应用版本号唯一定义在 `frontend/package.json` 的 `version` 字段**（semver 格式 `x.y.z`）。
本文件不复述具体版本号——它每次发版都会过期（曾长期停在 `0.2.0` 而实际已是 `0.7.0`）。

所有消费端均从该文件读取，无需也不应修改其他位置：

| 消费端 | 读取方式 | 作用 |
|--------|---------|------|
| UI 版本徽章 / 关于对话框 | `vite.config.ts` 构建时注入 `__APP_VERSION__`（读 `frontend/package.json`） | 界面显示 `v0.x.y` |
| 安装包 / 便携版命名 | electron-builder `artifactName: ${version}`（`directories.app: frontend`，天然读该文件） | 产物 `out/LQ-DataPrase-0.x.y-Setup.exe` |
| Electron `app.getVersion()` | 打包时写入 | 与注入值同源 |

**根目录 `package.json` 的 `version` 字段（固定 `0.0.0`）仅作 npm 元数据，不参与应用版本**，发版时不要修改（文件中已有 `_versionNote` 说明）。

## 发版流程

1. 确认功能完成、测试通过。
2. 修改 `frontend/package.json` 的 `version` 字段（参考 semver：功能新增 `+0.1.0`，缺陷修复 `+0.0.1`）。
3. 同步 `frontend/package-lock.json` 顶部两处 `version` 字段（`npm install` 也会自动同步，手动修改后请确认一致）。
4. 运行完整构建：`npm run dist:win`（或 `build.bat`）。
5. 发布产物 `out/LQ-DataPrase-<version>-Setup.exe` / `out/LQ-DataPrase-<version>-win.zip`，与 UI 显示版本一致。

## 历史背景

- v0.1.0 → v0.2.0 升级时曾只修改 `frontend/package.json` 一处，导致 UI 显示 0.1.0 而安装包命名为 0.2.0 的错位。本规范于 0.2.0 建立，统一版本来源，避免再次发生。
- 后端（Django / PyInstaller）对用户不可见，不维护独立版本号，跟随前端版本。

## RC / GA 流程（1.0 起）

1. **范围冻结**：`docs/reference/release-1.0-scope.md` 的 P0/P1 全部完成，开发中入口清零。
2. **RC 版本**：`frontend/package.json` 用 `1.0.0-rc.N`；同步 `package-lock.json` 与 `pyproject.toml`。
3. **固定 SHA**：干净工作树上跑完技术门（后端全套 / vitest / build / lint:e2e / intro-check / 四槽池），把 SHA 写回范围台账。
4. **打 tag**：`git tag -a v1.0.0-rc.N -m "LQ-DataPrase 1.0.0-rc.N"`；tag 只建本地，push 由负责人决定。
5. **证据**：日志、`merged.json`、skip 清单、安装包哈希、Linux/Windows 验收记录归档到 `tasks/release-1.0/<rc>/`。
6. **GA**：零 P0、零未签认 P1、回滚演练通过、观察期与回退触发条件明确后，版本改为 `1.0.0` 重新走 1–5。

## 产物哈希与分发

```bash
npm run dist:win
node scripts/hash-release-artifacts.mjs
# 产出 out/SHA256SUMS.txt，随安装包一起分发
```

公网分发前需评估代码签名；1.0 面向内网 / 共享盘分发，接受 SmartScreen 提示，发布说明必须写明：
- 手动升级频率：每个 RC/GA 由管理员统一下发；
- 公告责任人：应用负责人；
- 回退方式：保留上一版安装包与 `backup_db` / `backup_media` 产物，按 `docs/reference/server-deployment.md` 回滚。
