/**
 * 工具管家（dsh-toolchest）client 半区。
 *
 * 样式参考 dsh-mode-skills 的 Skill 管理页：头部 + 工具条 + 页签 + 卡表（可展开行）+ 页脚，
 * 设置收进抽屉。数据来自 host 的 /toolchest/api。
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-agent-kit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useMemo } = React

    const PANEL_ID = 'toolchest'
    const API = '/toolchest/api'
    const VERSION = '0.2.0'
    // 页面主体收成一条居中的窄栏，宽屏下不再把每一行拉满。
    const COLUMN = { width: '100%', maxWidth: '980px', margin: '0 auto', boxSizing: 'border-box' }

    const S = {
      page: {
        display: 'flex', flexDirection: 'column', height: '100%', boxSizing: 'border-box',
        background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)',
        fontSize: 'var(--dsh-content-font-size, 14px)', overflow: 'hidden', position: 'relative',
      },
      head: { display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 16px 4px', ...COLUMN },
      headText: { marginRight: 'auto', minWidth: 0 },
      titleRow: { display: 'flex', alignItems: 'center', gap: '8px' },
      title: { fontSize: '1.25em', fontWeight: 600, lineHeight: 1.2 },
      pill: {
        fontSize: '0.72em', padding: '1px 7px', borderRadius: '9px',
        border: '1px solid var(--dsw-alias-hairline)', color: 'var(--dsw-alias-label-secondary)',
      },
      sub: { color: 'var(--dsw-alias-label-secondary)', marginTop: '3px', fontSize: '0.86em' },
      actionBar: {
        display: 'flex', alignItems: 'center', gap: '8px', padding: '2px 0 8px',
      },
      actionText: { color: 'var(--dsw-alias-label-secondary)', fontSize: '0.84em', marginRight: 'auto' },
      formCard: {
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))',
        borderRadius: '10px', padding: '10px 12px', marginBottom: '8px',
        display: 'flex', flexDirection: 'column', gap: '8px',
      },
      menuWrap: { position: 'relative', flex: 'none' },
      iconBtn: {
        border: '1px solid transparent', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
        borderRadius: '6px', width: '26px', height: '26px', cursor: 'pointer', fontSize: '1em', lineHeight: 1,
        padding: 0,
      },
      menu: {
        position: 'absolute', right: 0, top: '28px', zIndex: 10, minWidth: '150px',
        background: 'var(--dsw-alias-bg-layer-1)', border: '1px solid var(--dsw-alias-hairline)',
        borderRadius: '8px', padding: '4px', display: 'flex', flexDirection: 'column',
        boxShadow: '0 10px 26px rgba(0,0,0,0.16)',
      },
      menuItem: {
        border: 'none', background: 'transparent', color: 'inherit', textAlign: 'left',
        padding: '6px 10px', borderRadius: '6px', cursor: 'pointer', fontSize: '0.88em', whiteSpace: 'nowrap',
      },
      subLine: {
        marginTop: '2px', marginLeft: '26px', color: 'var(--dsw-alias-label-secondary)',
        fontSize: '0.82em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      panel: {
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))',
        borderRadius: '10px', padding: '10px 12px', marginBottom: '8px',
      },
      btn: {
        border: '1px solid var(--dsw-alias-hairline)', background: 'transparent', color: 'inherit',
        borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', fontSize: '0.9em', whiteSpace: 'nowrap',
      },
      btnPrimary: {
        border: '1px solid var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-label-primary)',
        color: 'var(--dsw-alias-bg-layer-1)', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer',
        fontSize: '0.9em', whiteSpace: 'nowrap',
      },
      toolbar: { display: 'flex', gap: '8px', alignItems: 'center', padding: '8px 16px', ...COLUMN },
      input: {
        flex: 1, minWidth: 0, border: '1px solid var(--dsw-alias-hairline)',
        background: 'var(--dsw-alias-bg-layer-1)', color: 'inherit',
        borderRadius: '8px', padding: '7px 10px', fontSize: '0.92em', fontFamily: 'inherit',
      },
      select: {
        border: '1px solid var(--dsw-alias-hairline)', background: 'var(--dsw-alias-bg-layer-1)',
        color: 'inherit', borderRadius: '8px', padding: '7px 8px', fontSize: '0.9em', fontFamily: 'inherit',
      },
      count: { color: 'var(--dsw-alias-label-secondary)', fontSize: '0.85em', whiteSpace: 'nowrap' },
      // 可编辑/可添加的入口统一套一个看得见的方框（hairline 在浅色主题下几乎不可见）。
      fieldBox: {
        display: 'flex', gap: '6px', alignItems: 'center',
        border: '1px solid rgba(127,127,127,0.45)', borderRadius: '8px',
        padding: '3px 4px', background: 'var(--dsw-alias-bg-layer-1)',
      },
      fieldInput: {
        flex: 1, minWidth: 0, border: 'none', background: 'transparent', color: 'inherit',
        padding: '5px 6px', fontSize: '0.92em', fontFamily: 'inherit', outline: 'none',
      },
      progressCard: {
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))',
        borderRadius: '10px', padding: '8px 12px', marginBottom: '8px',
        display: 'flex', flexDirection: 'column', gap: '6px',
      },
      progressTrack: {
        height: '6px', borderRadius: '3px', overflow: 'hidden',
        background: 'var(--dsw-alias-bg-layer-3, rgba(127,127,127,0.16))',
      },
      progressFill: {
        height: '100%', borderRadius: '3px',
        background: 'var(--dsw-alias-state-business-primary)', transition: 'width .2s ease',
      },
      tabs: { display: 'flex', gap: '2px', padding: '0 16px', borderBottom: '1px solid var(--dsw-alias-hairline)', ...COLUMN },
      body: { flex: 1, overflow: 'auto', padding: '10px 16px 14px', ...COLUMN },
      cards: { display: 'flex', flexDirection: 'column', gap: '6px' },
      card: {
        background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.06))',
        borderRadius: '10px', padding: '6px 10px',
      },
      cardHead: { display: 'flex', alignItems: 'center', gap: '8px', minHeight: '26px' },
      chevron: {
        border: 'none', background: 'transparent', color: 'var(--dsw-alias-label-secondary)',
        cursor: 'pointer', width: '18px', padding: 0, fontSize: '0.8em',
      },
      name: { fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '44%', flex: 'none' },
      badge: {
        fontSize: '0.72em', padding: '1px 7px', borderRadius: '9px', whiteSpace: 'nowrap',
        background: 'var(--dsw-alias-bg-layer-3, rgba(127,127,127,0.16))',
        color: 'var(--dsw-alias-label-secondary)',
      },
      ver: { fontSize: '0.82em', color: 'var(--dsw-alias-state-business-primary)', whiteSpace: 'nowrap' },
      path: {
        color: 'var(--dsw-alias-label-secondary)', fontSize: '0.84em',
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      },
      cost: { color: 'var(--dsw-alias-label-secondary)', fontSize: '0.82em', whiteSpace: 'nowrap', textAlign: 'right' },
      detail: {
        marginTop: '6px', paddingTop: '6px', borderTop: '1px solid var(--dsw-alias-hairline)',
        color: 'var(--dsw-alias-label-secondary)', fontSize: '0.84em', lineHeight: '1.8', wordBreak: 'break-all',
      },
      foot: {
        display: 'flex', gap: '12px', alignItems: 'center', padding: '8px 16px',
        borderTop: '1px solid var(--dsw-alias-hairline)', color: 'var(--dsw-alias-label-secondary)', fontSize: '0.82em', ...COLUMN,
      },
      drawer: {
        position: 'absolute', top: 0, right: 0, bottom: 0, width: '380px', maxWidth: '92%',
        background: 'var(--dsw-alias-bg-layer-1)', borderLeft: '1px solid var(--dsw-alias-hairline)',
        boxShadow: '-12px 0 30px rgba(0,0,0,0.12)', padding: '14px 16px', overflow: 'auto',
        display: 'flex', flexDirection: 'column', gap: '10px', zIndex: 5,
      },
      group: { fontSize: '0.82em', color: 'var(--dsw-alias-label-secondary)', marginTop: '6px' },
      row: { display: 'flex', gap: '8px', alignItems: 'center' },
      backdrop: { position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.18)', zIndex: 4 },
      empty: { padding: '26px 8px', textAlign: 'center', color: 'var(--dsw-alias-label-secondary)' },
      err: { color: 'var(--dsw-alias-state-warn-primary)', fontSize: '0.86em' },
    }

    function Switch({ on, onChange, disabled }) {
      return h('button', {
        role: 'switch', 'aria-checked': on ? 'true' : 'false', disabled,
        onClick: event => { event.stopPropagation(); onChange(!on) },
        style: {
          width: '34px', height: '18px', borderRadius: '9px', border: 'none', padding: 0, flex: 'none',
          cursor: disabled ? 'default' : 'pointer', position: 'relative',
          background: on ? 'var(--dsw-alias-state-business-primary)' : 'var(--dsw-alias-hairline)',
        },
      }, h('span', {
        style: {
          position: 'absolute', top: '2px', left: on ? '18px' : '2px', width: '14px', height: '14px',
          borderRadius: '50%', background: '#fff', transition: 'left .15s ease',
        },
      }))
    }

    function Tab({ label, count, active, onClick }) {
      return h('button', {
        onClick,
        style: {
          display: 'flex', alignItems: 'center', gap: '6px',
          background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit',
          padding: '8px 12px', fontSize: '0.92em', opacity: active ? 1 : 0.6,
          fontWeight: active ? 600 : 400,
          borderBottom: active ? '2px solid var(--dsw-alias-label-primary)' : '2px solid transparent',
        },
      },
        label,
        count === undefined ? null : h('span', { style: S.badge }, String(count)),
      )
    }

    function Card({ open, onToggle, head, detail }) {
      return h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('button', { style: S.chevron, onClick: onToggle, title: open ? '收起' : '展开' }, open ? '▾' : '▸'),
          head,
        ),
        open && detail !== undefined ? h('div', { style: S.detail }, detail) : null,
      )
    }

    async function fetchJson(url) {
      const res = await fetch(url)
      const text = await res.text()
      let value
      try { value = JSON.parse(text) } catch { value = { error: text.slice(0, 200) } }
      if (!res.ok) throw new Error(value?.error ?? `HTTP ${res.status}`)
      return value
    }

    const fmtBytes = bytes => bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
    const fmtTokens = tokens => tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)

    async function postJson(action, payload) {
      const res = await fetch(`${API}/post?action=${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const text = await res.text()
      let value
      try { value = JSON.parse(text) } catch { value = { error: text.slice(0, 200) } }
      if (!res.ok) throw new Error(value?.error ?? `HTTP ${res.status}`)
      return value
    }

    function SkillForm({ create, busy }) {
      const [name, setName] = useState('')
      const [summary, setSummary] = useState('')
      return h('div', { style: { ...S.panel, display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '8px' } },
        h('div', { style: { fontSize: '0.95em', fontWeight: 600 } }, '新建技能（从零写）'),
        h('div', { style: S.fieldBox },
          h('input', { style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '技能名：小写字母 / 数字 / 连字符，如 my-skill', value: name, onChange: e => setName(e.target.value) }),
        ),
        h('div', { style: S.fieldBox },
          h('input', { style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '一句话用途（会写进 SKILL.md 的 description）', value: summary, onChange: e => setSummary(e.target.value) }),
        ),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('span', { style: { ...S.path, flex: 1, fontWeight: 400 } }, '建好后到该行 ⋯ → 编辑正文，填写 SKILL.md'),
          h('button', {
            style: S.btnPrimary, disabled: busy || name.trim() === '' || summary.trim() === '',
            onClick: () => { void create(name.trim(), summary.trim()); setName(''); setSummary('') },
          }, '新建'),
        ),
        h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '它只建空壳（SKILL.md + 登记）；已有技能请用下面的「导入 / 收编」，两者等价于同一个库里的两种来源。'),
      )
    }

    function SkillImport({ importSkill, adoptSkills, busy }) {
      const [source, setSource] = useState('')
      return h('div', { style: { ...S.panel, display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '8px' } },
        h('div', { style: { fontSize: '0.95em', fontWeight: 600 } }, '导入 / 收编'),
        h('div', { style: S.fieldBox },
          h('input', {
            style: S.fieldInput, 'data-toolchest-field': '1',
            placeholder: '目录 / SKILL.md / .zip / https 地址 / github:owner/repo', value: source,
            onChange: e => setSource(e.target.value),
          }),
          h('button', {
            style: S.btnPrimary, disabled: busy || source.trim() === '',
            onClick: () => { void importSkill(source.trim()); setSource('') },
          }, '导入'),
        ),
        h('div', { style: S.row },
          h('button', { style: S.btn, disabled: busy, onClick: () => { void adoptSkills(false) } }, '收编 DSH 技能'),
          h('button', { style: S.btn, disabled: busy, onClick: () => { void adoptSkills(true) } }, '收编并删原目录'),
        ),
        h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '导入支持本地目录、SKILL.md、.zip 与仓库地址；收编会把 $DSH_HOME/skills 与 ~/.agents/skills 里的 skill 整目录搬进库（含 references / scripts）。'),
      )
    }

    function Editor({ editing, content, setContent, onClose, onSave, busy }) {
      if (editing === null) return null
      return h('div', { style: S.drawer },
        h('div', { style: S.row },
          h('div', { style: { ...S.title, fontSize: '1.1em', marginRight: 'auto' } }, `编辑 skill:${editing.name}`),
          h('button', { style: S.btnPrimary, disabled: busy, onClick: () => onSave(content) }, '保存'),
          h('button', { style: S.btn, onClick: onClose }, '关闭'),
        ),
        h('textarea', {
          style: {
            flex: 1, width: '100%', boxSizing: 'border-box', resize: 'none', fontFamily: 'ui-monospace, monospace',
            fontSize: '0.85em', lineHeight: 1.6, border: '1px solid var(--dsw-alias-hairline)',
            borderRadius: '8px', padding: '8px', background: 'var(--dsw-alias-bg-layer-1)', color: 'inherit',
          },
          value: content,
          onChange: e => setContent(e.target.value),
        }),
      )
    }

    function McpForm({ act, busy }) {
      const [name, setName] = useState('')
      const [command, setCommand] = useState('')
      const [args, setArgs] = useState('[]')
      return h('div', { style: { ...S.panel, display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '8px' } },
        h('div', { style: { fontSize: '0.95em', fontWeight: 600 } }, '新增 MCP 服务'),
        h('div', { style: S.fieldBox },
          h('input', { style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '服务名，如 filesystem', value: name, onChange: e => setName(e.target.value) }),
        ),
        h('div', { style: S.fieldBox },
          h('input', { style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '命令，如 npx', value: command, onChange: e => setCommand(e.target.value) }),
        ),
        h('div', { style: S.fieldBox },
          h('input', { style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '参数 JSON，如 ["-y","@modelcontextprotocol/server-filesystem","E:\\data"]', value: args, onChange: e => setArgs(e.target.value) }),
        ),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
          h('span', { style: { ...S.path, flex: 1, fontWeight: 400 } }, 'stdio 走命令 + 参数；登记后行内「测试」连接'),
          h('button', {
            style: S.btnPrimary, disabled: busy || name.trim() === '' || command.trim() === '',
            onClick: () => {
              void act(`action=addMcp&name=${encodeURIComponent(name.trim())}&command=${encodeURIComponent(command.trim())}&args=${encodeURIComponent(args)}`, `已登记 MCP：${name}`)
              setName(''); setCommand(''); setArgs('[]')
            },
          }, '添加'),
        ),
      )
    }

    function Home() {
      const [data, setData] = useState(null)
      const [busy, setBusy] = useState(false)
      const [note, setNote] = useState('')
      const [tab, setTab] = useState('toolchains')
      const [query, setQuery] = useState('')
      const [sort, setSort] = useState('name')
      const [openIds, setOpenIds] = useState({})
      const [drawer, setDrawer] = useState(false)
      const [edit, setEdit] = useState(null)
      const [remoteIds, setRemoteIds] = useState(null)
      const [upstream, setUpstream] = useState(null)
      const [usage, setUsage] = useState(null)
      const [menuFor, setMenuFor] = useState(null)
      const [formOpen, setFormOpen] = useState(false)
      const [op, setOp] = useState(null)

      useEffect(() => {
        if (!busy) { setOp(null); return }
        let cancelled = false
        const read = async () => {
          try {
            const next = await fetchJson(`${API}?action=progress`)
            if (!cancelled) setOp(next)
          } catch { /* 进度读不到就不显示 */ }
        }
        void read()
        const timer = setInterval(() => { void read() }, 700)
        return () => { cancelled = true; clearInterval(timer) }
      }, [busy])

      useEffect(() => {
        if (menuFor === null) return
        const close = () => setMenuFor(null)
        document.addEventListener('click', close)
        return () => document.removeEventListener('click', close)
      }, [menuFor])

      useEffect(() => {
        const text = query.trim()
        if (text.length < 2) { setRemoteIds(null); return }
        const timer = setTimeout(() => {
          void (async () => {
            try {
              const result = await fetchJson(`${API}?action=search&q=${encodeURIComponent(text)}`)
              setRemoteIds(new Set(result.ids))
            } catch { setRemoteIds(null) }
          })()
        }, 300)
        return () => clearTimeout(timer)
      }, [query])

      const load = useCallback(async () => {
        setBusy(true)
        try { setData(await fetchJson(API)) } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [])

      useEffect(() => { void load() }, [load])

      const act = useCallback(async (query2, okText) => {
        setBusy(true); setNote('')
        try {
          const result = await fetchJson(`${API}?${query2}`)
          await load()
          setNote(typeof okText === 'function' ? okText(result) : okText)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const toggle = useCallback((kind, id, enabled) =>
        act(`action=setEnabled&kind=${kind}&id=${encodeURIComponent(id)}&enabled=${enabled}`, `${id} 已${enabled ? '启用' : '停用'}`), [act])

      const copy = useCallback(async text => {
        try { await navigator.clipboard.writeText(text); setNote(`已复制：${text}`) } catch { setNote(text) }
      }, [])

      const createSkill = useCallback(async (name, summary) => {
        setBusy(true); setNote('')
        try {
          await postJson('skillCreate', { name, summary })
          await load()
          setNote(`已新建 skill:${name}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const importSkill = useCallback(async source => {
        setBusy(true); setNote('')
        try {
          const remote = /^(https?:\/\/|github:|gh:)/i.test(source)
          const result = await fetchJson(`${API}?action=skillImport&${remote ? 'url' : 'path'}=${encodeURIComponent(source)}`)
          await load()
          setNote(`已导入 skill:${result.name}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const adoptSkills = useCallback(async move => {
        const ok = window.confirm(move
          ? '把 DSH 技能目录里的 skill 整目录搬进库，并删除原目录？\n（之后 $DSH_HOME/skills 与 ~/.agents/skills 里不再有这些技能）'
          : '把 DSH 技能目录里的 skill 整目录复制进库？原目录保留。')
        if (!ok) return
        setBusy(true); setNote('')
        try {
          const result = await fetchJson(`${API}?action=adopt&overwrite=1${move ? '&move=1' : ''}`)
          await load()
          const added = result.adopted?.length ?? 0
          const skipped = result.skipped?.length ?? 0
          setNote(`已收编 ${added} 个${skipped > 0 ? `，跳过 ${skipped} 个` : ''}${move ? '（原目录已删除）' : '（原目录保留）'}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const findUpstream = useCallback(async name => {
        setUpstream({ name, loading: true, candidates: [] })
        try {
          const result = await fetchJson(`${API}?action=findUpstream&name=${encodeURIComponent(name)}`)
          setUpstream({ name, loading: false, candidates: result.candidates ?? [] })
        } catch (error) {
          setNote(String(error))
          setUpstream({ name, loading: false, candidates: [], error: String(error) })
        }
      }, [])

      const applyUpstream = useCallback(async (name, url) => {
        setBusy(true); setNote('')
        try {
          await postJson('skillSetSource', { name, url })
          const check = await fetchJson(`${API}?action=upstreamCheck&name=${encodeURIComponent(name)}`).catch(() => null)
          await load()
          setUpstream(null)
          setNote(check?.ok ? `已记录上游并验证通过（${check.chars} 字符）` : `已记录上游：${url}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const checkUpstream = useCallback(async name => {
        setBusy(true); setNote('')
        try {
          const result = await fetchJson(`${API}?action=upstreamCheck&name=${encodeURIComponent(name)}`)
          setNote(`上游可用：${result.chars} 字符，来源 ${result.upstream}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [])

      const runBackup = useCallback(async label => {
        setBusy(true); setNote('')
        try {
          const result = await postJson('backup', { label })
          await load()
          setNote(`已备份到 ${result.dir}（${(result.totalBytes / 1048576).toFixed(1)} MB，${result.totalFiles} 个文件）`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const moveToolchain = useCallback(async (id, purge) => {        const ok = window.confirm(purge
          ? `把 ${id} 复制到库内 toolchains/ 并删除原目录？\n（工具链可能较大，复制需要时间）`
          : `把 ${id} 复制到库内 toolchains/（保留原目录）？\n（工具链可能较大，复制需要时间）`)
        if (!ok) return
        setBusy(true); setNote('')
        try {
          const result = await fetchJson(`${API}?action=toolchainMove&id=${encodeURIComponent(id)}&deleteSource=${purge}`)
          await load()
          setNote(`已迁入 ${result.to}${result.deletedSource ? '（原目录已删除）' : '（原目录保留）'}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const loadUsage = useCallback(async days => {
        setUsage(current => ({ days, rows: current?.rows ?? [], loading: true }))
        try {
          const result = await fetchJson(`${API}?action=usage&days=${days}`)
          setUsage({ days, rows: result.rows ?? [], loading: false })
        } catch (error) {
          setUsage({ days, rows: [], loading: false, error: String(error) })
        }
      }, [])

      const updateAll = useCallback(async () => {
        const targets = (data?.skills ?? []).filter(skill => skill.editable !== false && skill.sourceUrl)
        if (targets.length === 0) { setNote('没有可更新的技能：现有技能都没有记录上游地址'); return }
        if (!window.confirm(`更新 ${targets.length} 个有上游的 skill？`)) return
        setBusy(true); setNote('')
        try {
          const result = await postJson('skillUpdateAll', {})
          await load()
          setNote(`全部更新：成功 ${result.updated.length}，跳过 ${result.skipped.length}，失败 ${result.failed.length}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [data, load])

      const updateSkill = useCallback(async name => {
        setBusy(true); setNote('')
        try {
          const result = await postJson('skillUpdate', { name })
          await load()
          setNote(`已从上游更新 skill:${result.name}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const setSource = useCallback(async (name, current) => {
        const url = window.prompt(`给 skill:${name} 设置上游地址（留空清除）`, current ?? '')
        if (url === null) return
        setBusy(true); setNote('')
        try {
          await postJson('skillSetSource', { name, url: url.trim() })
          await load()
          setNote(url.trim() === '' ? '已清除上游地址' : '已记录上游地址')
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const deleteSkill = useCallback(async name => {        setBusy(true); setNote('')
        try {
          await postJson('skillDelete', { name })
          await load()
          setNote(`已删除 skill:${name}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [load])

      const openEditor = useCallback(async name => {
        setBusy(true); setNote('')
        try {
          const result = await fetchJson(`${API}?action=skillRead&name=${encodeURIComponent(name)}`)
          setEdit({ name, content: result.content })
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [])

      const saveEditor = useCallback(async () => {        if (edit === null) return
        setBusy(true); setNote('')
        try {
          await postJson('skillWrite', { name: edit.name, content: edit.content })
          setEdit(null)
          await load()
          setNote(`已保存 skill:${edit.name}`)
        } catch (error) { setNote(String(error)) } finally { setBusy(false) }
      }, [edit, load])

      const rows = useMemo(() => {
        const all = []
        if (data !== null) {
          for (const item of data.toolchains) {
            all.push({
              key: `toolchain:${item.id}`, kind: 'toolchain', id: item.id, name: item.name ?? item.id,
              type: '工具链', badge: (item.kind ?? '').toUpperCase(), version: item.version || '—',
              path: item.root ?? '', enabled: item.enabled !== false,
              cost: 0, detail: [item.label, item.root, ...Object.entries(item.env ?? {}).map(([k, v]) => `${k}=${v}`)].join('\n'),
            })
          }
          for (const item of data.skills) {
            all.push({
              key: `skill:${item.id}`, kind: 'skill', id: item.id, name: item.id,
              type: 'Skill', badge: item.plugin ? `插件 ${item.plugin}` : (item.external ? '外部' : '库'),
              version: '—', path: item.summary ?? '', enabled: item.enabled !== false,
              cost: item.tokens ?? 0, costText: `≈ ${item.tokens ?? 0}`, bytes: item.bytes ?? 0,
              meterTokens: item.meterTokens ?? 0,
              editable: item.editable !== false, loads: item.loads ?? 0, lastAt: item.lastAt ?? null,
              sourceUrl: item.sourceUrl ?? null,
              detail: [
                item.summary ?? '',
                item.bytes ? `正文 ${fmtBytes(item.bytes)} · 约 ${item.tokens} token（CJK 加权，${item.chars} 字符）${item.meterTokens ? ` · 宿主固定密度估计 ${item.meterTokens}` : ''}` : '',
                `载入 ${item.loads ?? 0} 次${item.lastAt ? ` · 最近 ${new Date(item.lastAt).toLocaleString()}` : ''}`,
                `上游：${item.sourceUrl ?? '未记录（可用「设置上游」补一个）'}`,
              ].filter(Boolean).join('\n'),
            })
          }
          for (const item of data.mcp) {
            all.push({
              key: `mcp:${item.name}`, kind: 'mcp', id: item.name, name: item.name,
              type: 'MCP', badge: item.transport, version: '—',
              path: item.transport === 'streamable-http' ? item.url : `${item.command} ${(item.args ?? []).join(' ')}`.trim(),
              enabled: item.enabled !== false, cost: null,
              detail: `载入命令：toolchest load ids:["mcp:${item.name}"]`,
            })
          }
        }
        const q = query.trim().toLowerCase()
        const filtered = q === ''
          ? all
          : all.filter(row => `${row.name} ${row.path} ${row.type} ${row.badge} ${row.sourceUrl ?? ''}`.toLowerCase().includes(q)
            || (row.kind === 'skill' && remoteIds !== null && remoteIds.has(row.id)))
        const byName = (a, b) => a.name.localeCompare(b.name)
        if (sort === 'name') filtered.sort(byName)
        if (sort === 'type') filtered.sort((a, b) => a.type.localeCompare(b.type) || byName(a, b))
        if (sort === 'version') filtered.sort((a, b) => String(b.version).localeCompare(String(a.version)) || byName(a, b))
        return filtered
      }, [data, query, sort, remoteIds])

      // 页签 id 是复数，行的 kind 是单数：这里显式映射，别用 tab 直接比 kind。
      const KIND_BY_TAB = { toolchains: 'toolchain', skills: 'skill', mcp: 'mcp' }
      const visible = rows.filter(row => row.kind === (KIND_BY_TAB[tab] ?? tab))
      const counts = {
        toolchains: (data?.toolchains ?? []).length,
        skills: (data?.skills ?? []).length,
        mcp: (data?.mcp ?? []).length,
      }

      const toggleOpen = id => setOpenIds(prev => ({ ...prev, [id]: !prev[id] }))

      return h('div', { style: S.page },
        h('div', { style: S.head },
          h('div', { style: S.headText },
            h('div', { style: S.titleRow },
              h(ToolchestIcon, { size: 18 }),
              h('div', { style: S.title }, '工具管家'),
              h('span', { style: S.pill }, '本机'),
            ),
            h('div', { style: S.sub }, `${counts.toolchains} 工具链 · ${counts.skills} Skills · ${counts.mcp} MCP · 默认不占上下文，按需载入`),
          ),
          h('button', { style: S.btn, disabled: busy, onClick: () => act('action=scan', r => `扫描完成：识别到 ${r.found.length} 个工具链`) }, '扫描'),
          h('button', { style: S.btn, onClick: () => setDrawer(true) }, '设置'),
          h('button', { style: S.btn, onClick: load, disabled: busy }, '刷新'),
        ),

        h('div', { style: S.toolbar },
          h('input', {
            style: S.input, placeholder: '搜索名称 / 描述 / 正文关键词', value: query,
            onChange: event => setQuery(event.target.value),
          }),
          h('select', { style: S.select, value: sort, onChange: event => setSort(event.target.value) },
            h('option', { value: 'name' }, '按名称'),
            h('option', { value: 'type' }, '按类型'),
            h('option', { value: 'version' }, '按版本'),
          ),
          h('span', { style: S.count }, `${visible.length} 项`),
        ),

        h('div', { style: S.tabs },
          h(Tab, { label: '工具链', count: counts.toolchains, active: tab === 'toolchains', onClick: () => setTab('toolchains') }),
          h(Tab, { label: 'Skills', count: counts.skills, active: tab === 'skills', onClick: () => setTab('skills') }),
          h(Tab, { label: 'MCP', count: counts.mcp, active: tab === 'mcp', onClick: () => setTab('mcp') }),
        ),

        h('div', { style: S.body },
          note !== '' ? h('div', { style: { ...S.err, padding: '0 0 8px' } }, note) : null,

          op !== null && op.active === true ? h('div', { style: S.progressCard },
            h('div', { style: S.row },
              h('span', { style: { fontWeight: 600, fontSize: '0.92em' } }, op.label || '处理中…'),
              h('span', { style: { ...S.path, marginLeft: 'auto' } },
                op.total > 0 ? `${op.done} / ${op.total}` : ''),
              h('span', { style: S.badge }, `${Math.max(0, Math.round((Date.now() - op.startedAt) / 1000))}s`),
            ),
            h('div', { style: S.progressTrack },
              h('div', { style: { ...S.progressFill, width: `${op.total > 0 ? Math.min(100, Math.round(op.done / op.total * 100)) : 30}%` } }),
            ),
            op.current ? h('div', { style: S.path }, op.current) : null,
          ) : null,

          h('div', { style: S.actionBar },
            h('span', { style: S.actionText }, tab === 'toolchains'
              ? `${counts.toolchains} 个工具链；点「载入」复制激活命令`
              : tab === 'skills'
                ? `${counts.skills} 个 skill，其中 ${(data?.skills ?? []).filter(item => item.sourceUrl).length} 个已记录上游`
                : `${counts.mcp} 个 MCP 服务`),
            tab === 'skills' ? h('button', {
              style: S.btn,
              onClick: () => {
                if (usage === null) { setUsage({ days: 30, rows: [], loading: true }); void loadUsage(30) }
                else setUsage(null)
              },
            }, usage === null ? '使用统计' : '收起统计') : null,
            tab === 'skills' ? h('button', { style: S.btnPrimary, disabled: busy, onClick: updateAll }, '全部更新') : null,
            tab !== 'toolchains' ? h('button', { style: S.btn, onClick: () => setFormOpen(open => !open) },
              formOpen ? '收起' : (tab === 'skills' ? '新建 / 导入' : '新增服务')) : null,
          ),

          tab === 'mcp' && formOpen && data !== null ? h('div', { style: S.formCard }, h(McpForm, { act, busy })) : null,
          tab === 'skills' && formOpen && data !== null ? h('div', { style: S.formCard },
            h(SkillForm, { create: createSkill, busy }),
            h(SkillImport, { importSkill, adoptSkills, busy }),
          ) : null,

          tab === 'skills' && usage !== null ? h('div', { style: S.panel },
            h('div', { style: S.row },
              h('div', { style: { ...S.title, fontSize: '0.98em', marginRight: 'auto' } }, '使用统计'),
              h('select', {
                style: S.select, value: String(usage.days),
                onChange: event => { const days = Number(event.target.value); setUsage(current => ({ ...current, days, loading: true })); void loadUsage(days) },
              },
                h('option', { value: '7' }, '最近 7 天'),
                h('option', { value: '30' }, '最近 30 天'),
                h('option', { value: '90' }, '最近 90 天'),
                h('option', { value: '0' }, '全部时间'),
              ),
              h('button', { style: S.btn, disabled: usage.loading, onClick: () => void loadUsage(usage.days) }, usage.loading ? '正在统计…' : '刷新'),
            ),
            h('div', { style: { ...S.path, marginTop: '4px' } }, '只统计 toolchest load skill:xxx 的次数与时间，不读对话内容'),
            usage.error ? h('div', { style: S.err }, usage.error) : null,
            usage.loading && usage.rows.length === 0 ? h('div', { style: { ...S.path, marginTop: '6px' } }, '正在统计…') : null,
            !usage.loading && usage.rows.length === 0 ? h('div', { style: { ...S.path, marginTop: '6px' } }, '这个时间范围内还没有加载记录') : null,
            ...usage.rows.map(row => h('div', { key: row.name, style: { ...S.row, padding: '4px 0', borderTop: '1px solid var(--dsw-alias-hairline)' } },
              h('span', { style: { ...S.name, flex: 1 } }, row.name),
              h('span', { style: S.badge }, `${row.inRange} 次`),
              h('span', { style: S.path }, row.lastAt ? new Date(row.lastAt).toLocaleString() : '—'),
            )),
          ) : null,
          data === null
            ? h('div', { style: S.empty }, '加载中…')
            : visible.length === 0
              ? h('div', { style: S.empty }, tab === 'mcp'
                ? '还没有 MCP 服务，点右上「新增服务」登记一个。'
                : tab === 'skills'
                  ? '还没有 skill，点「新建 / 导入」添加，或导入含 SKILL.md 的仓库。'
                  : '没有匹配的条目')
              : h('div', { style: S.cards }, visible.map(row => {
                const open = openIds[row.key] === true
                const menuOpen = menuFor === row.key
                const run = fn => { setMenuFor(null); fn() }
                const items = row.kind === 'toolchain'
                  ? [
                    { label: '复制 id', onClick: () => copy(`toolchain:${row.id}`) },
                    { label: '迁入库（保留原目录）', onClick: () => moveToolchain(row.id, false) },
                    { label: '迁入库并删源', onClick: () => moveToolchain(row.id, true) },
                  ]
                  : row.kind === 'mcp'
                    ? [
                      { label: '测试连接', onClick: () => act(`action=testMcp&name=${encodeURIComponent(row.id)}`, r => `${row.id}：${r.count} 个工具`) },
                      { label: '移除', onClick: () => act(`action=removeMcp&name=${encodeURIComponent(row.id)}`, `已移除 ${row.id}`) },
                    ]
                    : [
                      row.editable ? { label: '更新', onClick: () => updateSkill(row.id) } : null,
                      row.editable ? { label: '设置上游', onClick: () => setSource(row.id, row.sourceUrl) } : null,
                      row.editable ? { label: '查找上游', onClick: () => findUpstream(row.id) } : null,
                      row.sourceUrl ? { label: '验证上游', onClick: () => checkUpstream(row.id) } : null,
                      row.editable ? { label: '编辑正文', onClick: () => openEditor(row.id) } : null,
                      row.editable ? { label: '删除', onClick: () => { if (window.confirm(`删除技能 ${row.id}？文件与登记会一起删掉，不可撤销。`)) void deleteSkill(row.id) } } : null,
                    ].filter(Boolean)

                return h('div', { key: row.key, style: S.card },
                  h('div', { style: S.cardHead },
                    h('button', { style: S.chevron, onClick: () => toggleOpen(row.key), title: open ? '收起' : '展开' }, open ? '▾' : '▸'),
                    h('span', { style: { ...S.name, minWidth: 0 } }, row.name),
                    h('span', { style: S.badge }, row.badge),
                    row.kind === 'toolchain' ? h('span', { style: S.ver }, row.version) : null,
                    row.kind === 'skill' ? h('span', { style: S.cost, title: `约 ${row.cost} token（估算，ASCII/CJK 分别折算）` }, `≈${fmtTokens(row.cost)} tok`) : null,
                    h('span', { style: { flex: 1, minWidth: 0 } }),
                    h('button', {
                      style: S.btn,
                      onClick: () => void copy(`toolchest load ids:["${row.kind}:${row.id}"]`),
                    }, row.kind === 'mcp' ? '复制命令' : '载入'),
                    h('div', { style: S.menuWrap },
                      h('button', {
                        style: S.iconBtn, title: '更多操作',
                        onClick: event => { event.stopPropagation(); setMenuFor(menuOpen ? null : row.key) },
                      }, '⋯'),
                      menuOpen ? h('div', { style: S.menu },
                        ...items.map(item => h('button', {
                          key: item.label, style: { ...S.menuItem, opacity: busy ? 0.6 : 1 },
                          disabled: busy,
                          onClick: event => { event.stopPropagation(); run(item.onClick) },
                        }, item.label)),
                      ) : null,
                    ),
                    h(Switch, { on: row.enabled, onChange: value => toggle(row.kind, row.id, value), disabled: busy }),
                  ),
                  h('div', { style: S.subLine }, row.kind === 'toolchain' ? row.path : (row.path === '' ? '—' : row.path)),
                  open ? h('div', { style: S.detail }, row.detail) : null,
                )
              })),
        ),

        h('div', { style: S.foot },
          h('span', null, `@local/dsh-toolchest ${VERSION}`),
          h('span', { style: { cursor: 'pointer' }, onClick: () => copy(data?.dataDir ?? '') }, `库目录：${data?.dataDir ?? '—'}`),
          h('span', { style: { marginLeft: 'auto' } }, busy ? '同步中…' : '已同步'),
        ),

        drawer ? h(React.Fragment, null,
          h('div', { style: S.backdrop, onClick: () => setDrawer(false) }),
          h('div', { style: S.drawer },
            h('div', { style: S.row },
              h('div', { style: { ...S.title, fontSize: '1.15em', marginRight: 'auto' } }, '设置'),
              h('button', { style: S.btn, onClick: () => setDrawer(false) }, '关闭'),
            ),
            h(Settings, { data, act, busy, backup: runBackup }),
          ),
        ) : null,

        edit !== null ? h(Editor, {
          editing: edit,
          content: edit.content,
          setContent: value => setEdit({ name: edit.name, content: value }),
          onClose: () => setEdit(null),
          onSave: saveEditor,
          busy,
        }) : null,

        upstream !== null ? h(React.Fragment, null,
          h('div', { style: S.backdrop, onClick: () => setUpstream(null) }),
          h('div', { style: { ...S.drawer, width: '460px' } },
            h('div', { style: S.row },
              h('div', { style: { ...S.title, fontSize: '1.05em', marginRight: 'auto' } }, `为 skill:${upstream.name} 查找上游`),
              h('button', { style: S.btn, onClick: () => setUpstream(null) }, '关闭'),
            ),
            upstream.loading ? h('div', { style: S.path }, '搜索中…') : null,
            upstream.error ? h('div', { style: S.err }, upstream.error) : null,
            ...(upstream.candidates ?? []).map(candidate => h('div', { key: candidate.url, style: S.card },
              h('div', { style: S.row },
                h('span', { style: { ...S.name, flex: 1 } }, candidate.fullName),
                h('span', { style: S.badge }, `★ ${candidate.stars}`),
                h('button', { style: S.btnPrimary, onClick: () => applyUpstream(upstream.name, candidate.url) }, '用这个'),
              ),
              h('div', { style: S.path }, candidate.description ?? ''),
            )),
            (upstream.candidates ?? []).length === 0 && !upstream.loading && !upstream.error
              ? h('div', { style: S.path }, '没搜到候选，可用「设置上游」手填。')
              : null,
          ),
        ) : null,
      )
    }

    /** 设置抽屉里的一块：标题 + 可选提示 + 内容。 */
    function PanelSection({ title, hint, children }) {
      // 只有一个子元素时 React 传的是单个元素而不是数组，直接展开会抛错；
      // 这里统一成数组，避免「设置抽屉白屏」。
      const items = Array.isArray(children) ? children : children === undefined ? [] : [children]
      return h('div', { style: { ...S.panel, display: 'flex', flexDirection: 'column', gap: '6px' } },
        h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } },
          h('div', { style: { fontSize: '0.95em', fontWeight: 600 } }, title),
          hint === undefined ? null : h('span', { style: { ...S.path, marginLeft: 'auto', maxWidth: '55%' } }, hint),
        ),
        ...items,
      )
    }

    function Settings({ data, act, busy, backup }) {
      const [root, setRoot] = useState('')
      const [target, setTarget] = useState('')
      const [purge, setPurge] = useState(false)
      const [label, setLabel] = useState('')
      const [backupPath, setBackupPath] = useState(data?.backupDir ?? '')
      useEffect(() => { setBackupPath(data?.backupDir ?? '') }, [data?.backupDir])
      const roots = data?.scanRoots ?? []
      const backups = data?.backups ?? []
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px' } },

        h(PanelSection, { title: '库目录' },
          h('div', { style: { ...S.path, wordBreak: 'break-all' } }, data?.dataDir ?? '—'),
          h('div', { style: S.fieldBox },
            h('input', { style: S.fieldInput, 'data-toolchest-field': '1', value: target, placeholder: '新的库目录绝对路径（必填）', onChange: e => setTarget(e.target.value) }),
            h('button', {
              style: S.btnPrimary, disabled: busy || target.trim() === '',
              onClick: () => {
                const tail = purge ? '\n\n⚠ 迁移成功后会删除旧目录。继续？' : '\n\n旧目录会保留。继续？'
                if (!window.confirm(`把库复制到：\n${target}${tail}`)) return
                void act(
                  `action=migrate&path=${encodeURIComponent(target.trim())}&deleteSource=${purge}`,
                  r => `已迁移：复制了 ${r.copiedSkills} 个 skill 目录${r.deletedSource ? '，旧目录已删除' : '，旧目录保留'}`,
                )
              },
            }, '迁移'),
          ),
          h('label', { style: { ...S.path, display: 'flex', gap: '6px', alignItems: 'center', cursor: 'pointer' } },
            h('input', { type: 'checkbox', checked: purge, onChange: e => setPurge(e.target.checked) }),
            '迁移成功后删除旧目录（不可撤销）',
          ),
          h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '迁移会复制 store.json / skills / toolchains.json / mcp.json 到新目录，再把配置指过去。'),
        ),

        h(PanelSection, { title: `扫描根 · ${roots.length}`, hint: '用于发现工具链' },
          h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '扫描这些目录，识别 Android NDK / SDK / Android Studio / JDK / CMake / Gradle / Ninja / Python 等工具链，并登记到库里。'),
          roots.length === 0
            ? h('div', { style: S.path }, '还没有扫描根。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              ...roots.map(item => h('div', { key: item, style: S.row },
                h('span', { style: { ...S.path, flex: 1, minWidth: 0, wordBreak: 'break-all' } }, item),
                h('button', {
                  style: S.iconBtn, title: '移除', disabled: busy,
                  onClick: () => act(`action=setRoots&paths=${encodeURIComponent(JSON.stringify(roots.filter(r => r !== item)))}`, '扫描根已保存'),
                }, '✕'),
              )),
            ),
          h('div', { style: S.fieldBox },
            h('input', { style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '添加扫描根，如 E:\\Documents\\BuildAPP\\build', value: root, onChange: e => setRoot(e.target.value) }),
            h('button', {
              style: S.btnPrimary, disabled: busy || root.trim() === '',
              onClick: () => { void act(`action=setRoots&paths=${encodeURIComponent(JSON.stringify([...roots, root.trim()]))}`, '扫描根已保存'); setRoot('') },
            }, '添加'),
          ),
        ),

        h(PanelSection, { title: `备份 · ${backups.length}` },
          h('div', { style: { ...S.path, whiteSpace: 'normal' } }, `当前目录：${data?.backupDir ?? '—'}`),
          h('div', { style: S.fieldBox },
            h('input', {
              style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '备份目录绝对路径（留空恢复默认）', value: backupPath,
              onChange: event => setBackupPath(event.target.value),
            }),
            h('button', {
              style: S.btnPrimary, disabled: busy || backupPath.trim() === '',
              onClick: () => void act(`action=setBackupDir&path=${encodeURIComponent(backupPath.trim())}`, '备份目录已保存'),
            }, '保存目录'),
          ),
          h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '会话里由 agent 指定的备份（技能、配置、库等）都落到这个目录；默认是库目录旁的 Backups，可随时改到别的盘。'),
          h('div', { style: S.fieldBox },
            h('input', {
              style: S.fieldInput, 'data-toolchest-field': '1', placeholder: '备份标签，如 before-migrate', value: label,
              onChange: event => setLabel(event.target.value),
            }),
            h('button', { style: S.btnPrimary, disabled: busy, onClick: () => void backup(label.trim()) }, '备份'),
          ),
          h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '备份 = 把库的元数据与 skills 复制到上面目录下的 <时间戳>-<标签>/；工具链目录较大，需要时用 paths / full 显式指定。'),
          backups.length === 0
            ? h('div', { style: S.path }, '还没有备份。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
              ...backups.slice(0, 8).map(item => h('div', { key: item.name, style: S.row },
                h('span', { style: { ...S.path, flex: 1, minWidth: 0 } }, item.name),
                item.createdAt ? h('span', { style: S.badge }, new Date(item.createdAt).toLocaleString()) : null,
                h('span', { style: S.badge }, fmtBytes(item.bytes)),
              )),
            ),
        ),

        h(PanelSection, { title: 'MCP 登记' },
          h('div', { style: { ...S.path, whiteSpace: 'normal' } }, '切到「MCP」页签，填名称 / 命令 / 参数 JSON 即可登记；登记后可在行内「测试」连接。'),
        ),
      )
    }

    function ToolchestIcon({ size = 16 } = {}) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        style: { display: 'block' }, 'aria-hidden': 'true',
      },
        h('path', { d: 'M3 9.5h18v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9Z' }),
        h('path', { d: 'M9 9.5V7a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2.5' }),
        h('path', { d: 'M3 13.5h18' }),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // 输入框占位符统一成浅色：没输入时显示浅灰，一旦输入就是正常文字色。
        ctx.effect(() => {
          const el = document.createElement('style')
          el.setAttribute('data-toolchest-field-style', '1')
          el.textContent = '[data-toolchest-field]::placeholder{color:var(--dsw-alias-label-secondary,rgba(127,127,127,0.65));opacity:1}'
          document.head.appendChild(el)
          return () => el.remove()
        }, 'toolchest: field placeholder styles')
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register({ name: 'sidebar.panellist', id: PANEL_ID, order: 5, label: () => '工具管家' }, ToolchestIcon))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, () => h(Home)))

        ctx.inject(['betterSidebar'], (scope) => {
          scope.effect(() => scope.betterSidebar.registerTab({
            id: 'toolchest:home',
            title: () => '工具管家',
            description: () => '工具链 / Skills / MCP',
            icon: size => h(ToolchestIcon, { size }),
            order: 60,
            single: true,
            component: () => h(Home),
          }))
        })
      },
    }
  },
})
