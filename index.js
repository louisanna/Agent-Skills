/**
 * 工具管家（dsh-toolchest）host 半区。
 *
 * 能力：
 *   - skills：读现有库（store.json + skills/），list / load；
 *   - 工具链：扫描根目录识别 python / android-ndk / android-sdk / android-studio /
 *     jdk / cmake / gradle / ninja，登记到 <dataDir>/toolchains.json（原地登记，不移动）；
 *   - 会话内注册：load toolchain:<id> 生成 <cwd>/<会话名>_Temp/activate-<id>.ps1。
 *
 * 库只读；只写 toolchains.json 与激活脚本。
 */
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { promisify } from 'node:util'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
// 不依赖 @deepseek-ai/* 运行时包：GitHub / npm 安装到别的电脑时不必再有 node_modules/@deepseek-ai 的 junction。
// 这里复刻 defineTool 的最小实现（把简写 schema 转成 JSON Schema，保留 render/execute）。
function schemaSpecToJsonSchema(spec) {
  if (spec === null || typeof spec !== 'object') return spec
  if (spec.type === 'object') {
    const properties = {}
    const required = []
    for (const [key, field] of Object.entries(spec.properties ?? {})) {
      const { required: isRequired, ...rest } = field ?? {}
      properties[key] = schemaSpecToJsonSchema(rest)
      if (isRequired === true) required.push(key)
    }
    return {
      type: 'object',
      ...(spec.additionalProperties !== undefined ? { additionalProperties: spec.additionalProperties } : {}),
      properties,
      ...(required.length > 0 ? { required } : {}),
    }
  }
  if (spec.type === 'array') {
    return {
      type: 'array',
      ...(spec.description !== undefined ? { description: spec.description } : {}),
      items: schemaSpecToJsonSchema(spec.items ?? { type: 'string' }),
    }
  }
  return { ...spec }
}

function defineTool(options) {
  const parameters = schemaSpecToJsonSchema({ type: 'object', properties: options.parameters })
  const outputSchema = schemaSpecToJsonSchema(options.output.schema)
  return {
    name: options.name,
    description: options.description,
    parameters,
    output: {
      schema: outputSchema,
      render: (args, value) => options.output.render(args, value),
    },
    execute: (args, exec) => options.execute(args, exec),
  }
}
import { createMcpRuntime, readMcpConfig, writeMcpConfig } from './lib/mcp-registry.js'

// 相对导入会被 Node 的 ESM 缓存按 URL 记住；带上 mtime 查询串，改了 lib/scan.js
// 只要条目重载就能拿到新代码（不必重启宿主）。
const scanFile = fileURLToPath(new URL('./lib/scan.js', import.meta.url))
const scanVersion = (await stat(scanFile)).mtimeMs
const { detectToolchain, scanRoots } = await import(`${pathToFileURL(scanFile).href}?v=${scanVersion}`)

export const name = 'toolchest'

// apply() 里通过 inject(['tokenMeter']) 抓到宿主的估计器，供工具/HTTP 两侧共用。
let tokenMeterRef

/**
 * 面板用的进度状态：长操作（批量导入 / 全部更新 / 迁移 / 备份 / 扫描）执行期间由
 * handler 更新，浏览器轮询 `?action=progress` 读取并渲染进度条。
 */
let opState = { active: false, kind: '', label: '', done: 0, total: 0, current: '', startedAt: 0, endedAt: 0, error: '' }

function beginOp(kind, label, total = 0) {
  opState = { active: true, kind, label, done: 0, total, current: '', startedAt: Date.now(), endedAt: 0, error: '' }
}

function tickOp(current = '', step = 1) {
  if (!opState.active) return
  opState.done += step
  if (current !== '') opState.current = String(current)
}

function endOp(error = '') {
  opState = { ...opState, active: false, endedAt: Date.now(), error: String(error ?? '') }
}

export const inject = ['tools', 'systemPrompt']

const TOOLCHAINS_FILE = 'toolchains.json'

/** 库目录默认值：系统变量的 Documents 目录。 */
function defaultDataDir() {
  const home = process.env.USERPROFILE ?? ''
  return home === '' ? '' : join(home, 'Documents', 'dsh-workspace', 'tools')
}

function dataDirOf(config) {
  const configured = String(config?.dataDir ?? '').trim()
  return configured === '' ? defaultDataDir() : configured
}

function scanRootsOf(config) {
  const roots = Array.isArray(config?.scanRoots) ? config.scanRoots : []
  return roots.map(root => String(root)).filter(root => root.trim() !== '')
}

/** 统一备份目录：配置了 backupDir 就用它，否则放在库目录旁边的 Backups。 */
function backupDirOf(config) {
  const configured = String(config?.backupDir ?? '').trim()
  if (configured !== '') return configured
  const lib = dataDirOf(config)
  return lib === '' ? '' : resolve(lib, '..', 'Backups')
}

function backupStamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

