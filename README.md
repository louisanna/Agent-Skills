# dsh-agent-kit

自用的 DeepSeek Harness（DSH）插件包集合。当前包含两个包：

| 包 | 作用 |
|---|---|
| [`packages/path-keeper-preset`](packages/path-keeper-preset) | 会话级 Agent Preset「目录纪律管家」：强制工具安装目录、会话临时目录、技能安装走工具管家、备份走统一备份目录 |
| [`packages/dsh-toolchest`](packages/dsh-toolchest) | 工具管家插件：库目录管理（工具链 / Skill / MCP）、懒加载、上游更新、备份 |

`skills/` 目录预留给以后要上传的技能（每个技能一个子目录，内含 `SKILL.md`）。
`docs/` 目录放零散文档与扫描报告。

## 安装

两个包都是 DSH bundle，按本地路径安装即可（需要 DSH 0.2.3+，profile 为 `web`）：

```powershell
# 工具管家
dsh plugin --profile web add "E:\path\to\dsh-agent-kit\packages\dsh-toolchest"
# 目录纪律管家预设
dsh plugin --profile web add "E:\path\to\dsh-agent-kit\packages\path-keeper-preset"
```

不想用 CLI 的话，在 DSH「插件」页面用「添加插件 → 安装第三方插件」填写**目录绝对路径**也可以。

工具管家的库目录、扫描根、备份目录都由 profile 的 `cordis.patch.yml` 覆盖配置：

```yaml
- id: toolchest
  name: '@local/dsh-toolchest'
  config:
    dataDir: E:\Documents\Deepseek_Harness\Tools
    scanRoots:
      - E:\Documents\Deepseek\BuildAPP\build
    backupDir: E:\Documents\Deepseek_Harness\Backups
```

## 已知环境要求

- DSH `0.2.3-alpha.2` 及以上（0.2.2 也可运行，但部分工具行字段不同）；
- 以 `link:` 方式安装本地插件时，插件目录下需要建 `node_modules/@deepseek-ai` 指向 DSH 安装目录的 `node_modules/@deepseek-ai`（Windows 用 `mklink /J`），否则插件 import 不到 `@deepseek-ai/*`；
- 每次 DSH 升级后，这个 junction 需要重指到新的 `runtime-cache` 目录。

## 许可

MIT，见 [LICENSE](LICENSE)。
