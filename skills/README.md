# skills

预留给要上传的技能库。每个技能一个子目录，结构：

```
skills/
  <skill-name>/
    SKILL.md          # 必需：frontmatter 里写 name + description
    references/       # 可选
    scripts/          # 可选
```

上传前的自检：

- `SKILL.md` 的 frontmatter 只有 `name`、`description`（可选 `trigger`）等标准字段；
- 目录名与 `name` 一致，只含小写字母、数字、连字符；
- 不要提交 `node_modules`、`.git`、构建产物或密钥；
- 若技能来自某个上游仓库，在 SKILL.md 里写清来源，方便以后用工具管家的「设置上游」一键更新。