function safeBackupLabel(label) {
  const cleaned = String(label ?? '').replace(/[^\w\u4e00-\u9fa5.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
  return cleaned === '' ? 'backup' : cleaned
}

/** 由 mediaType 推一个扩展名，用于没有文件名的附件。 */
function extensionOf(mediaType) {
  const type = String(mediaType ?? '').toLowerCase()
  if (type === 'image/png') return '.png'
  if (type === 'image/jpeg' || type === 'image/jpg') return '.jpg'
  if (type === 'image/webp') return '.webp'
  if (type === 'image/gif') return '.gif'
  if (type === 'application/pdf') return '.pdf'
  if (type === 'text/plain') return '.txt'
  if (type === 'text/markdown') return '.md'
  if (type === 'application/json') return '.json'
  return ''
}

/** 把附件名收敛成安全的单段文件名（去掉目录分隔与非法字符）。 */
function safeFileName(name) {
  const base = basename(String(name ?? '')).replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim()
  return base === '' ? 'attachment' : base.slice(0, 120)
}

/** 统计一个目录/文件里的文件数与字节数（不跟随符号链接）。 */
async function sizeOfPath(target) {
  let files = 0
  let bytes = 0
  const walk = async current => {
    let info
    try { info = await lstat(current) } catch { return }
    if (info.isSymbolicLink()) return
    if (info.isDirectory()) {
      let children = []
      try { children = await readdir(current) } catch { return }
      for (const child of children) await walk(join(current, child))
      return
    }
    files += 1
    bytes += info.size
  }
  await walk(target)
  return { files, bytes }
}

/** 把若干路径复制进一个新的时间戳备份目录，并写 manifest.json。 */
async function createBackup(config, { label, paths, full = false } = {}) {
  const root = backupDirOf(config)
  if (root === '') throw new Error('没有可用的备份目录')
  const libraryDir = dataDirOf(config)
  // 默认只备份「元数据 + skills」这一小份：工具链目录可能上 GB（例如整包 SDK），
  // 需要连工具链一起备份时显式传 paths，或传 full: true。
  const defaults = ['store.json', 'skills', 'toolchains.json', 'mcp.json', 'usage.json']
    .map(name => join(libraryDir, name))
    .filter(target => existsSync(target))
  const fallback = defaults.length > 0 ? defaults : [libraryDir]
  const sources = (Array.isArray(paths) && paths.length > 0 ? paths : (full ? [libraryDir] : fallback))
    .map(item => String(item ?? '').trim())
    .filter(item => item !== '')
  if (sources.length === 0) throw new Error('没有要备份的路径')
  const dir = join(root, `${backupStamp()}-${safeBackupLabel(label)}`)
  await mkdir(dir, { recursive: true })
  const items = []
  for (const source of sources) {
    let info
    try { info = await stat(source) } catch { items.push({ source, ok: false, error: '路径不存在' }); continue }
    const target = join(dir, basename(source))
    try {
      await cp(source, target, { recursive: true, force: false, errorOnExist: false })
      const { files, bytes } = await sizeOfPath(target)
      items.push({ source, target, ok: true, kind: info.isDirectory() ? 'dir' : 'file', files, bytes })
    } catch (error) {
      items.push({ source, ok: false, error: String(error) })
    }
  }
  const manifest = {
    version: 1,
    label: safeBackupLabel(label),
    createdAt: new Date().toISOString(),
    libraryDir: dataDirOf(config),
    items,
  }
  await writeFile(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  const totalBytes = items.reduce((sum, item) => sum + (item.ok === true ? item.bytes : 0), 0)
  const totalFiles = items.reduce((sum, item) => sum + (item.ok === true ? item.files : 0), 0)
  return { dir, label: manifest.label, createdAt: manifest.createdAt, items, totalBytes, totalFiles }
}

/** 列出备份目录下的条目（最新在前），最多 limit 条。 */
async function listBackups(root, limit = 10) {
  if (root === '') return []
  let names = []
  try { names = await readdir(root, { withFileTypes: true }) } catch { return [] }
  const entries = []
  for (const entry of names) {
    if (!entry.isDirectory()) continue
    const dir = join(root, entry.name)
    let manifest
    try { manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) } catch { manifest = undefined }
    const { files, bytes } = await sizeOfPath(dir).catch(() => ({ files: 0, bytes: 0 }))
    entries.push({
      name: entry.name,
      dir,
      label: typeof manifest?.label === 'string' ? manifest.label : '',
      createdAt: typeof manifest?.createdAt === 'string' ? manifest.createdAt : '',
      files,
      bytes,
    })
  }
  entries.sort((a, b) => b.name.localeCompare(a.name))
  return entries.slice(0, limit)
}

/** 一行的用途摘要。 */
function oneLine(summary, max = 120) {
  const text = String(summary).replace(/\s+/g, ' ').trim()
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

/** 读 skills 库；external 条目改用绝对 origin（相对 storePath 会随库目录搬迁失效）。 */
async function readSkills(dataDir) {
  const raw = await readFile(join(dataDir, 'store.json'), 'utf8')
  const store = JSON.parse(raw)
  const disabled = new Set(store?.disabled?.skills ?? [])
  const skills = Object.entries(store?.skills ?? {}).map(([id, entry]) => {
    const origin = typeof entry?.origin === 'string' && entry.origin !== '' ? entry.origin : undefined
    return {
      id,
      summary: String(entry?.summary ?? ''),
      path: entry?.external === true && origin !== undefined ? origin : resolve(dataDir, String(entry?.storePath ?? '')),
      disabled: disabled.has(id),
      external: entry?.external === true,
      plugin: typeof entry?.plugin === 'string' ? entry.plugin : undefined,
      sourceUrl: typeof entry?.sourceUrl === 'string' ? entry.sourceUrl : undefined,
      sourceKind: typeof entry?.sourceKind === 'string' ? entry.sourceKind : undefined,
    }
  })
  return { skills, servers: Object.keys(store?.mcp?.servers ?? {}) }
}

/** 读已登记的工具链；老条目（id 里混着版本）在读取时迁移成 name + version 分离。 */
const KIND_NAMES = {
  ndk: 'android-ndk',
  sdk: 'android-sdk',
  studio: 'android-studio',
  jdk: 'jdk',
  cmake: 'cmake',
  gradle: 'gradle',
  ninja: 'ninja',
  python: 'python',
}

function normaliseToolchain(entry, key) {
  const version = String(entry?.version ?? '')
  const name = typeof entry?.name === 'string' && entry.name !== ''
    ? entry.name
    : (KIND_NAMES[String(entry?.kind ?? '')] ?? String(key).split('@')[0])
  return { ...entry, name, version, enabled: entry?.enabled !== false, id: version === '' ? name : `${name}@${version}` }
}

async function readToolchains(dataDir) {
  try {
    const parsed = JSON.parse(await readFile(join(dataDir, TOOLCHAINS_FILE), 'utf8'))
    const raw = parsed?.toolchains ?? {}
    const toolchains = {}
    for (const [key, entry] of Object.entries(raw)) {
      const normalised = normaliseToolchain(entry, key)
      toolchains[normalised.id] = normalised
    }
    return { version: 2, toolchains }
  } catch {
    return { version: 2, toolchains: {} }
  }
}

/** 写工具链登记表（原子性以覆盖写为准，内容很小）。 */
async function writeToolchains(dataDir, data) {
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(dataDir, TOOLCHAINS_FILE), `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

/** 会话工作目录与临时目录名。 */
function sessionTempDir(ctx, exec) {
  const session = exec?.agent?.session
  const cwd = session === undefined ? undefined : ctx.get('workingDirectory')?.get?.(session)
  if (typeof cwd !== 'string' || cwd === '') return undefined
  const id = String(session?.id ?? '')
  // 会话临时目录统一走 <cwd>/<session-id>/tmp/（与 AGENTS.md 的会话文件夹规则一致）。
  const name = id === '' ? `session-${Math.floor(Date.now() / 1000)}` : id
  return join(cwd, name, 'tmp')
}

/** 把工具链渲染成 PowerShell 激活片段。 */
function activationLines(toolchain) {
  const lines = [`# toolchest: ${toolchain.label}`, `# root: ${toolchain.root}`]
  for (const [key, value] of Object.entries(toolchain.env ?? {})) {
    lines.push(`$env:${key} = '${value}'`)
  }
  const prepend = (toolchain.pathPrepend ?? []).filter(entry => typeof entry === 'string' && entry !== '')
  if (prepend.length > 0) {
    const joined = prepend.map(entry => `${entry};`).join('')
    lines.push(`$env:PATH = '${joined}' + $env:PATH`)
  }
  return lines
}

/** 构造工具定义。 */
function buildTool(ctx, getConfig, mcp, refreshCatalog) {
  return defineTool({
    name: 'toolchest',
    description:
      '工具管家：列出/加载本机工具（skills、工具链、MCP）。库里的 skill 已注册进原生 skill 目录，直接用 skill 工具按名字加载；toolchest action=list 看完整清单（工具链 / MCP / 库路径），工具链用 action=load 生成激活命令；MCP 用 action=load 把服务工具注入当前会话、action=unload 撤掉；action=scan 扫描配置的根目录，action=add 登记单个目录，action=adopt 把 DSH 技能目录（$DSH_HOME/skills、~/.agents/skills）里已有的 skill 收编进库；action=backup 把库或指定路径备份到统一备份目录（可在工具管家设置里改）。',
    parameters: {
      action: { type: 'string', required: true, enum: ['status', 'list', 'scan', 'add', 'adopt', 'load', 'unload', 'backup'] },
      ids: { type: 'array', items: { type: 'string' }, description: '目标 id，如 skill:<名字>、toolchain:<id>' },
      id: { type: 'string', description: '单个 id（等价于 ids 只有一项）' },
      path: { type: 'string', description: 'action=add 时要登记的目录' },
      label: { type: 'string', description: 'action=backup 时的备份标签（留空用 backup）' },
      paths: { type: 'array', items: { type: 'string' }, description: 'action=backup 要备份的绝对路径；留空默认备份库的元数据与 skills' },
      full: { type: 'boolean', description: 'action=backup 时连工具链等大目录一起备份（可能上 GB）' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', required: true },
          ok: { type: 'boolean', required: true },
          text: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      const config = getConfig()
      const dataDir = dataDirOf(config)
      try {
        const { skills, servers } = await readSkills(dataDir).catch(() => ({ skills: [], servers: [] }))
        const registry = await readToolchains(dataDir)
        const toolchains = Object.values(registry.toolchains)

        if (args.action === 'status') {
          return {
            action: 'status',
            ok: true,
            text: [
              '工具管家',
              `库目录：${dataDir}`,
              `skills：${skills.filter(s => !s.disabled).length} 个启用`,
              `工具链：${toolchains.length} 个已登记`,
              `MCP：${servers.length} 个`,
              `扫描根：${scanRootsOf(config).join(' ; ') || '（未配置）'}`,
              `tokenMeter：${tokenMeterRef === undefined ? '不可用' : '可用'}`,
            ].join('\n'),
          }
        }

        if (args.action === 'backup') {
          const result = await createBackup(config, { label: args.label, paths: args.paths })
          const lines = [
            `备份完成：${result.dir}`,
            `标签：${result.label}`,
            `包含：${result.items.filter(item => item.ok === true).length} 项，${result.totalFiles} 个文件，${(result.totalBytes / 1024 / 1024).toFixed(1)} MB`,
          ]
          for (const item of result.items) {
            lines.push(item.ok === true ? `- ${item.source} → ${item.target}` : `- ${item.source} 失败：${item.error}`)
          }
          return { action: 'backup', ok: true, text: lines.join('\n') }
        }

        if (args.action === 'scan') {
          const roots = scanRootsOf(config)
          if (roots.length === 0) return { action: 'scan', ok: false, text: '配置里没有 scanRoots' }
          const { found, skipped } = await scanRoots(roots)
          for (const detected of found) registry.toolchains[detected.id] = detected
          await writeToolchains(dataDir, registry)
          refreshCatalog()
          const lines = [`扫描 ${roots.length} 个根目录，识别到 ${found.length} 个工具链`]
          for (const detected of found) lines.push(`- toolchain:${detected.id} — ${detected.label}`)
          if (skipped.length > 0) lines.push(`不存在的根目录：${skipped.join(', ')}`)
          return { action: 'scan', ok: true, text: lines.join('\n') }
        }

        if (args.action === 'add') {
          const target = String(args.path ?? '').trim()
          if (target === '') return { action: 'add', ok: false, text: '缺少 path' }
          const detected = await detectToolchain(target)
          if (detected === undefined) return { action: 'add', ok: false, text: `认不出这是什么工具链：${target}` }
          registry.toolchains[detected.id] = detected
          await writeToolchains(dataDir, registry)
          refreshCatalog()
          return { action: 'add', ok: true, text: `已登记 toolchain:${detected.id} — ${detected.label}` }
        }

        if (args.action === 'adopt') {
          const result = await adoptSkills(dataDir, { move: false, overwrite: false })
          refreshCatalog()
          const lines = [`收编 DSH 技能目录（$DSH_HOME/skills 与 ~/.agents/skills）到 ${dataDir}`, `新增 ${result.adopted.length} 个`]
          for (const item of result.adopted) lines.push(`- skill:${item.name} ← ${item.source}`)
          if (result.removedLinks.length > 0) {
            lines.push(`清理重复链接 ${result.removedLinks.length} 个`)
            for (const item of result.removedLinks) lines.push(`- ${item.name} — ${item.reason}：${item.source}`)
          }
          if (result.skipped.length > 0) {
            lines.push(`跳过 ${result.skipped.length} 个`)
            for (const item of result.skipped) lines.push(`- ${item.name} — ${item.reason}`)
          }
          lines.push('原目录保留；要连原目录一起删，用面板里的「收编并删除原目录」。')
          return { action: 'adopt', ok: true, text: lines.join('\n') }
        }

        if (args.action === 'list') {
          const lines = [`库目录：${dataDir}`, '', `## 工具链 (${toolchains.length})`]
          for (const entry of toolchains) lines.push(`- toolchain:${entry.id} — ${entry.label}`)
          lines.push('', `## skills (${skills.filter(s => !s.disabled).length})`)
          for (const skill of skills.filter(s => !s.disabled)) {
            const tag = skill.plugin === undefined ? '' : ` 〔插件 ${skill.plugin}〕`
            lines.push(`- skill:${skill.id} — ${oneLine(skill.summary)}${tag}`)
          }
          const mcpConfig = await readMcpConfig(dataDir)
          const mcpNames = Object.keys(mcpConfig)
          lines.push('', `## MCP (${mcpNames.length})`)
          for (const name of mcpNames) {
            const entry = mcpConfig[name]
            lines.push(`- mcp:${name} — ${entry.transport === 'streamable-http' ? String(entry.url ?? '') : `${entry.command ?? ''} ${(entry.args ?? []).join(' ')}`.trim()}${entry.enabled === false ? '（已禁用）' : ''}`)
          }
          lines.push('', '用法：action=load, ids:["skill:<名字>" | "toolchain:<id>" | "mcp:<服务>"]')
          return { action: 'list', ok: true, text: lines.join('\n') }
        }

        if (args.action === 'load') {
          const ids = (Array.isArray(args.ids) ? args.ids : (args.id === undefined ? [] : [args.id]))
            .map(value => String(value).trim()).filter(value => value !== '')
          if (ids.length === 0) return { action: 'load', ok: false, text: '缺少 ids' }
          const chunks = []
          const problems = []
          for (const raw of ids) {
            if (raw.startsWith('toolchain:')) {
              const id = raw.slice('toolchain:'.length)
              const toolchain = registry.toolchains[id]
              if (toolchain === undefined) { problems.push(`${raw} 未登记`); continue }
              const lines = activationLines(toolchain)
              const envLines = lines.slice(2)
              const tempDir = sessionTempDir(ctx, exec)
              let where = ''
              if (tempDir !== undefined) {
                const file = join(tempDir, `activate-${toolchain.id}.ps1`)
                await mkdir(tempDir, { recursive: true })
                await writeFile(file, `${lines.join('\n')}\n`, 'utf8')
                // 本机执行策略禁止 dot-source .ps1，用 iex 读文件内容执行可绕过策略。
                where = `脚本文件（可选）：${file}\n用文件时：iex (Get-Content -Raw '${file}')`
              }
              chunks.push([
                `# toolchain:${toolchain.id} — ${toolchain.label}`,
                `root: ${toolchain.root}`,
                '在当前 PowerShell 里逐行执行（会改本 Shell 的环境，不影响其他会话）：',
                envLines.length > 0 ? envLines.join('\n') : '（该工具链没有环境变量，直接用其中的可执行文件绝对路径）',
                where,
              ].filter(Boolean).join('\n'))
              continue
            }
            if (raw.startsWith('mcp:')) {
              const name = raw.slice('mcp:'.length)
              try {
                const result = await mcp.load(exec?.agent, name, exec?.signal)
                const note = result.already ? '（本会话已加载过，未重复注入）' : ''
                chunks.push(`# mcp:${name}${note}\n已注入 ${result.tools.length} 个工具：${result.tools.join(', ')}`)
              } catch (error) {
                problems.push(`mcp:${name} 失败：${String(error)}`)
              }
              continue
            }
            const name = raw.startsWith('skill:') ? raw.slice('skill:'.length) : raw
            const skill = skills.find(entry => entry.id === name)
            if (skill === undefined || skill.disabled) { problems.push(`${raw} 未找到或已禁用`); continue }
            const body = await readFile(join(skill.path, 'SKILL.md'), 'utf8')
            await bumpUsage(dataDir, skill.id).catch(() => {})
            chunks.push(`# skill:${skill.id}\n\n${body.trim()}`)
          }
          const header = `已加载 ${chunks.length} 项${problems.length > 0 ? `；${problems.join('；')}` : ''}`
          return { action: 'load', ok: chunks.length > 0, text: [header, '', ...chunks].join('\n') }
        }

        const ids = (Array.isArray(args.ids) ? args.ids : (args.id === undefined ? [] : [args.id])).map(String)
        const removed = []
        for (const raw of ids) {
          if (!raw.startsWith('mcp:')) continue
          const ok = await mcp.unload(exec?.agent, raw.slice('mcp:'.length))
          removed.push(`${raw} ${ok ? '已卸载' : '（本会话未加载）'}`)
        }
        return {
          action: 'unload',
          ok: true,
          text: ids.length === 0
            ? '已确认卸载（工具链的环境变量请关闭该 Shell 会话即可恢复）'
            : [`已确认卸载：${ids.filter(id => !id.startsWith('mcp:')).join(', ')}`, ...removed].filter(Boolean).join('\n'),
        }
      } catch (error) {
        return { action: String(args.action), ok: false, text: `toolchest 失败：${String(error)}` }
      }
    },
  })
}

/** JSON 响应。 */
function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** 改本插件的配置行（经 configEditor 落 profile patch 并触发热重载）。 */
async function editToolchestConfig(ctx, mutate) {
  const editor = ctx.get('configEditor')
  if (editor === undefined) throw new Error('configEditor 不可用，无法写回配置')
  const entry = editor.entries().find(row => row.options.id === 'toolchest')
  if (entry === undefined) throw new Error('找不到 toolchest 的配置行')
  await editor.edit(entry, raw => mutate({ ...raw }))
}

function samePath(a, b) {
  const normalize = value => String(value).replace(/[\\/]+/g, '\\').replace(/\\+$/, '').toLowerCase()
  return normalize(a) === normalize(b)
}

/** 把库整体复制到新目录（不删除旧目录），复制后校验 store.json。 */
async function migrateLibrary(from, to) {
  if (samePath(from, to)) throw new Error('新旧目录相同')
  await mkdir(to, { recursive: true })
  const entries = await readdir(from, { withFileTypes: true })
  for (const entry of entries) {
    await cp(join(from, entry.name), join(to, entry.name), { recursive: entry.isDirectory(), force: true, errorOnExist: false })
  }
  await stat(join(to, 'store.json'))
  const copied = (await readdir(join(to, 'skills'), { withFileTypes: true })).filter(item => item.isDirectory()).length
  return { copiedSkills: copied, from, to }
}

/** 侧边栏页面用的接口。
 *
 * 资源型路由只应答 GET/HEAD（其它方法由宿主直接 405），所以动作走查询参数：
 *   GET /toolchest/api                              快照
 *   GET /toolchest/api?action=scan                  扫描 scanRoots 并登记
 *   GET /toolchest/api?action=add&path=...          登记单个目录
 *   GET /toolchest/api?action=setRoots&paths=[...]  改写 scanRoots（JSON 数组，URL 编码）
 *   GET /toolchest/api?action=migrate&path=...      复制库到新目录并把 dataDir 指过去
 */
function apiHandler(ctx, getConfig, mcp, refreshCatalog) {
  return async (request) => {
    const url = new URL(request.url, 'http://dsh.invalid')
    const origin = request.headers.get('origin')
    if (origin !== null && origin !== url.origin) return json({ error: 'forbidden' }, 403)
    const config = getConfig()
    const dataDir = dataDirOf(config)
    const action = url.searchParams.get('action') ?? 'snapshot'
    try {
      if (action === 'snapshot') {
        const { skills } = await readSkills(dataDir).catch(() => ({ skills: [] }))
        const registry = await readToolchains(dataDir)
        const mcpConfig = await readMcpConfig(dataDir)
        const usage = await readUsage(dataDir)
        const sized = await Promise.all(skills.map(async skill => {
          let bytes = 0
          let chars = 0
          let wide = 0
          let text = ''
          let exact = 0
          try {
            const file = join(skill.path, 'SKILL.md')
            bytes = (await stat(file)).size
            text = await readFile(file, 'utf8')
            chars = text.length
            for (const ch of text) if ((ch.codePointAt(0) ?? 0) > 0x2e7f) wide += 1
            // 用宿主 tokenMeter 的估计器：和上下文压力/压缩用的是同一套，
            // 数字能跟界面上的上下文占用对得上；拿不到时退回字符加权估算。
            const meter = tokenMeterRef
            if (meter !== undefined && typeof meter.estimateMessage === 'function') {
              const priced = meter.estimateMessage({ role: 'user', content: [{ type: 'text', text }] })
              if (typeof priced === 'number' && Number.isFinite(priced) && priced > 0) exact = Math.round(priced)
            }
          } catch { bytes = bytes || 0 }
          // 两个数字并列：tokens 是 CJK 加权的实际体量估计（行内展示），
          // meterTokens 是宿主 tokenMeter 的固定 4 字符/token 估计（与上下文压力一致）。
          const heuristic = chars === 0
            ? (bytes === 0 ? 0 : Math.max(1, Math.round(bytes / 4)))
            : Math.max(1, Math.round((chars - wide) / 3.6 + wide / 1.4))
          return {
            id: skill.id,
            summary: skill.summary,
            enabled: !skill.disabled,
            external: skill.external,
            plugin: skill.plugin,
            editable: skill.external !== true,
            bytes,
            chars,
            tokens: heuristic,
            meterTokens: exact,
            loads: usage[skill.id]?.loads ?? 0,
            lastAt: usage[skill.id]?.lastAt ?? null,
            sourceUrl: skill.sourceUrl ?? null,
            sourceKind: skill.sourceKind ?? null,
          }
        }))
        return json({
          dataDir,
          backupDir: backupDirOf(config),
          backups: await listBackups(backupDirOf(config)).catch(() => []),
          scanRoots: scanRootsOf(config),
          toolchains: Object.values(registry.toolchains),
          skills: sized,
          mcp: Object.entries(mcpConfig).map(([name, entry]) => ({
            name,
            transport: entry.transport ?? 'stdio',
            command: entry.command ?? '',
            args: entry.args ?? [],
            url: entry.url ?? '',
            enabled: entry.enabled !== false,
          })),
        })
      }
      if (action === 'progress') {
        return json(opState)
      }
      if (action === 'setEnabled') {
        const kind = String(url.searchParams.get('kind') ?? '')
        const id = String(url.searchParams.get('id') ?? '')
        const enabled = url.searchParams.get('enabled') !== 'false'
        if (id === '') return json({ ok: false, error: '缺少 id' }, 400)
        if (kind === 'toolchain') {
          const registry = await readToolchains(dataDir)
          const entry = registry.toolchains[id]
          if (entry === undefined) return json({ ok: false, error: '没有这个工具链' }, 404)
          entry.enabled = enabled
          await writeToolchains(dataDir, registry)
        } else if (kind === 'skill') {
          const file = join(dataDir, 'store.json')
          const store = JSON.parse(await readFile(file, 'utf8'))
          const disabled = new Set(store?.disabled?.skills ?? [])
          if (enabled) disabled.delete(id)
          else disabled.add(id)
          store.disabled = { ...(store.disabled ?? {}), skills: [...disabled] }
          await writeFile(file, `${JSON.stringify(store, null, 2)}\n`, 'utf8')
        } else if (kind === 'mcp') {
          const mcpConfig = await readMcpConfig(dataDir)
          if (mcpConfig[id] === undefined) return json({ ok: false, error: '没有这个服务' }, 404)
          mcpConfig[id].enabled = enabled
          await writeMcpConfig(dataDir, mcpConfig)
        } else {
          return json({ ok: false, error: 'kind 只能是 toolchain / skill / mcp' }, 400)
        }
        refreshCatalog()
        return json({ ok: true, kind, id, enabled })
      }
      if (action === 'skillRead') {
        const name = String(url.searchParams.get('name') ?? '').trim()
        const content = await readFile(join(skillDirOf(dataDir, name), 'SKILL.md'), 'utf8')
        return json({ ok: true, name, content })
      }
      if (action === 'skillImportMany') {
        const root = String(url.searchParams.get('root') ?? '').trim()
        const upstream = normalizeSource(url.searchParams.get('url') ?? '')
        if (root === '') return json({ ok: false, error: '缺少 root' }, 400)
        let children = []
        try { children = await readdir(root, { withFileTypes: true }) } catch (error) {
          return json({ ok: false, error: `读取目录失败：${String(error)}` }, 400)
        }
        const imported = []
        const failed = []
        const dirs = children.filter(child => child.isDirectory())
        beginOp('import-many', `导入 ${dirs.length} 个技能`, dirs.length)
        try {
          for (const child of dirs) {
            tickOp(child.name)
            try {
              const text = await readFile(join(root, child.name, 'SKILL.md'), 'utf8')
              const name = await storeSkillText(dataDir, {
                text,
                fallbackName: child.name,
                url: upstream === '' ? undefined : upstream,
                kind: upstream === '' ? undefined : 'git',
                source: 'import',
              })
              imported.push(name)
            } catch (error) {
              if (!String(error).includes('ENOENT')) failed.push({ name: child.name, error: String(error) })
            }
          }
        } finally {
          endOp()
        }
        refreshCatalog()
        return json({ ok: true, imported, failed })
      }
      if (action === 'skillImport') {
        const source = String(url.searchParams.get('path') ?? '').trim()
        const remote = String(url.searchParams.get('url') ?? '').trim()
        const upstream = remote !== '' ? remote : source
        if (upstream === '') return json({ ok: false, error: '需要 path 或 url' }, 400)
        try {
          const read = await readSkillSource(upstream, dataDir, undefined)
          const name = await storeSkillText(dataDir, { ...read, source: remote !== '' ? 'url' : 'import' })
          refreshCatalog()
          return json({ ok: true, name, sourceUrl: read.url })
        } catch (error) {
          return json({ ok: false, error: String(error) }, 422)
        }
      }
      if (action === 'adopt') {
        const move = url.searchParams.get('move') === '1'
        const overwrite = url.searchParams.get('overwrite') === '1'
        try {
          const result = await adoptSkills(dataDir, { move, overwrite })
          refreshCatalog()
          return json({ ok: true, ...result })
        } catch (error) {
          return json({ ok: false, error: String(error) }, 422)
        }
      }
      if (action === 'prompt') {
        const assembly = await ctx.systemPrompt.assemble({})
        const mine = assembly.sections.find(section => section.name === 'toolchest:catalog')
        return json({
          sections: assembly.sections.map(section => ({ name: section.name, chars: section.text.length })),
          toolchest: mine?.text ?? null,
        })
      }
      if (action === 'addMcp') {
        const name = String(url.searchParams.get('name') ?? '').trim()
        const command = String(url.searchParams.get('command') ?? '').trim()
        const argsRaw = String(url.searchParams.get('args') ?? '[]')
        const transport = String(url.searchParams.get('transport') ?? 'stdio')
        if (name === '') return json({ ok: false, error: '缺少 name' }, 400)
        let args
        try { args = JSON.parse(argsRaw) } catch { return json({ ok: false, error: 'args 不是合法 JSON 数组' }, 400) }
        if (!Array.isArray(args)) return json({ ok: false, error: 'args 必须是数组' }, 400)
        if (transport === 'stdio' && command === '') return json({ ok: false, error: 'stdio 服务需要 command' }, 400)
        const mcpConfig = await readMcpConfig(dataDir)
        mcpConfig[name] = { name, transport, command, args, env: {}, enabled: true }
        await writeMcpConfig(dataDir, mcpConfig)
        refreshCatalog()
        return json({ ok: true, name })
      }
      if (action === 'removeMcp') {
        const name = String(url.searchParams.get('name') ?? '').trim()
        const mcpConfig = await readMcpConfig(dataDir)
        if (mcpConfig[name] === undefined) return json({ ok: false, error: '没有这个服务' }, 404)
        delete mcpConfig[name]
        await writeMcpConfig(dataDir, mcpConfig)
        refreshCatalog()
        return json({ ok: true })
      }
      if (action === 'testMcp') {
        const name = String(url.searchParams.get('name') ?? '').trim()
        const tools = await mcp.probe(name)
        return json({ ok: true, count: tools.length, tools: tools.map(tool => tool.publicName) })
      }
      if (action === 'scan') {
        const { found, skipped } = await scanRoots(scanRootsOf(config))
        const registry = await readToolchains(dataDir)
        for (const detected of found) registry.toolchains[detected.id] = detected
        await writeToolchains(dataDir, registry)
        refreshCatalog()
        return json({ ok: true, found: found.map(item => ({ id: item.id, label: item.label })), skipped })
      }
      if (action === 'add') {
        const target = String(url.searchParams.get('path') ?? '').trim()
        if (target === '') return json({ ok: false, error: '缺少 path' }, 400)
        const detected = await detectToolchain(target)
        if (detected === undefined) return json({ ok: false, error: '认不出该目录属于哪种工具链' }, 422)
        const registry = await readToolchains(dataDir)
        registry.toolchains[detected.id] = detected
        await writeToolchains(dataDir, registry)
        refreshCatalog()
        return json({ ok: true, entry: detected })
      }
      if (action === 'setRoots') {
        let roots
        try { roots = JSON.parse(String(url.searchParams.get('paths') ?? '[]')) } catch { return json({ ok: false, error: 'paths 不是合法 JSON' }, 400) }
        if (!Array.isArray(roots)) return json({ ok: false, error: 'paths 必须是数组' }, 400)
        const cleaned = roots.map(String).map(root => root.trim()).filter(root => root !== '')
        await editToolchestConfig(ctx, raw => ({ ...raw, scanRoots: cleaned }))
        refreshCatalog()
        return json({ ok: true, scanRoots: cleaned })
      }
      if (action === 'setBackupDir') {
        const raw = String(url.searchParams.get('path') ?? '').trim()
        // 留空 = 恢复默认（库目录旁的 Backups）。
        if (raw !== '' && !/^[A-Za-z]:[\\/]/.test(raw) && !raw.startsWith('\\\\')) {
          return json({ ok: false, error: '备份目录必须是绝对路径（如 D:\\Backups 或 /home/me/Backups）' }, 400)
        }
        const next = raw.replace(/[\\/]+$/, '')
        await editToolchestConfig(ctx, rawConfig => {
          const copy = { ...rawConfig }
          if (next === '') delete copy.backupDir
          else copy.backupDir = next
          return copy
        })
        await mkdir(backupDirOf(config), { recursive: true }).catch(() => {})
        return json({ ok: true, backupDir: backupDirOf(config) })
      }
      if (action === 'search') {
        const q = String(url.searchParams.get('q') ?? '').trim().toLowerCase()
        if (q.length < 2) return json({ ids: [] })
        const { skills } = await readSkills(dataDir).catch(() => ({ skills: [] }))
        const ids = []
        for (const skill of skills) {
          if (skill.disabled) continue
          if (`${skill.id} ${skill.summary} ${skill.sourceUrl ?? ''}`.toLowerCase().includes(q)) {
            ids.push(skill.id)
            continue
          }
          try {
            const text = await readFile(join(skill.path, 'SKILL.md'), 'utf8')
            if (text.toLowerCase().includes(q)) ids.push(skill.id)
          } catch { /* 读不到就跳过 */ }
        }
        return json({ ids })
      }
      if (action === 'toolchainMove') {
        const id = String(url.searchParams.get('id') ?? '').trim()
        const deleteSource = url.searchParams.get('deleteSource') === 'true'
        const registry = await readToolchains(dataDir)
        const entry = registry.toolchains[id]
        if (entry === undefined) return json({ ok: false, error: '没有这个工具链' }, 404)
        const safe = String(entry.id).replace(/[^A-Za-z0-9._@-]+/g, '-')
        const target = join(dataDir, 'toolchains', safe)
        if (String(entry.root).toLowerCase() === target.toLowerCase()) {
          return json({ ok: false, error: '它已经在库内 toolchains/ 下了' }, 400)
        }
        try {
          await stat(target)
          return json({ ok: false, error: `目标已存在：${target}` }, 409)
        } catch { /* 不存在才继续 */ }
        const remap = value => {
          if (typeof value !== 'string' || value === '') return value
          return value.toLowerCase().startsWith(String(entry.root).toLowerCase())
            ? target + value.slice(String(entry.root).length)
            : value
        }
        await cp(entry.root, target, { recursive: true, force: false, errorOnExist: false })
        await stat(target)
        const moved = {
          ...entry,
          root: target,
          movedFrom: entry.root,
          env: Object.fromEntries(Object.entries(entry.env ?? {}).map(([key, value]) => [key, remap(value)])),
          pathPrepend: (entry.pathPrepend ?? []).map(remap),
        }
        registry.toolchains[id] = moved
        await writeToolchains(dataDir, registry)
        if (deleteSource) await rm(entry.root, { recursive: true, force: true })
        refreshCatalog()
        return json({ ok: true, id, to: target, deletedSource: deleteSource })
      }
      if (action === 'upstreamCheck') {
        const name = String(url.searchParams.get('name') ?? '').trim()
        const explicit = String(url.searchParams.get('url') ?? '').trim()
        let upstream = explicit
        if (upstream === '' && name !== '') {
          const store = await readStoreRaw(dataDir)
          upstream = typeof store?.skills?.[name]?.sourceUrl === 'string' ? store.skills[name].sourceUrl : ''
        }
        if (upstream === '') return json({ ok: false, error: '没有上游地址' }, 400)
        try {
          const read = await readSkillSource(upstream, dataDir, name === '' ? undefined : name)
          return json({ ok: true, upstream, chars: read.text.length, found: read.fallbackName, kind: read.kind })
        } catch (error) {
          return json({ ok: false, upstream, error: String(error) }, 502)
        }
      }
      if (action === 'findUpstream') {
        const name = String(url.searchParams.get('name') ?? '').trim()
        if (name === '') return json({ ok: false, error: '缺少 name' }, 400)
        const query = name.replace(/[-_]+/g, ' ')
        const response = await fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&per_page=5&sort=stars`, {
          headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-toolchest' },
        })
        if (!response.ok) return json({ ok: false, error: `GitHub 搜索失败 HTTP ${response.status}` }, 502)
        const body = await response.json()
        return json({
          ok: true,
          query,
          candidates: (body.items ?? []).map(item => ({
            fullName: item.full_name,
            url: item.html_url,
            description: item.description ?? '',
            stars: item.stargazers_count ?? 0,
          })),
        })
      }
      if (action === 'usage') {
        const days = Number(url.searchParams.get('days') ?? '30')
        const usage = await readUsage(dataDir)
        const since = Number.isFinite(days) && days > 0 ? Date.now() - days * 86400000 : 0
        const rows = Object.entries(usage).map(([name, entry]) => {
          const events = Array.isArray(entry?.events) ? entry.events : []
          const inRange = since > 0
            ? events.filter(at => Date.parse(at) >= since).length
            : Number(entry?.loads ?? 0)
          return { name, loads: Number(entry?.loads ?? 0), inRange, lastAt: entry?.lastAt ?? null }
        }).filter(row => row.inRange > 0)
        rows.sort((a, b) => b.inRange - a.inRange || a.name.localeCompare(b.name))
        return json({ ok: true, days, rows })
      }
      if (action === 'skillRefreshSummaries') {
        const store = await readStoreRaw(dataDir)
        const updated = []
        const failed = []
        for (const [name, entry] of Object.entries(store?.skills ?? {})) {
          if (entry?.external === true) continue
          const file = join(skillDirOf(dataDir, name), 'SKILL.md')
          try {
            const text = await readFile(file, 'utf8')
            const meta = frontmatterOf(text)
            const summary = (meta.description ?? text.split('\n').find(line => line.startsWith('#'))?.replace(/^#+\s*/, '') ?? name).trim()
            if (summary !== '' && summary !== entry.summary) {
              store.skills[name] = { ...entry, summary, updatedAt: new Date().toISOString() }
              updated.push(name)
            }
          } catch (error) {
            failed.push({ name, error: String(error) })
          }
        }
        if (updated.length > 0) await writeStoreRaw(dataDir, store)
        refreshCatalog()
        return json({ ok: true, updated, failed })
      }
      if (action === 'migrate') {
        const target = String(url.searchParams.get('path') ?? '').trim()
        if (target === '') return json({ ok: false, error: '缺少 path' }, 400)
        const deleteSource = url.searchParams.get('deleteSource') === 'true'
        beginOp('migrate', `迁移库到 ${target}`, 3)
        try {
          tickOp('复制文件')
          const result = await migrateLibrary(dataDir, target)
          tickOp('改写配置')
          await editToolchestConfig(ctx, raw => ({ ...raw, dataDir: target }))
          refreshCatalog()
          if (deleteSource) {
            tickOp('删除旧目录')
            await rm(dataDir, { recursive: true, force: true })
          } else {
            tickOp('旧目录保留')
          }
          return json({ ok: true, deletedSource: deleteSource, ...result })
        } finally {
          endOp()
        }
      }
      return json({ error: 'unknown action' }, 400)
    } catch (error) {
      return json({ error: String(error) }, 500)
    }
  }
}

/** 导入用的临时解包 / 克隆。 */
const execFileAsync = promisify(execFile)

async function expandArchive(zipPath, dest) {
  if (process.platform === 'win32') {
    const quote = value => `'${value.replace(/'/g, "''")}'`
    await execFileAsync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Expand-Archive -LiteralPath ${quote(zipPath)} -DestinationPath ${quote(dest)} -Force`,
    ], { windowsHide: true })
    return
  }
  await execFileAsync('unzip', ['-q', '-o', zipPath, '-d', dest])
}

async function gitClone(url, dest) {
  await execFileAsync('git', ['clone', '--depth', '1', url, dest], { windowsHide: true })
}

/** 在解出来的目录里找 SKILL.md（最多下钻六层，优先名字匹配的子目录，跳过 .git）。 */
async function findSkillFile(dir, depth = 0, hintName) {
  const direct = join(dir, 'SKILL.md')
  try {
    if ((await stat(direct)).isFile()) return direct
  } catch { /* keep looking */ }
  if (depth >= 6) return undefined
  let children = []
  try { children = await readdir(dir, { withFileTypes: true }) } catch { return undefined }
  const ordered = children
    .filter(child => child.isDirectory() && child.name !== '.git')
    .sort((a, b) => Number(b.name === hintName) - Number(a.name === hintName))
  for (const child of ordered) {
    const found = await findSkillFile(join(dir, child.name), depth + 1, hintName)
    if (found !== undefined) return found
  }
  return undefined
}

/** 技能文件与登记：新建 / 读写 / 导入 / 使用统计。 */
const SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/

function skillDirOf(dataDir, name) {
  if (!SKILL_NAME.test(name)) throw new Error('技能名只能是小写字母、数字和连字符')
  return join(dataDir, 'skills', name)
}

async function readStoreRaw(dataDir) {
  const file = join(dataDir, 'store.json')
  try { return JSON.parse(await readFile(file, 'utf8')) } catch { return null }
}

async function writeStoreRaw(dataDir, store) {
  await writeFile(join(dataDir, 'store.json'), `${JSON.stringify(store, null, 2)}\n`, 'utf8')
}

async function upsertSkillEntry(dataDir, name, summary, source, upstream) {
  const store = (await readStoreRaw(dataDir)) ?? { schemaVersion: 1, skills: {}, mcp: { servers: {} } }
  store.skills = store.skills ?? {}
  const now = new Date().toISOString()
  const existing = store.skills[name]
  store.skills[name] = {
    ...(existing ?? {}),
    summary,
    storePath: `skills/${name}`,
    unit: 'dir',
    originKind: 'dir',
    origin: skillDirOf(dataDir, name),
    source,
    ...(upstream !== undefined
      ? { sourceUrl: upstream.url, sourceKind: upstream.kind }
      : {}),
    addedAt: existing?.addedAt ?? now,
    updatedAt: now,
  }
  await writeStoreRaw(dataDir, store)
}

/** 上游地址是不是 git 仓库。 */
function isGitUrl(url) {
  return /^git\+/i.test(url)
    || /^(github|gh):/i.test(url)
    || /\.git$/i.test(url)
    || /^git@/i.test(url)
    || (/(^|\/\/)(www\.)?(github|gitlab|bitbucket|gitee)\./i.test(url) && !/\.md$/i.test(url))
}

/** 把 github:owner/repo、gh:owner/repo 这类简写归一成可下载的 https 地址。 */
function normalizeSource(source) {
  const trimmed = String(source ?? '').trim()
  const short = /^(?:github|gh):([\w.-]+\/[\w.-]+?)(?:\.git)?$/i.exec(trimmed)
  if (short !== null) return `https://github.com/${short[1]}`
  return trimmed
}

/**
 * 从一个上游读取技能正文：远程 git / http(s)，或本地目录 / .md / .zip。
 * 返回正文、退化用的名字、以及可记进库的上游地址与类型。
 */
/** 在下钻若干层内找某个文件名（用来识别“这是插件仓库”）。 */
async function findFileNamed(dir, name, depth = 0) {
  if (depth > 3) return undefined
  let children = []
  try { children = await readdir(dir, { withFileTypes: true }) } catch { return undefined }
  for (const child of children) {
    if (child.isDirectory() && child.name !== '.git') {
      const found = await findFileNamed(join(dir, child.name), name, depth + 1)
      if (found !== undefined) return found
    }
    if (child.isFile() && child.name === name) return join(dir, child.name)
  }
  return undefined
}

/** 从 github URL 里拆出 owner/repo（含 .git 后缀与尾部路径）。 */
function githubRepoOf(url) {
  const match = /^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/?#]+)/i.exec(url)
  if (match === null) return undefined
  return { owner: match[1], repo: match[2].replace(/\.git$/i, '') }
}

/** 查仓库默认分支（api.github.com 本机可达）。 */
async function defaultBranchOf(owner, repo) {
  try {
    const response = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { accept: 'application/vnd.github+json', 'user-agent': 'dsh-toolchest' },
    })
    if (!response.ok) return undefined
    const body = await response.json()
    return typeof body?.default_branch === 'string' ? body.default_branch : undefined
  } catch {
    return undefined
  }
}

/** github.com 的 git/https 端口在本机不可达，改走 codeload 下载 tarball 再解包。 */
async function readGithubTarball(owner, repo, dataDir, hintName) {
  await mkdir(join(dataDir, '.tmp'), { recursive: true })
  const temp = await mkdtemp(join(dataDir, '.tmp', 'gh-'))
  try {
    const preferred = await defaultBranchOf(owner, repo)
    const branches = [...new Set([preferred, 'main', 'master'].filter(branch => typeof branch === 'string' && branch !== ''))]
    for (const branch of branches) {
      const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/refs/heads/${branch}`
      const response = await fetch(url)
      if (!response.ok) continue
      const archive = join(temp, `${branch}.tgz`)
      await writeFile(archive, Buffer.from(await response.arrayBuffer()))
      const out = join(temp, `x-${branch}`)
      await mkdir(out, { recursive: true })
      await execFileAsync('tar', ['-xzf', archive, '-C', out], { windowsHide: true })
      const file = await findSkillFile(out, 0, hintName)
      if (file === undefined) {
        const pluginPatch = await findFileNamed(out, 'cordis.patch.yml')
        if (pluginPatch !== undefined) {
          throw new Error(`仓库 ${owner}/${repo} 看起来是 DSH 插件（含 cordis.patch.yml），不是 skill；请用 plugin_manager 的 install_bundle 安装，不要从工具管家导入。`)
        }
        continue
      }
      await rm(archive, { force: true })
      return {
        text: await readFile(file, 'utf8'),
        fallbackName: file.split(/[\\/]/).slice(-2)[0],
        url: `https://github.com/${owner}/${repo}`,
        kind: 'git',
      }
    }
    throw new Error(`仓库 ${owner}/${repo} 的 main/master 分支里都没找到 SKILL.md`)
  } finally {
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}

async function readSkillSource(source, dataDir, hintName) {
  source = normalizeSource(source)
  if (/^https?:\/\//i.test(source)) {
    const github = githubRepoOf(source)
    if (github !== undefined) return readGithubTarball(github.owner, github.repo, dataDir, hintName)
    if (isGitUrl(source)) {
      await mkdir(join(dataDir, '.tmp'), { recursive: true })
      const temp = await mkdtemp(join(dataDir, '.tmp', 'clone-'))
      try {
        const target = join(temp, 'repo')
        await gitClone(source.replace(/^git\+/i, ''), target)
        const file = await findSkillFile(target, 0, hintName)
        if (file === undefined) throw new Error('仓库里没找到 SKILL.md')
        return { text: await readFile(file, 'utf8'), fallbackName: file.split(/[\\/]/).slice(-2)[0], url: source, kind: 'git' }
      } finally {
        await rm(temp, { recursive: true, force: true }).catch(() => {})
      }
    }
    const response = await fetch(source)
    if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}`)
    return {
      text: await response.text(),
      fallbackName: decodeURIComponent(new URL(source).pathname.split('/').filter(Boolean).pop() ?? 'skill').replace(/\.md$/i, ''),
      url: source,
      kind: 'url',
    }
  }
  const info = await stat(source)
  if (info.isDirectory()) {
    const file = await findSkillFile(source)
    if (file === undefined) throw new Error('目录里没找到 SKILL.md')
    return { text: await readFile(file, 'utf8'), fallbackName: file.split(/[\\/]/).slice(-2)[0], url: source, kind: 'path' }
  }
  if (/\.zip$/i.test(source)) {
    await mkdir(join(dataDir, '.tmp'), { recursive: true })
    const temp = await mkdtemp(join(dataDir, '.tmp', 'unzip-'))
    try {
      await expandArchive(source, temp)
      const file = await findSkillFile(temp)
      if (file === undefined) throw new Error('压缩包里没找到 SKILL.md')
      return { text: await readFile(file, 'utf8'), fallbackName: file.split(/[\\/]/).slice(-2)[0], url: source, kind: 'path' }
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => {})
    }
  }
  return {
    text: await readFile(source, 'utf8'),
    fallbackName: source.replace(/\.md$/i, '').split(/[\\/]/).pop(),
    url: source,
    kind: 'path',
  }
}

/** 把一段正文落盘并登记（导入与更新共用）。 */
async function storeSkillText(dataDir, { text, fallbackName, url, kind, source }) {
  const clean = text.replace(/^\uFEFF/, '')
  const meta = frontmatterOf(clean)
  const rawName = (meta.name ?? fallbackName ?? '').trim()
  const name = SKILL_NAME.test(rawName) ? rawName : sanitizeSkillName(rawName)
  if (name === '' || !SKILL_NAME.test(name)) throw new Error(`推导出的技能名不合法：${rawName}`)
  const summary = (meta.description ?? clean.split('\n').find(line => line.startsWith('#'))?.replace(/^#+\s*/, '') ?? name).trim()
  await mkdir(skillDirOf(dataDir, name), { recursive: true })
  await writeFile(join(skillDirOf(dataDir, name), 'SKILL.md'), clean, 'utf8')
  await upsertSkillEntry(dataDir, name, summary, source, url === undefined ? undefined : { url, kind })
  return name
}

/** 从 markdown 的 frontmatter 里取 name / description（去掉 YAML 引号）。 */
function frontmatterOf(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (match === null) return {}
  const body = match[1]
  const unquote = value => {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    const quoted = /^(["'])([\s\S]*)\1$/.exec(trimmed)
    return (quoted === null ? trimmed : quoted[2]).trim()
  }
  const name = unquote(/^name:\s*(.+)$/m.exec(body)?.[1])
  const description = unquote(/^description:\s*(.+)$/m.exec(body)?.[1])
  return { name, description }
}

/** 把任意名字收敛成合法技能名（小写字母、数字、连字符）。 */
/** dsh-mode-skills 写技能的两个用户目录，与它的 skillRoots 保持一致。 */
function dshSkillRoots() {
  const home = homedir()
  return [
    { label: 'dsh', dir: join(process.env.DSH_HOME || join(home, '.dsh'), 'skills') },
    { label: 'agents', dir: join(process.env.DSH_AGENTS_HOME || join(home, '.agents'), 'skills') },
  ]
}

/** 删源时先认链接：链接只删链接本身，绝不递归删掉它指向的目标。 */
async function isLink(path) {
  try { return (await lstat(path)).isSymbolicLink() } catch { return false }
}

/**
 * 收编：把 DSH 技能目录（$DSH_HOME/skills、~/.agents/skills）里已有的 skill 搬进工具管家库。
 * 复制的是整个技能目录（references / scripts 等附属文件一起带走），不是只抄 SKILL.md。
 */
export async function adoptSkills(dataDir, { move = false, overwrite = false } = {}) {
  const adopted = []
  const skipped = []
  const removedLinks = []
  const seen = new Map()
  for (const root of dshSkillRoots()) {
    let entries = []
    try { entries = await readdir(root.dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const source = join(root.dir, entry.name)
      const link = await isLink(source)
      const info = await stat(source).catch(() => undefined)
      if (info === undefined) {
        // 链接指向的目标已经不在：搬走时顺手清掉这种断链，否则 DSH 还会把它当技能列出来。
        if (link && move) await unlink(source).then(() => removedLinks.push({ name: entry.name, source, reason: '断链已清理' }), () => {})
        else if (link) skipped.push({ name: entry.name, source, reason: '链接已断（指向的目标不存在）' })
        continue
      }
      let file
      let sourceDir
      if (info.isDirectory()) {
        file = await findSkillFile(source, 0, entry.name)
        if (file === undefined) { skipped.push({ name: entry.name, source, reason: '目录里没有 SKILL.md' }); continue }
        sourceDir = dirname(file)
      } else if (info.isFile() && /\.md$/i.test(entry.name)) {
        file = source
        sourceDir = undefined
      } else {
        continue
      }
      const text = await readFile(file, 'utf8').catch(() => undefined)
      if (text === undefined) { skipped.push({ name: entry.name, source, reason: '读不到文件' }); continue }
      let name
      try {
        const meta = frontmatterOf(text)
        const rawName = String(meta.name ?? (sourceDir === undefined ? entry.name.replace(/\.md$/i, '') : basename(sourceDir))).trim()
        name = SKILL_NAME.test(rawName) ? rawName : sanitizeSkillName(rawName)
      } catch { name = '' }
      if (name === '' || !SKILL_NAME.test(name)) { skipped.push({ name: entry.name, source, reason: `技能名不合法：${entry.name}` }); continue }
      if (seen.has(name)) {
        // 同名重复：dsh-mode-skills 会在 ~/.agents/skills 里给同一个技能建链接，
        // 搬走时这类链接必须一并删掉，否则会留下指向已删目录的断链。
        const prior = seen.get(name)
        if (move && link) {
          const ok = await unlink(source).then(() => true, () => false)
          if (ok) removedLinks.push({ name, source, reason: '同名重复链接已清理' })
          else skipped.push({ name, source, reason: '同名重复链接，删除失败' })
        } else {
          skipped.push({ name, source, reason: `本次已收编过同名技能（来自 ${prior}）` })
        }
        continue
      }
      const target = skillDirOf(dataDir, name)
      const exists = await stat(target).then(() => true, () => false)
      if (exists && !overwrite) { skipped.push({ name, source, reason: '库里已有同名技能（overwrite=1 才覆盖）' }); continue }
      if (exists) await rm(target, { recursive: true, force: true })
      await mkdir(target, { recursive: true })
      if (sourceDir === undefined) await writeFile(join(target, 'SKILL.md'), text.replace(/^\uFEFF/, ''), 'utf8')
      else await cp(sourceDir, target, { recursive: true, force: true, dereference: true })
      const clean = text.replace(/^\uFEFF/, '')
      const summary = (frontmatterOf(clean).description ?? clean.split('\n').find(line => line.startsWith('#'))?.replace(/^#+\s*/, '') ?? name).trim()
      try {
        await upsertSkillEntry(dataDir, name, summary, 'adopt', { url: source, kind: 'path' })
      } catch { await rm(target, { recursive: true, force: true }).catch(() => {}); throw new Error(`写 store.json 失败：${name}`) }
      seen.set(name, source)
      let removedSource = false
      if (move) {
        if (await isLink(source)) await unlink(source).then(() => { removedSource = true }, () => {})
        else await rm(source, { recursive: true, force: true }).then(() => { removedSource = true }, () => {})
      }
      adopted.push({ name, source, sourceDir, removedSource })
    }
  }
  return { dataDir, adopted, skipped, removedLinks }
}

function sanitizeSkillName(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function skillDocument(name, summary, body) {
  return `---\nname: ${name}\ndescription: ${summary}\n---\n\n${body.trim()}\n`
}

async function bumpUsage(dataDir, name) {
  const file = join(dataDir, 'usage.json')
  let skills = {}
  try { skills = JSON.parse(await readFile(file, 'utf8')).skills ?? {} } catch { skills = {} }
  const entry = skills[name] ?? { loads: 0 }
  entry.loads += 1
  entry.lastAt = new Date().toISOString()
  const events = Array.isArray(entry.events) ? entry.events : []
  events.push(entry.lastAt)
  entry.events = events.slice(-500)
  skills[name] = entry
  await writeFile(file, `${JSON.stringify({ version: 2, skills }, null, 2)}\n`, 'utf8')
}

async function readUsage(dataDir) {
  try { return JSON.parse(await readFile(join(dataDir, 'usage.json'), 'utf8')).skills ?? {} } catch { return {} }
}

/** 写操作走 POST：资源路由只应答 GET/HEAD，所以另注册一条 handler 路由。 */
function postHandler(getConfig, refreshCatalog) {
  return async (req, res) => {
    const reply = (value, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(value))
    }
    try {
      const origin = req.headers.origin
      const host = req.headers.host
      if (origin !== undefined && host !== undefined && new URL(origin).host !== host) return reply({ error: 'forbidden' }, 403)
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const payload = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
      const config = getConfig()
      const dataDir = dataDirOf(config)
      const action = String(new URL(req.url ?? '/', 'http://dsh.invalid').searchParams.get('action') ?? payload.action ?? '')
      if (action === 'backup') {
        beginOp('backup', '备份库', 1)
        try {
          const result = await createBackup(config, { label: payload.label, paths: payload.paths })
          tickOp(result.dir)
          return reply({ ok: true, ...result })
        } finally {
          endOp()
        }
      }
      if (action === 'backups') {
        return reply({ ok: true, backupDir: backupDirOf(config), backups: await listBackups(backupDirOf(config), 50) })
      }
      if (action === 'skillWrite') {
        const name = String(payload.name ?? '').trim()
        const content = typeof payload.content === 'string' ? payload.content : ''
        if (content.trim() === '') return reply({ ok: false, error: '正文不能为空' }, 400)
        await writeFile(join(skillDirOf(dataDir, name), 'SKILL.md'), content, 'utf8')
        const meta = frontmatterOf(content)
        await upsertSkillEntry(dataDir, name, meta.description ?? '', 'local')
        refreshCatalog()
        return reply({ ok: true, name })
      }
      if (action === 'skillCreate') {
        const name = String(payload.name ?? '').trim()
        const summary = String(payload.summary ?? '').trim()
        const content = typeof payload.content === 'string' && payload.content.trim() !== ''
          ? payload.content
          : skillDocument(name, summary || name, `# ${name}\n\n（在这里写技能正文）`)
        if (!SKILL_NAME.test(name)) return reply({ ok: false, error: '技能名只能是小写字母、数字和连字符' }, 400)
        if (summary === '') return reply({ ok: false, error: '需要一句话用途' }, 400)
        await mkdir(skillDirOf(dataDir, name), { recursive: true })
        await writeFile(join(skillDirOf(dataDir, name), 'SKILL.md'), content, 'utf8')
        await upsertSkillEntry(dataDir, name, summary, 'local')
        refreshCatalog()
        return reply({ ok: true, name })
      }
      if (action === 'skillUpdateAll') {
        const store = await readStoreRaw(dataDir)
        const results = { updated: [], skipped: [], failed: [] }
        const entries = Object.entries(store?.skills ?? {})
        beginOp('update-all', `更新 ${entries.length} 个技能`, entries.length)
        try {
          for (const [name, entry] of entries) {
            tickOp(name)
            if (entry?.external === true) {
              results.skipped.push({ name, reason: '插件自带' })
              continue
            }
            const upstream = typeof entry?.sourceUrl === 'string' ? entry.sourceUrl : ''
            if (upstream === '') {
              results.skipped.push({ name, reason: '没有上游地址' })
              continue
            }
            try {
              const read = await readSkillSource(upstream, dataDir, name)
              const written = await storeSkillText(dataDir, { ...read, source: entry.source ?? 'update' })
              results.updated.push(written)
            } catch (error) {
              results.failed.push({ name, error: String(error) })
            }
          }
        } finally {
          endOp()
        }
        if (results.updated.length > 0) refreshCatalog()
        return reply({ ok: true, ...results })
      }
      if (action === 'skillUpdate') {
        const name = String(payload.name ?? '').trim()
        const store = await readStoreRaw(dataDir)
        const entry = store?.skills?.[name]
        if (entry === undefined) return reply({ ok: false, error: '没有这个技能' }, 404)
        if (entry.external === true) return reply({ ok: false, error: '插件自带的技能跟插件升级，不在这里更新' }, 400)
        const upstream = typeof entry.sourceUrl === 'string' ? entry.sourceUrl : ''
        if (upstream === '') return reply({ ok: false, error: '这条没有记录上游地址，先用「设置上游」填一个' }, 400)
        try {
          const read = await readSkillSource(upstream, dataDir, name)
          const written = await storeSkillText(dataDir, { ...read, source: entry.source ?? 'update' })
          refreshCatalog()
          return reply({ ok: true, name: written, upstream })
        } catch (error) {
          return reply({ ok: false, error: String(error) }, 502)
        }
      }
      if (action === 'skillSetSource') {
        const name = String(payload.name ?? '').trim()
        const upstream = normalizeSource(payload.url ?? '')
        const store = await readStoreRaw(dataDir)
        const entry = store?.skills?.[name]
        if (entry === undefined) return reply({ ok: false, error: '没有这个技能' }, 404)
        if (upstream === '') {
          delete entry.sourceUrl
          delete entry.sourceKind
        } else {
          entry.sourceUrl = upstream
          entry.sourceKind = /^https?:\/\//i.test(upstream)
            ? (isGitUrl(upstream) ? 'git' : 'url')
            : (isGitUrl(upstream) ? 'git' : 'path')
        }
        await writeStoreRaw(dataDir, store)
        return reply({ ok: true })
      }
      if (action === 'skillDelete') {
        const name = String(payload.name ?? '').trim()
        const store = await readStoreRaw(dataDir)
        const entry = store?.skills?.[name]
        if (entry?.external === true) return reply({ ok: false, error: '插件自带的技能不能删，请从插件侧处理' }, 400)
        await rm(skillDirOf(dataDir, name), { recursive: true, force: true })
        if (store?.skills !== undefined) {
          delete store.skills[name]
          await writeStoreRaw(dataDir, store)
        }
        try {
          const usagePath = join(dataDir, 'usage.json')
          const usage = JSON.parse(await readFile(usagePath, 'utf8'))
          if (usage?.skills !== undefined) delete usage.skills[name]
          await writeFile(usagePath, `${JSON.stringify(usage, null, 2)}\n`, 'utf8')
        } catch { /* usage 文件不存在就不用管 */ }
        refreshCatalog()
        return reply({ ok: true, name })
      }
      return reply({ error: 'unknown action' }, 400)
    } catch (error) {
      return reply({ ok: false, error: String(error) }, 500)
    }
  }
}

