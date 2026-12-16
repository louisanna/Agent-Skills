/**
 * MCP 运行时：库读写 + 按会话注入（迁移自 dsh-lazy-toolbox 的 MIT 实现，见 mcp/NOTICE.md）。
 *
 * 配置落在 <dataDir>/mcp.json：
 *   { version: 1, servers: { <name>: { name, transport, command, args, env, cwd, url, headers, enabled } } }
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { McpManager, buildMcpToolDefinition, publicToolName } from './mcp/mcp.js'

const MCP_FILE = 'mcp.json'

export async function readMcpConfig(dataDir) {
  try {
    const parsed = JSON.parse(await readFile(join(dataDir, MCP_FILE), 'utf8'))
    const servers = parsed?.servers ?? {}
    return servers
  } catch {
    return {}
  }
}

export async function writeMcpConfig(dataDir, servers) {
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(dataDir, MCP_FILE), `${JSON.stringify({ version: 1, servers }, null, 2)}\n`, 'utf8')
}

/** 一个进程内共享的 MCP 管理器，按会话注入/卸载工具。 */
export function createMcpRuntime({ dataDirOf, logger }) {
  let servers = {}
  let loadedFor = ''
  const manager = new McpManager({
    store: { getServer: name => servers[name] },
    logger,
    idleMs: 60000,
    log: null,
  })
  const sessions = new WeakMap()

  async function ensure() {
    const dataDir = dataDirOf()
    if (dataDir !== loadedFor) {
      servers = await readMcpConfig(dataDir)
      loadedFor = dataDir
    }
    return servers
  }

  function registryOf(agent) {
    let map = sessions.get(agent)
    if (map === undefined) {
      map = new Map()
      sessions.set(agent, map)
    }
    return map
  }

  /** 连接并列出工具（不注入）。 */
  async function probe(name, signal) {
    await ensure()
    const tools = await manager.listTools(name, signal)
    return tools.map(tool => ({ name: tool.name, publicName: publicToolName(name, tool.name), summary: tool.description ?? '' }))
  }

  /** 把某个 MCP 服务的工具注入当前会话作用域。 */
  async function load(agent, name, signal) {
    const all = await ensure()
    const config = all[name]
    if (config === undefined) throw new Error(`MCP 服务 "${name}" 未登记`)
    if (config.enabled === false) throw new Error(`MCP 服务 "${name}" 已禁用`)
    if (agent === undefined) throw new Error('没有会话作用域，无法注入 MCP 工具')
    const map = registryOf(agent)
    const existing = map.get(name)
    if (existing !== undefined) return { already: true, tools: existing.names }
    const tools = await manager.listTools(name, signal)
    const scope = agent.ctx
    const disposers = tools.map(tool => scope.tools.register(buildMcpToolDefinition({ manager, serverName: name, tool })))
    manager.retain(name)
    map.set(name, { disposers, names: tools.map(tool => publicToolName(name, tool.name)) })
    return { already: false, tools: tools.map(tool => publicToolName(name, tool.name)) }
  }

  /** 撤掉本会话注入的工具。 */
  async function unload(agent, name) {
    const map = agent === undefined ? undefined : sessions.get(agent)
    const entry = map?.get?.(name)
    if (entry === undefined) return false
    for (const dispose of entry.disposers) {
      try { dispose() } catch { /* ignore */ }
    }
    map.delete(name)
    manager.release(name)
    return true
  }

  /** 进程退出或插件卸载时清理所有连接。 */
  async function closeAll() {
    await manager.closeAll()
  }

  return { probe, load, unload, closeAll, manager }
}
