# dsh-agent-kit

自用的 DeepSeek Harness（DSH）插件包。**一个 bundle 同时携带两部分**：

| 部分 | 作用 |
|---|---|
| **工具管家**（host 行 + client 半区） | 工具库管理：工具链 / Skill / MCP 的扫描、导入、懒加载、上游更新、统一备份 |
| **「目录纪律管家」Agent Preset** | 会话级预设（`id: path-keeper`）：强制工具安装目录、会话文件夹、技能装进工具管家、备份进统一目录 |

仓库根目录就是插件包本身（可直接从 GitHub 安装）：

```
package.json              # name: dsh-agent-kit，dsh.bundle.patch + dsh.client
cordis.patch.yml          # insert 两行：toolchest + preset-path-keeper
index.js  client.js       # 工具管家 host / client
lib/                      # 工具链扫描、MCP 运行时
test/
skills/                   # 预留给技能（每个技能一个子目录，内含 SKILL.md）
docs/                     # 零散文档与一次性扫描报告
```

## 功能

**工具管家**

- 三页签：工具链 / Skills / MCP，卡表展示，行内「载入」+ `⋯` 菜单；
- Skill 导入：本地目录、`SKILL.md`、`.zip`、https 地址、`github:owner/repo`；
- 上游更新：记录 `sourceUrl` 后可「更新 / 全部更新」，失败逐条报错；
- 统一备份：`<备份目录>/<时间戳>-<标签>/` + `manifest.json`，默认只备份元数据与 skills（工具链体积大，用 `paths` / `full` 显式指定）；
- 设置抽屉：库目录迁移（可选删旧）、扫描根、备份目录可改、备份列表；
- 长操作显示进度条（批量导入 / 全部更新 / 迁移 / 备份）；
- **库内 skill 自动挂进原生 skill 注册表**：通过 `ctx.skills.registerProvider` 注册 provider（名 `toolchest`），模型可直接用原生 `skill` 工具按名字加载，无需先 `toolchest load`；导入/更新/删除后自动 invalidate 目录。`disabled: true` 的条目会被跳过，不进上下文。
- **会话附件归档**：监听 `session/event` 的 `user/message`，把消息里的图片/文件从 `$DSH_HOME/attachments/v1/objects/<前2位>/<sha256>` 复制到 `<cwd>/<session-id>/attachments/<原名>`，会话文件夹自包含；同名已存在则跳过，失败只记日志。

**目录纪律管家（path-keeper preset）**

- 工具安装/更新落在工具管家库目录；会话产物、日志与临时文件写 `<cwd>/<session-id>/`（`logs/` 放日志、`tmp/` 放临时脚本与中间物、`attachments/` 放用户附件）；
- 技能统一用工具管家导入/收编，不手写 `$DSH_HOME/skills`、`~/.agents/skills`；
- 备份统一走工具管家统一备份目录；
- 文件链接一律写 `E:/…` 或 `file:///E:/…`，不要以 `/` 开头（否则打开会报"文件不存在"）；
- 挂载：文件读写、`glob`/`grep`、`web_search`/`web_fetch`、持久 Shell、后台作业、上下文压缩、工具管家入口。

## 安装

**从 GitHub 安装**（仓库根即包）：

```powershell
dsh plugin --profile web add github:louisanna/Agent-Skills
```

或在 DSH「插件」页面 → 添加插件 → 填仓库地址 `https://github.com/louisanna/Agent-Skills`。

**本机目录安装**（开发时）：

```powershell
dsh plugin --profile web add "E:\path\to\Agent-Skills"
```

安装后到「插件」页面启用 `dsh-agent-kit`；新会话即可选到预设「目录纪律管家」。

> 只装插件不装预设：把 `cordis.patch.yml` 里 `preset-path-keeper` 那一行注释掉即可。反过来只想要预设：保留那一行、去掉 `toolchest` 行。

profile 里可覆盖配置（都是可选；不配就用默认）：

```yaml
- id: toolchest
  name: dsh-agent-kit
  config:
    dataDir: E:\Documents\Deepseek_Harness\Tools   # 不配 = %USERPROFILE%\Documents\dsh-workspace\tools
    backupDir: E:\Documents\Deepseek_Harness\Backups  # 不配 = 库目录旁边的 Backups
    scanRoots:
      - E:\Documents\Deepseek\BuildAPP\build
- id: agent-preset-registry
  config:
    selectedDefault: path-keeper
```

## 环境要求

- DSH `0.2.3-alpha.2` 及以上（0.2.2 也能跑，但个别工具行字段不同）；
- Node 22+（DSH 自带）；
- **不依赖 `@deepseek-ai/*` 运行时包**：工具定义在插件内自带最小 `defineTool`，从 GitHub/npm 安装后不需要 `node_modules/@deepseek-ai` junction（仅本机 `link:` 开发安装才会需要；已经不需要了）；
- 本地插件的 client 半区：`client.js` 里 `__ModuleLoader__.load({ id })` 的 id 必须与包名一致（`dsh-agent-kit`），否则插件页会报 `loaded without registering`。

## 许可

MIT，见 [LICENSE](LICENSE)。