/** 系统提示里的工具目录（懒工具箱退场后由这里承担“告诉模型本机有什么”的职责）。 */
function readJsonSync(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')) } catch { return fallback }
}

function readToolchainsSync(dataDir) {
  const parsed = readJsonSync(join(dataDir, TOOLCHAINS_FILE), { toolchains: {} })
  const toolchains = {}
  for (const [key, entry] of Object.entries(parsed?.toolchains ?? {})) {
    const normalised = normaliseToolchain(entry, key)
    toolchains[normalised.id] = normalised
  }
  return { version: 2, toolchains }
}

function readSkillsSync(dataDir) {
  const store = readJsonSync(join(dataDir, 'store.json'), {})
  const disabled = new Set(store?.disabled?.skills ?? [])
  return Object.entries(store?.skills ?? {})
    .map(([id, entry]) => ({ id, disabled: disabled.has(id), summary: String(entry?.summary ?? '') }))
    .filter(skill => !skill.disabled)
}

function readMcpConfigSync(dataDir) {
  return readJsonSync(join(dataDir, 'mcp.json'), { servers: {} })?.servers ?? {}
}

function buildCatalogText({ dataDir, toolchains, skills, mcpNames }) {
  const lines = [
    '## 工具管家目录',
    `本机已登记 ${toolchains.length} 个工具链、${skills.length} 个 skill、${mcpNames.length} 个 MCP 服务。`,
    '',
    '- `toolchest` action=list：看完整清单（每条一句话用途）；action=load ids:[…] 取内容或注入工具；action=unload 撤掉。',
    '- id 形式：`skill:<名字>`、`toolchain:<id>`、`mcp:<服务>`。',
    '',
  ]
  if (toolchains.length > 0) {
    lines.push('工具链：')
    for (const item of toolchains) lines.push(`- \`${item.id}\` — ${item.version || '无版本'}（${item.root}）`)
  }
  if (skills.length > 0) {
    lines.push('', `skills（${skills.length}）已挂进原生 skill 目录，直接用 skill 工具按名字加载：${skills.map(skill => skill.id).join('、')}`)
  }
  if (mcpNames.length > 0) lines.push('', `MCP：${mcpNames.join('、')}`)
  lines.push('', `库目录：${dataDir}`)
  return lines.join('\n')
}

export function apply(ctx, config) {
  const dataDir = dataDirOf(config)
  ctx.logger?.info?.('toolchest: host ready, dataDir=%s, scanRoots=%s', dataDir, scanRootsOf(config).join(' ; '))
  const mcp = createMcpRuntime({ dataDirOf: () => dataDirOf(config), logger: ctx.logger })
  ctx.effect(() => () => { void mcp.closeAll() })

  // tokenMeter 是需要 inject 才能用的服务；抓到引用后用它给 skill 正文估 token，
  // 这样界面数字与本机上下文压力/压缩用的是同一套估计器。
  ctx.inject(['tokenMeter'], scoped => {
    tokenMeterRef = scoped.tokenMeter
    return () => { tokenMeterRef = undefined }
  })

  let catalogText = ''
  // 库内 skill 变化后通知原生 skill 注册表刷新目录（provider 在文件末尾注册）。
  let invalidateSkillsProvider
  const refreshCatalog = () => {
    try {
      const current = dataDirOf(config)
      const registry = readToolchainsSync(current)
      const skills = readSkillsSync(current)
      const mcpConfig = readMcpConfigSync(current)
      catalogText = buildCatalogText({
        dataDir: current,
        toolchains: Object.values(registry.toolchains).filter(item => item.enabled !== false),
        skills,
        mcpNames: Object.entries(mcpConfig).filter(([, entry]) => entry?.enabled !== false).map(([name]) => name),
      })
      invalidateSkillsProvider?.()
    } catch (error) {
      ctx.logger?.warn?.('toolchest: 目录提示生成失败 %s', String(error))
    }
  }
  // 文本走函数形式：扫描/登记后只换内容，不必重复注册 section（重复注册会抛错）。
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'toolchest:catalog',
    order: 3050,
    text: () => catalogText,
  }))
  refreshCatalog()

  ctx.effect(() => ctx.tools.register(buildTool(ctx, () => config, mcp, refreshCatalog)))

  // 会话附件归档：用户消息带附件（图片/文件）时，把内容寻址的对象复制一份到
  // <cwd>/<session-id>/attachments/，让会话文件夹自包含，不依赖全局附件库。
  ctx.effect(() => ctx.on('session/event', (session, event) => {
    if (event?.type !== 'user/message') return
    const items = event?.data?.content
    if (!Array.isArray(items)) return
    const attachments = items
      .filter(item => item?.type === 'image' || item?.type === 'file')
      .map(item => item.attachment)
      .filter(attachment => typeof attachment?.attachmentId === 'string' && attachment.attachmentId !== '')
    if (attachments.length === 0) return
    const sessionId = typeof session?.id === 'string' ? session.id : session?.header?.id
    const cwd = session?.header?.cwd
    if (typeof sessionId !== 'string' || sessionId === '' || typeof cwd !== 'string' || cwd === '') return
    const dshHome = process.env.DSH_HOME ?? join(homedir(), '.dsh')
    const target = join(cwd, sessionId, 'attachments')
    void (async () => {
      for (const attachment of attachments) {
        const hex = String(attachment.attachmentId).replace(/^sha256:/, '').toLowerCase()
        if (!/^[0-9a-f]{8,128}$/.test(hex)) continue
        const source = join(dshHome, 'attachments', 'v1', 'objects', hex.slice(0, 2), hex)
        if (!existsSync(source)) continue
        const rawName = typeof attachment.name === 'string' && attachment.name.trim() !== ''
          ? attachment.name.trim()
          : `${hex.slice(0, 12)}${extensionOf(attachment.mediaType)}`
        const name = safeFileName(rawName)
        const destination = join(target, name)
        if (existsSync(destination)) continue
        await mkdir(target, { recursive: true })
        await cp(source, destination)
        ctx.logger?.debug?.('toolchest: 附件已归档 %s', destination)
      }
    })().catch(error => ctx.logger?.warn?.('toolchest: 附件归档失败 %s', String(error)))
  }), 'toolchest: session attachment archive')

  // 把库里的 skill 挂进宿主原生 skill 注册表：模型可以直接用 `skill` 工具按名字加载，
  // 不必先 `toolchest load`。只在宿主提供 skills 服务时生效；不碰 dsh-mode-skills 的根目录。
  ctx.inject(['skills'], scoped => {
    const dispose = scoped.skills.registerProvider(control => {
      invalidateSkillsProvider = control.invalidate
      const readCandidate = async (dataDir, name, entry) => {
        const file = join(skillDirOf(dataDir, name), 'SKILL.md')
        let text
        try {
          text = await readFile(file, 'utf8')
        } catch {
          return undefined
        }
        const meta = frontmatterOf(text)
        return {
          displayName: typeof meta.name === 'string' && meta.name.trim() !== '' ? meta.name.trim() : name,
          description: typeof meta.description === 'string' && meta.description.trim() !== ''
            ? meta.description.trim()
            : (typeof entry?.summary === 'string' ? entry.summary : name),
          file,
        }
      }
      return {
        name: 'toolchest',
        async list(options) {
          const current = dataDirOf(config)
          const store = await readStoreRaw(current).catch(() => undefined)
          const candidates = []
          for (const [name, entry] of Object.entries(store?.skills ?? {})) {
            if (entry?.disabled === true) continue
            options?.signal?.throwIfAborted?.()
            const read = await readCandidate(current, name, entry)
            if (read === undefined) continue
            candidates.push({
              name: read.displayName,
              description: read.description.slice(0, 400),
              invocation: { modelInvocable: true, userInvocable: true },
              source: 'toolchest',
              provider: 'toolchest',
              rank: 250,
              locator: { path: read.file },
            })
          }
          return candidates
        },
        async get(candidate) {
          const file = candidate?.locator?.path
          if (typeof file !== 'string' || file === '') return undefined
          let text
          try {
            text = await readFile(file, 'utf8')
          } catch {
            return undefined
          }
          const meta = frontmatterOf(text)
          const body = text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
          return {
            name: typeof meta.name === 'string' && meta.name.trim() !== '' ? meta.name.trim() : candidate.name,
            description: typeof meta.description === 'string' && meta.description.trim() !== ''
              ? meta.description.trim()
              : candidate.description,
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'toolchest',
            provider: 'toolchest',
            resourceBase: { kind: 'directory', path: dirname(file) },
            path: file,
            content: body,
          }
        },
      }
    }, 'toolchest: skills provider')
    refreshCatalog()
    return () => {
      invalidateSkillsProvider = undefined
      dispose()
    }
  })

  const webServer = ctx.get('webServer')
  if (webServer !== undefined) {
    ctx.effect(() => webServer.register({ kind: 'prefix', path: '/toolchest/api', resource: apiHandler(ctx, () => config, mcp, refreshCatalog) }))
    ctx.effect(() => webServer.register({ kind: 'exact', path: '/toolchest/api/post', handler: postHandler(() => config, refreshCatalog) }))
  }
}
