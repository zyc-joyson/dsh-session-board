/**
 * dsh-session-board — browser half.
 *
 * Surfaces:
 *  - right-sidebar tab: the current conversation's whiteboard,
 *  - first-class sidebar page: every stored whiteboard,
 *  - Session row menu: "修改对话工作区…" and "分叉会话（选轮次）…", plus their dialogs.
 */
window.__ModuleLoader__.load({
  id: '@zyc-joyson/dsh-session-board',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useMemo } = React

    const NS = 'dsh-session-board'
    const PAGE_ID = 'dsh-session-board.page'
    const TAB_ID = 'dsh-session-board.tab'
    const API = '/dsh-session-board'

    let ctxRef
    const listeners = new Set()
    let dialog = { kind: undefined, sessionId: undefined, title: undefined }

    function setDialog(patch) {
      dialog = { ...dialog, ...patch }
      for (const listener of listeners) listener()
    }

    function useDialogState() {
      const [, bump] = React.useReducer((n) => n + 1, 0)
      useEffect(() => {
        listeners.add(bump)
        return () => { listeners.delete(bump) }
      }, [])
      return dialog
    }

    /* ------------------------------------------------------------- transport */

    async function api(pathname, params) {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params ?? {})) {
        if (value === undefined) continue
        query.set(key, typeof value === 'string' ? value : JSON.stringify(value))
      }
      const suffix = query.toString()
      const response = await fetch(`${API}${pathname}${suffix ? `?${suffix}` : ''}`, {
        headers: { accept: 'application/json' },
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = await response.json()
      if (!payload || payload.ok !== true) throw new Error(payload?.error || '请求失败')
      return payload
    }

    function useRemote(pathname, enabled = true) {
      const [state, setState] = useState({ loading: true, data: undefined, error: undefined })
      const load = React.useCallback(async () => {
        if (!enabled) return
        setState((current) => ({ ...current, loading: true }))
        try {
          setState({ loading: false, data: await api(pathname), error: undefined })
        } catch (error) {
          setState({ loading: false, data: undefined, error: error instanceof Error ? error.message : String(error) })
        }
      }, [pathname, enabled])
      useEffect(() => { void load() }, [load])
      return { ...state, reload: load }
    }

    function sessionListSnapshot() {
      try {
        return ctxRef?.get?.('sessions')?.list?.getSnapshot?.() ?? {}
      } catch {
        return {}
      }
    }

    function titleOfRow(row) {
      if (!row) return undefined
      for (const key of ['title', 'displayTitle', 'name']) {
        if (typeof row[key] === 'string' && row[key].trim()) return row[key]
      }
      return undefined
    }

    function useSessionRows() {
      const [snapshot, setSnapshot] = useState(sessionListSnapshot)
      useEffect(() => {
        let store
        try { store = ctxRef?.get?.('sessions')?.list } catch { store = undefined }
        if (!store || typeof store.subscribe !== 'function') return undefined
        const listener = () => setSnapshot(sessionListSnapshot())
        listener()
        return store.subscribe(listener)
      }, [])
      const rows = snapshot?.byId ?? {}
      const order = Array.isArray(snapshot?.order) ? snapshot.order : Object.keys(rows)
      return { rows, order }
    }

    function useTitle(sessionId) {
      const { rows } = useSessionRows()
      return sessionId ? titleOfRow(rows?.[sessionId]) : undefined
    }

    /* ---------------------------------------------------------------- styles */

    const FONT = '"PingFang SC", "Microsoft YaHei UI", "Microsoft YaHei", "Hiragino Sans GB", '
      + 'system-ui, -apple-system, "Segoe UI", sans-serif'
    const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 11 }

    function token(name, fallback) {
      return `var(--dsw-alias-${name}, ${fallback})`
    }

    const T = {
      text: token('label-primary', '#1f2023'),
      textMuted: token('label-tertiary', '#7a7f88'),
      textSecondary: token('label-secondary', '#4a4f57'),
      danger: token('label-error', '#c0392b'),
      base: token('bg-base', '#ffffff'),
      layer: token('bg-layer-1', '#f6f6f7'),
      layer2: token('bg-layer-2', '#ececee'),
      border: token('border-l2', 'rgba(0,0,0,0.10)'),
      borderSoft: token('border-l1', 'rgba(0,0,0,0.06)'),
      hover: token('interactive-bg-hover', 'rgba(0,0,0,0.05)'),
      active: token('interactive-bg-active', 'rgba(0,0,0,0.08)'),
      mask: token('bg-mask-1', 'rgba(0,0,0,0.35)'),
      primary: token('button-primary-fill', '#3a6df0'),
      primaryHover: token('button-primary-hover', '#2f5fe0'),
      onPrimary: token('label-primary-foreground', '#ffffff'),
      link: token('link', '#2f6feb'),
    }

    const css = {
      wrap: {
        display: 'flex', flexDirection: 'column', gap: 10, padding: '12px 14px',
        height: '100%', overflow: 'auto', color: T.text, fontFamily: FONT, fontSize: 13, lineHeight: 1.55,
      },
      head: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      title: { fontWeight: 600, fontSize: 14, marginRight: 'auto' },
      hint: { color: T.textMuted, fontSize: 12, lineHeight: 1.6 },
      error: { color: T.danger, fontSize: 12, lineHeight: 1.6 },
      row: { display: 'flex', alignItems: 'flex-start', gap: 8, padding: '7px 0', borderTop: `1px solid ${T.borderSoft}` },
      rowText: { flex: 1, lineHeight: 1.55 },
      done: { textDecoration: 'line-through', opacity: 0.55 },
      input: {
        font: 'inherit', width: '100%', padding: '5px 8px', borderRadius: 6,
        border: `1px solid ${T.border}`, background: T.base, color: T.text, outline: 'none',
      },
      card: {
        border: `1px solid ${T.border}`, borderRadius: 8, padding: '8px 10px',
        display: 'flex', flexDirection: 'column', gap: 4, background: T.layer,
      },
      mask: {
        position: 'fixed', inset: 0, background: T.mask,
        display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60,
      },
      modal: {
        width: 480, maxWidth: '92vw', maxHeight: '80vh', overflow: 'auto',
        display: 'flex', flexDirection: 'column', gap: 10, padding: 18, borderRadius: 14,
        background: T.base, color: T.text, border: `1px solid ${T.border}`, fontFamily: FONT, fontSize: 13,
        boxShadow: '0 18px 48px rgba(0,0,0,0.22)',
      },
      list: { display: 'flex', flexDirection: 'column', gap: 6, maxHeight: '46vh', overflow: 'auto' },
      footer: { display: 'flex', gap: 8, justifyContent: 'flex-end', paddingTop: 4 },
    }

    function Button({ children, onClick, disabled, variant, style }) {
      const [hover, setHover] = useState(false)
      const isPrimary = variant === 'primary'
      const base = {
        font: 'inherit', fontFamily: FONT, fontSize: 13, padding: '5px 12px', borderRadius: 7,
        border: `1px solid ${isPrimary ? 'transparent' : T.border}`,
        background: isPrimary ? (hover ? T.primaryHover : T.primary) : (hover ? T.hover : 'transparent'),
        color: isPrimary ? T.onPrimary : T.text,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
        transition: 'background 120ms ease',
        ...style,
      }
      return h('button', {
        type: 'button',
        onClick: disabled ? undefined : onClick,
        disabled,
        style: base,
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
      }, children)
    }

    function Checkbox({ checked, onChange }) {
      return h('input', { type: 'checkbox', checked, onChange, style: { marginTop: 2, accentColor: T.link } })
    }

    function TaskList({ tasks, onChange }) {
      if (!tasks.length) {
        return h('div', { style: css.hint }, '白板还是空的。点「模型总结」让模型读一遍这次对话，或者手写几项。')
      }
      return h('div', null, tasks.map((task, index) => h('div', { key: task.id || index, style: css.row },
        h('input', {
          type: 'checkbox',
          checked: task.done === true,
          title: '勾上＝已完成（文字会加删除线）',
          style: { marginTop: 3, accentColor: T.link },
          onChange: () => {
            const next = tasks.map((item, i) => (i === index
              ? { ...item, done: !item.done, ...(item.status === undefined ? {} : { status: item.done ? 'todo' : 'done' }) }
              : item))
            onChange(next)
          },
        }),
        task.status
          ? h('span', {
              style: { ...css.hint, fontSize: 11, minWidth: 30, textAlign: 'center' },
              title: task.status === 'done' ? '已完成' : task.status === 'doing' ? '进行中' : '待办',
            }, task.status === 'done' ? '✓' : task.status === 'doing' ? '▸' : '○')
          : null,
        h('div', { style: { ...css.rowText, ...(task.done ? css.done : null) } }, task.text),
        h(Button, {
          style: { padding: '0 7px', color: T.textMuted, border: 'none', background: 'transparent' },
          onClick: () => onChange(tasks.filter((_, i) => i !== index)),
        }, '×'))))
    }

    /* ---------------------------------------------------------- turn section */

    function TurnSection({ sessionId, onSelection }) {
      const { data, loading, error, reload } = useRemote(`/turns?sessionId=${sessionId}`)
      const [selected, setSelected] = useState([])
      const [anchor, setAnchor] = useState(undefined)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState()
      const turns = data?.turns ?? []

      useEffect(() => { setSelected([]); setAnchor(undefined); setNotice(undefined) }, [sessionId])

      useEffect(() => {
        if (typeof onSelection !== 'function') return
        onSelection((data?.turns ?? []).filter(turn => selected.includes(turn.index)))
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [selected, data])

      function toggle(turn, shiftKey) {
        if (shiftKey && anchor !== undefined) {
          const from = Math.min(anchor, turn.index)
          const to = Math.max(anchor, turn.index)
          const range = turns.filter(item => item.index >= from && item.index <= to).map(item => item.index)
          setSelected(range)
          return
        }
        setAnchor(turn.index)
        setSelected(current => current.includes(turn.index)
          ? current.filter(value => value !== turn.index)
          : [...current, turn.index])
      }

      async function collapse() {
        const picked = turns.filter(turn => selected.includes(turn.index))
        if (picked.length === 0) return
        setBusy(true)
        setNotice(undefined)
        try {
          const start = Math.min(...picked.map(turn => turn.startSeq))
          const end = Math.max(...picked.map(turn => turn.endSeq))
          const result = await api('/hide', { sessionId, start, end })
          setSelected([])
          await reload()
          setNotice(`已折叠 ${result.turns || picked.length} 段对话（模型侧）`)
        } catch (problem) {
          setNotice(problem.message)
        } finally {
          setBusy(false)
        }
      }

      async function restoreSelection() {
        const picked = turns.filter(turn => selected.includes(turn.index) && turn.replaced)
        if (picked.length === 0) {
          setNotice('选中的轮次里没有可复原的（已复原的轮次不能再次复原）')
          return
        }
        setBusy(true)
        setNotice(undefined)
        try {
          let done = 0
          for (const turn of picked) {
            await api('/restore', { sessionId, seq: turn.startSeq })
            done += 1
          }
          setSelected([])
          await reload()
          setNotice(`已复原 ${done} 轮（每轮原位换回，顺序不变）`)
        } catch (problem) {
          setNotice(problem.message)
        } finally {
          setBusy(false)
        }
      }

      async function restore(turn) {
        setBusy(true)
        setNotice(undefined)
        try {
          await api('/restore', { sessionId, seq: turn.startSeq })
          await reload()
          setNotice('已复原（每轮原位换回，顺序不变）')
        } catch (problem) {
          setNotice(problem.message)
        } finally {
          setBusy(false)
        }
      }

      const pickedCount = selected.length

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 } },
        h('div', {
          style: {
            display: 'flex', alignItems: 'center', gap: 8,
            position: 'sticky', top: 0, zIndex: 2,
            background: T.base, padding: '6px 0',
          },
        },
          h('span', { style: { fontWeight: 600 } }, '轮次'),
          h('span', { style: css.hint }, loading ? '读取中…' : `${turns.length} 轮`),
          pickedCount > 0 ? h('span', { style: { ...css.hint, marginLeft: 'auto' } }, `已选 ${pickedCount}`) : null,
          h(Button, {
            disabled: busy || pickedCount === 0,
            onClick: () => { void collapse() },
          }, busy ? '处理中…' : '折叠所选'),
          h(Button, {
            disabled: busy || pickedCount === 0,
            onClick: () => { void restoreSelection() },
          }, '复原所选'),
          h(Button, {
            disabled: busy || pickedCount === 0,
            onClick: () => {
              const picked = turns.filter(turn => selected.includes(turn.index))
              if (picked.length === 0) return
              setDialog({
                kind: 'export',
                sessionId,
                label: `${picked[0].index}–${picked[picked.length - 1].index} 轮`,
                startSeq: Math.min(...picked.map(turn => turn.startSeq)),
                endSeq: Math.max(...picked.map(turn => turn.endSeq)),
              })
            },
          }, '导出所选')),
        error ? h('div', { style: css.error }, `读取失败：${error}`) : null,
        notice ? h('div', { style: css.hint }, notice) : null,
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
          turns.map(turn => h('div', {
            key: turn.startSeq,
            style: {
              ...css.row,
              gap: 8,
              padding: '6px 8px',
              borderRadius: 7,
              border: `1px solid ${selected.includes(turn.index) ? T.link : 'transparent'}`,
              background: selected.includes(turn.index) ? T.layer2 : 'transparent',
              cursor: 'pointer',
            },
            onClick: (event) => toggle(turn, event.shiftKey),
          },
          h('input', {
            type: 'checkbox',
            checked: selected.includes(turn.index),
            onChange: () => {},
            style: { marginTop: 3, accentColor: T.link, pointerEvents: 'none' },
          }),
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
              h('span', { style: { fontWeight: 500, fontSize: 12 } }, `第 ${turn.index} 轮`),
              turn.kind === 'folded'
                ? h('span', { style: { ...css.hint, fontSize: 11, color: T.link } }, '已折叠')
                : turn.kind === 'restored'
                  ? h('span', { style: { ...css.hint, fontSize: 11, color: T.textMuted } }, '已复原')
                  : null,
              turn.kind === 'folded'
                ? h('button', {
                    type: 'button',
                    onClick: (event) => { event.stopPropagation(); void restore(turn) },
                    style: { ...css.btn, padding: '0 6px', fontSize: 11, marginLeft: 'auto' },
                  }, '复原')
                : null),
            h('div', { style: { ...css.hint, marginTop: 2, color: turn.kind === 'folded' ? T.textMuted : T.textSecondary } },
              turn.kind === 'folded' ? '原文：' : '',
              (turn.original || '（无文字内容）').slice(0, 80)),
            turn.kind === 'folded'
              ? h('div', { style: { ...css.hint, marginTop: 2, fontSize: 11, color: T.link } },
                  `模型可见：${(turn.visible || '').slice(0, 80)}`)
              : null)))),
      )
    }
    /* ------------------------------------------------------------ right tab */

    function BoardPanel(props) {
      const sessionId = props?.sessionId || props?.tab?.sessionId || props?.tab?.record?.sessionId
      const sessionSource = props?.sessionId
        ? 'props'
        : props?.tab?.sessionId
          ? 'tab'
          : props?.tab?.record?.sessionId
            ? 'tab.record'
            : 'none'
      const { data, loading, error, reload } = useRemote('/state')
      const clientTitle = useTitle(sessionId)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState()
      const [draft, setDraft] = useState(undefined)
      const [scope, setScope] = useState('auto')
      const [style, setStyle] = useState('tasks')
      const [selectedTurns, setSelectedTurns] = useState([])

      if (!sessionId) return h('div', { style: css.wrap }, h('div', { style: css.hint }, '没有选中的会话。'))
      if (loading) return h('div', { style: css.wrap }, h('div', { style: css.hint }, '读取白板…'))
      if (error) return h('div', { style: css.wrap }, h('div', { style: css.error }, `读取失败：${error}`), h(Button, { onClick: reload }, '重试'))

      const board = data?.boards?.[sessionId] ?? { tasks: [] }
      const tasks = board.tasks ?? []
      const title = clientTitle || data?.sessions?.[sessionId]?.title || board.title || '这个对话'

      async function save(next) {
        setBusy(true)
        setNotice(undefined)
        try {
          await api('/board', { sessionId, tasks: next })
          await reload()
        } catch (problem) {
          setNotice(problem.message)
        } finally {
          setBusy(false)
        }
      }

      async function summarize() {
        setBusy(true)
        setNotice(undefined)
        try {
          const params = { sessionId, style }
          if (scope === 'recent') {
            params.recent = 10
          } else if (scope !== 'all' && selectedTurns.length > 0) {
            params.start = Math.min(...selectedTurns.map(turn => turn.startSeq))
            params.end = Math.max(...selectedTurns.map(turn => turn.endSeq))
          }
          const result = await api('/summarize', params)
          await reload()
          setNotice(`模型整理了 ${result.tasks.length} 项`)
        } catch (problem) {
          setNotice(problem.message)
        } finally {
          setBusy(false)
        }
      }

      function addTask() {
        setDraft('')
      }

      function commitDraft() {
        const text = (draft ?? '').trim()
        setDraft(undefined)
        if (!text) return
        void save([...tasks, { id: `manual-${Date.now()}`, text, done: false }])
      }

      return h('div', { style: css.wrap },
        h('div', { style: css.head },
          h('span', { style: css.title }, '总结白板'),
          h('select', {
            value: scope,
            title: '总结范围',
            style: { ...css.input, width: 'auto', padding: '3px 6px' },
            onChange: (event) => setScope(event.target.value),
          },
          h('option', { value: 'auto' }, selectedTurns.length > 0 ? `选中 ${selectedTurns.length} 轮` : '整段对话'),
          selectedTurns.length > 0 ? h('option', { value: 'all' }, '整段对话') : null,
          h('option', { value: 'recent' }, '最近 10 轮')),
          h('select', {
            value: style,
            title: '输出形态',
            style: { ...css.input, width: 'auto', padding: '3px 6px' },
            onChange: (event) => setStyle(event.target.value),
          },
          h('option', { value: 'tasks' }, '台账'),
          h('option', { value: 'board' }, '看板')),
          h(Button, { onClick: addTask, disabled: busy }, '＋'),
          h(Button, { onClick: summarize, disabled: busy }, busy ? '处理中…' : '模型总结')),
        h('div', { style: { ...css.hint, ...mono, marginTop: -4 } },
          `${title} · ${String(sessionId).slice(8, 16)} · src=${sessionSource}`),
        notice ? h('div', { style: notice.includes('项') ? css.hint : css.error }, notice) : null,
        draft !== undefined
          ? h('div', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
              h('input', {
                autoFocus: true,
                style: css.input,
                placeholder: '写一项任务，回车添加',
                value: draft,
                onChange: (event) => setDraft(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') commitDraft()
                  if (event.key === 'Escape') setDraft(undefined)
                },
              }),
              h(Button, { onClick: commitDraft }, '添加'),
              h(Button, { onClick: () => setDraft(undefined) }, '取消'))
          : null,
        h(TaskList, { tasks, onChange: (next) => { void save(next) } }),
        h(TurnSection, { sessionId, onSelection: setSelectedTurns }))
    }

    /* ----------------------------------------------------------- dialog shell */

    function Dialog({ title, subtitle, onClose, children }) {
      useEffect(() => {
        function onKey(event) { if (event.key === 'Escape') onClose() }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [onClose])
      return h('div', {
        style: css.mask,
        onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() },
      }, h('div', {
        style: css.modal,
        role: 'dialog',
        'aria-modal': 'true',
        // Keep interactions inside the sheet from reaching the mask's close handler.
        onMouseDown: (event) => event.stopPropagation(),
      },
        h('div', { style: { ...css.title, fontSize: 15 } }, title),
        subtitle ? h('div', { style: css.hint }, subtitle) : null,
        children))
    }

    function TransferDialog({ state }) {
      const { data, loading, error } = useRemote('/workspaces', state.kind === 'transfer')
      const [selected, setSelected] = useState([])
      const [mode, setMode] = useState('move')
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState()

      useEffect(() => { setSelected([]); setMode('move'); setResult(undefined) }, [state.sessionId])

      const workspaces = data?.workspaces ?? []

      async function submit() {
        setBusy(true)
        setResult(undefined)
        try {
          const payload = await api('/transfer', {
            sessionId: state.sessionId,
            workspaceIds: selected.join(','),
            mode,
          })
          // The plugin creates the copy on the Host, so the Client list has no row for it
          // until it re-reads the Host list; archive of the source needs the same re-read.
          try { await ctxRef?.get?.('sessions')?.refresh?.() } catch { /* list stays as-is */ }
          setResult({ ok: true, text: `已${mode === 'move' ? '移动' : '复制'}到 ${payload.created.length} 个工作区，新会话 ${payload.created.map(item => item.sessionId.slice(0, 14)).join('、')}` })
        } catch (problem) {
          setResult({ ok: false, text: problem.message })
        } finally {
          setBusy(false)
        }
      }

      return h(Dialog, { title: '修改对话工作区', subtitle: state.title || state.sessionId, onClose: () => setDialog({ kind: undefined }) },
        loading ? h('div', { style: css.hint }, '读取工作区…') : null,
        error ? h('div', { style: css.error }, `读取失败：${error}`) : null,
        loading || error ? null : h('div', { style: css.list },
          workspaces.length === 0 ? h('div', { style: css.hint }, '这个 profile 里还没有工作区。') : null,
          workspaces.map(workspace => h('label', { key: workspace.id, style: { ...css.card, cursor: 'pointer' } },
            h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
              h(Checkbox, {
                checked: selected.includes(workspace.id),
                onChange: (event) => setSelected((current) => event.target.checked
                  ? [...current, workspace.id]
                  : current.filter(id => id !== workspace.id)),
              }),
              h('span', { style: { fontWeight: 500 } }, workspace.title)),
            h('div', { style: { ...css.hint, ...mono, paddingLeft: 22 } }, workspace.path)))),
        h('div', { style: { display: 'flex', gap: 16, alignItems: 'center' } },
          h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', { type: 'radio', name: 'mode', checked: mode === 'move', onChange: () => setMode('move'), style: { accentColor: T.link } }),
            '移动到该工作区'),
          h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', { type: 'radio', name: 'mode', checked: mode === 'copy', onChange: () => setMode('copy'), style: { accentColor: T.link } }),
            '复制一份待在该工作区')),
        h('div', { style: css.hint },
          mode === 'move'
            ? '移动＝在目标目录生成一份同历史的新会话，原会话归档。会话 id 会变。'
            : '复制＝生成新会话，原会话原样保留。'),
        result ? h('div', { style: result.ok ? css.hint : css.error }, result.text) : null,
        h('div', { style: css.footer },
          h(Button, { onClick: () => setDialog({ kind: undefined }) }, '取消'),
          h(Button, {
            variant: 'primary',
            disabled: busy || selected.length === 0,
            onClick: () => { void submit() },
          }, busy ? '处理中…' : mode === 'move' ? '移动' : '复制')))
    }

    function ForkDialog({ state }) {
      const { data, loading, error } = useRemote(`/timeline?sessionId=${state.sessionId}`, state.kind === 'fork')
      const [picked, setPicked] = useState()
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState()

      useEffect(() => { setPicked(undefined); setResult(undefined) }, [state.sessionId])

      const turns = data?.turns ?? []

      async function submit() {
        if (picked === undefined) return
        setBusy(true)
        setResult(undefined)
        try {
          const sessions = ctxRef?.get?.('sessions')
          if (!sessions || typeof sessions.fork !== 'function') throw new Error('这个版本没有提供分叉接口')
          const childId = await sessions.fork({ sessionId: state.sessionId, atSeq: picked, increaseTitle: true })
          // Name the fork after the turn it came from, so a long list of forks stays readable.
          const turnIndex = turns.findIndex(turn => turn.seq === picked) + 1
          const base = String(state.title ?? '').trim()
          const forkTitle = `${base || '对话'} · 第${turnIndex}轮分叉`
          let titled = forkTitle
          try {
            const renamed = await api('/rename', { sessionId: childId, title: forkTitle })
            if (typeof renamed?.title === 'string') titled = renamed.title
          } catch { /* naming is best-effort; the fork itself already exists */ }
          setResult({ ok: true, text: `已创建分叉会话：${titled}` })
          try { ctxRef?.get?.('uiWorkspace')?.openSession?.(childId) } catch { /* open is optional */ }
          setDialog({ kind: undefined })
        } catch (problem) {
          setResult({ ok: false, text: problem.message })
        } finally {
          setBusy(false)
        }
      }

      return h(Dialog, { title: '分叉会话 · 选轮次', subtitle: state.title || state.sessionId, onClose: () => setDialog({ kind: undefined }) },
        h('div', { style: css.hint }, '分叉是 DSH 官方能力，这里只是选一个分叉点：保存到那一轮为止的全部历史，之后另起一条线，原对话不受影响。'),
        loading ? h('div', { style: css.hint }, '读取对话轮次…') : null,
        error ? h('div', { style: css.error }, `读取失败：${error}`) : null,
        loading || error ? null : h('div', { style: css.list },
          turns.length === 0 ? h('div', { style: css.hint }, '这个对话还没有可用的轮次。') : null,
          turns.map((turn, index) => h('label', {
            key: turn.seq,
            style: {
              ...css.card,
              cursor: 'pointer',
              borderColor: picked === turn.seq ? T.link : T.border,
              background: picked === turn.seq ? T.layer2 : T.layer,
            },
          },
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            h('input', {
              type: 'radio',
              name: 'turn',
              checked: picked === turn.seq,
              onChange: () => setPicked(turn.seq),
              style: { accentColor: T.link },
            }),
            h('span', { style: { fontWeight: 500 } }, `第 ${index + 1} 轮`),
            h('span', { style: { ...css.hint, marginLeft: 'auto', ...mono } }, `#${turn.seq}`)),
          h('div', { style: { ...css.hint, paddingLeft: 22 } }, turn.label)))),
        result ? h('div', { style: result.ok ? css.hint : css.error }, result.text) : null,
        h('div', { style: css.footer },
          h(Button, { onClick: () => setDialog({ kind: undefined }) }, '取消'),
          h(Button, { variant: 'primary', disabled: busy || picked === undefined, onClick: () => { void submit() } },
            busy ? '处理中…' : '在这里分叉')))
    }

    function ExportDialog({ state }) {
      const [channel, setChannel] = useState('local')
      const [preview, setPreview] = useState()
      const [result, setResult] = useState()
      const [busy, setBusy] = useState(false)
      const [target, setTarget] = useState('')
      const [query, setQuery] = useState('')
      const [wake, setWake] = useState(true)
      const [showArchived, setShowArchived] = useState(false)
      const { rows } = useSessionRows()
      const { data: liveState } = useRemote('/state')
      // Every session the Client knows about: cold ones are resumed on delivery.
      const live = Object.entries(rows ?? {}).map(([id, row]) => ({ id, title: titleOfRow(row) }))
      const archivedSet = new Set(liveState?.archived ?? [])

      const range = { sessionId: state.sessionId, start: state.startSeq, end: state.endSeq }

      async function runPreview() {
        setBusy(true); setResult(undefined)
        try {
          setPreview(await api('/preview', { ...range, channel }))
        } catch (problem) {
          setResult({ ok: false, text: problem.message })
        } finally { setBusy(false) }
      }

      async function runExport() {
        setBusy(true); setResult(undefined)
        try {
          const payload = await api('/export', { ...range, channel })
          setPreview(payload)
          setResult({ ok: true, text: `已导出 ${payload.bytes} 字节 → ${payload.file}` })
        } catch (problem) {
          setResult({ ok: false, text: problem.message })
        } finally { setBusy(false) }
      }

      async function runInject() {
        const file = preview?.file
        if (!file) { setResult({ ok: false, text: '先导出一次，再投递' }); return }
        setBusy(true); setResult(undefined)
        try {
          let payload
          if (target === '__new__') {
            const source = liveState?.sessions?.[state.sessionId]
            let created
            // 0.4: the client `sessions` service no longer creates sessions; uiWorkspace
            // resolves (or creates) the reusable blank session of a workspace instead.
            const workspaceService = ctxRef?.get?.('uiWorkspace')
            if (workspaceService?.connectWorkspace && source?.workspaceId !== undefined) {
              try {
                created = await workspaceService.connectWorkspace(source.workspaceId)
              } catch (error) {
                throw new Error(`新建会话失败：${error instanceof Error ? error.message : String(error)}`)
              }
            } else {
              // Older DSH: create through the Client controller so the Host catalogues the
              // Session and the sidebar learns about it immediately.
              const sessions = ctxRef?.get?.('sessions')
              if (!sessions || typeof sessions.create !== 'function') throw new Error('这个版本没有提供新建会话接口')
              const options = source?.workspaceId !== undefined
                ? { workspaceId: source.workspaceId }
                : source?.cwd !== undefined ? { cwd: source.cwd } : {}
              try {
                created = await sessions.create(options)
              } catch (error) {
                throw new Error(`新建会话失败：${error instanceof Error ? error.message : String(error)}`)
              }
            }
            payload = await api('/inject', { targetSessionId: created, file, digest: `${preview?.turns ?? ''} 段对话`, visible: 'true' })
            setResult({ ok: true, text: `已新建会话 ${String(created).slice(0, 14)} 并投递` })
          } else {
            payload = await api('/inject', {
              targetSessionId: target,
              file,
              digest: `${preview?.turns ?? ''} 段对话`,
              ...(wake ? { visible: 'true' } : {}),
            })
            setResult({
              ok: true,
              text: wake
                ? '已投递并唤醒目标会话（那边会出现一条 [交接包] 消息并开始处理）'
                : '已静默注入（不会自动开始，等你在那边发任意一句话才生效）',
            })
          }
          void payload
        } catch (problem) {
          setResult({ ok: false, text: `${problem.message}。投递只能进"活着的"会话：先在目标对话里发一句话或点开它，再投递` })
        } finally { setBusy(false) }
      }

      return h(Dialog, { title: '导出交接包', subtitle: `第 ${state.label}`, onClose: () => setDialog({ kind: undefined }) },
        h('div', { style: { display: 'flex', gap: 16, alignItems: 'center' } },
          h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', { type: 'radio', name: 'channel', checked: channel === 'local', onChange: () => setChannel('local'), style: { accentColor: T.link } }),
            '本机（不脱敏）'),
          h('label', { style: { display: 'flex', gap: 6, alignItems: 'center' } },
            h('input', { type: 'radio', name: 'channel', checked: channel === 'external', onChange: () => setChannel('external'), style: { accentColor: T.link } }),
            '外发（脱敏）')),
        h('div', { style: css.hint },
          channel === 'external'
            ? '外发会抹掉密钥、本机路径、主机名、内网地址，导出前先预览替换结果。'
            : '本机不脱敏，路径保留绝对形式，接收方可以直接读取文件。'),
        preview
          ? h('div', { style: { ...css.card, gap: 2 } },
              h('div', { style: css.hint }, `${preview.bytes} 字节 · ${preview.turns} 段 · ${preview.tools} 次工具 · ${preview.files} 个文件`),
              Object.keys(preview.redactionCounts ?? {}).length
                ? h('div', { style: css.hint }, `脱敏：${Object.entries(preview.redactionCounts).map(([k, v]) => `${k}×${v}`).join('，')}`)
                : h('div', { style: css.hint }, '没有命中脱敏规则'),
              h('div', { style: { ...css.list, maxHeight: '20vh' } },
                (preview.redactions ?? []).slice(0, 12).map((hit, index) =>
                  h('div', { key: index, style: { ...css.hint, ...mono } }, `[${hit.kind}] ${hit.from} → ${hit.to}`))))
          : null,
        preview?.markdown
          ? h('pre', {
              style: {
                margin: 0,
                padding: 8,
                borderRadius: 8,
                border: `1px solid ${T.border}`,
                background: T.layer,
                color: T.textSecondary,
                fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
                fontSize: 11,
                lineHeight: 1.5,
                maxHeight: '40vh',
                overflow: 'auto',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              },
            }, preview.markdown)
          : null,
        channel === 'local'
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
              h('div', { style: css.hint }, '导出后投递到哪个会话（可选）：'),
              h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12 } },
                h('input', {
                  type: 'checkbox',
                  checked: wake,
                  onChange: (event) => setWake(event.target.checked),
                  style: { accentColor: T.link },
                }),
                '投递后自动开始（会在目标会话里留下一条 [交接包] 消息）'),
              h('input', {
                style: { ...css.input, padding: '4px 6px' },
                placeholder: '按标题搜索会话',
                value: query,
                onChange: (event) => setQuery(event.target.value),
              }),
              (liveState?.archived?.length ?? 0) > 0
                ? h('label', { style: { display: 'flex', gap: 6, alignItems: 'center', fontSize: 12, color: T.textSecondary } },
                    h('input', {
                      type: 'checkbox',
                      checked: showArchived,
                      onChange: (event) => setShowArchived(event.target.checked),
                      style: { accentColor: T.link },
                    }),
                    `显示已归档（${liveState.archived.length}）`)
                : null,
              h('div', { style: { ...css.list, maxHeight: '30vh', border: `1px solid ${T.border}`, borderRadius: 8, padding: 4 } },
                [
                  { id: '', title: '不投递，只导出文件' },
                  { id: '__new__', title: '新建对话（当前工作区）' },
                  ...live.filter(row => {
                    if (!showArchived && archivedSet.has(row.id)) return false
                    const needle = query.trim().toLowerCase()
                    return needle === '' || `${row.title ?? ''} ${row.id}`.toLowerCase().includes(needle)
                  }).slice(0, 60),
                ].map(row => h('div', {
                  key: row.id === '' ? '__none__' : row.id,
                  onClick: () => setTarget(row.id),
                  style: {
                    // flex children shrink by default, which collapsed the rows into each other
                    flexShrink: 0,
                    lineHeight: 1.5,
                    padding: '5px 8px',
                    borderRadius: 6,
                    cursor: 'pointer',
                    fontSize: 12,
                    background: target === row.id ? T.layer2 : 'transparent',
                    border: `1px solid ${target === row.id ? T.link : 'transparent'}`,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  },
                }, row.title || row.id.slice(0, 14)))))
          : null,
        result ? h('div', { style: result.ok ? css.hint : css.error, wordBreak: 'break-all' }, result.text) : null,
        h('div', { style: css.footer },
          preview?.file
            ? h(Button, { onClick: () => { void api('/reveal', { file: preview.file }) } }, '打开文件夹')
            : null,
          h(Button, { onClick: () => { void runPreview() }, disabled: busy }, '预览'),
          h(Button, { variant: 'primary', onClick: () => { void runExport() }, disabled: busy }, busy ? '处理中…' : '导出'),
          target ? h(Button, { onClick: () => { void runInject() }, disabled: busy }, '投递') : null,
          h(Button, { onClick: () => setDialog({ kind: undefined }) }, '关闭')))
    }

    function DialogHost() {
      const state = useDialogState()
      if (state.kind === 'transfer') return h(TransferDialog, { state })
      if (state.kind === 'fork') return h(ForkDialog, { state })
      if (state.kind === 'export') return h(ExportDialog, { state })
      return null
    }

    /* ------------------------------------------------------------ menu rows */

    function useMenuRowStyle(picked) {
      const [hover, setHover] = useState(false)
      return {
        style: {
          display: 'flex', alignItems: 'center', gap: 8, width: '100%',
          padding: '6px 10px', font: 'inherit', fontFamily: FONT, fontSize: 13, textAlign: 'left',
          color: T.text, background: hover ? T.hover : 'transparent',
          border: 0, borderRadius: 6, cursor: 'pointer',
        },
        onMouseEnter: () => setHover(true),
        onMouseLeave: () => setHover(false),
      }
    }

    function MenuRow({ label, onClick }) {
      const handlers = useMenuRowStyle()
      return h('button', { type: 'button', role: 'menuitem', ...handlers, onClick }, label)
    }

    function TransferMenuRow(props) {
      const [menuOpen, setMenuOpen] = props.useMenuOpenState ? props.useMenuOpenState() : [false, () => {}]
      return h(MenuRow, {
        label: '修改对话工作区…',
        onClick: () => {
          if (typeof setMenuOpen === 'function') setMenuOpen(false)
          setDialog({ kind: 'transfer', sessionId: props.sessionId, title: props.displayTitle })
        },
      })
    }

    function ForkMenuRow(props) {
      const [menuOpen, setMenuOpen] = props.useMenuOpenState ? props.useMenuOpenState() : [false, () => {}]
      return h(MenuRow, {
      label: '分叉会话（选轮次）…',
        onClick: () => {
          if (typeof setMenuOpen === 'function') setMenuOpen(false)
          setDialog({ kind: 'fork', sessionId: props.sessionId, title: props.displayTitle })
        },
      })
    }

    /* ------------------------------------------------------------- all boards */

    function BoardPage() {
      const { data, loading, error, reload } = useRemote('/state')
      const { rows: sessionRows } = useSessionRows()
      const [query, setQuery] = useState('')

      const rows = useMemo(() => {
        if (!data) return []
        const ids = new Set([...Object.keys(data.boards ?? {}), ...Object.keys(sessionRows ?? {})])
        const list = [...ids].map((id) => {
          const board = data.boards?.[id]
          const session = data.sessions?.[id]
          const tasks = board?.tasks ?? []
          return {
            id,
            title: titleOfRow(sessionRows?.[id]) || session?.title || board?.title || id.slice(0, 16),
            cwd: session?.cwd || board?.cwd,
            tasks,
            done: tasks.filter(task => task.done).length,
            updatedAt: board?.updatedAt,
          }
        })
        const needle = query.trim().toLowerCase()
        return list
          .filter(item => !needle || `${item.title} ${item.cwd ?? ''}`.toLowerCase().includes(needle))
          .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
      }, [data, query, sessionRows])

      function openSession(id) {
        try {
          const workspace = ctxRef?.get?.('uiWorkspace')
          if (workspace?.openSession) { workspace.openSession(id); return }
        } catch { /* fall through */ }
      }

      return h('div', { style: css.wrap },
        h('div', { style: css.head },
          h('span', { style: { ...css.title, fontSize: 16 } }, '会话白板'),
          h('input', {
            style: { ...css.input, width: 190 },
            placeholder: '搜索标题或目录',
            value: query,
            onChange: (event) => setQuery(event.target.value),
          }),
          h(Button, { onClick: () => { void reload() } }, '刷新'),
          h(Button, {
            onClick: () => {
              try { ctxRef?.get?.('sidebarRight')?.openTab?.(TAB_ID) } catch { /* no right bar */ }
            },
          }, '打开右侧白板')),
        loading ? h('div', { style: css.hint }, '读取中…') : null,
        error ? h('div', { style: css.error }, `读取失败：${error}`) : null,
        !loading && !error && rows.length === 0
          ? h('div', { style: css.hint }, '还没有白板。打开一个对话，在右侧栏的「白板」里点一次「模型总结」。')
          : null,
        rows.map(row => h('div', { key: row.id, style: { ...css.card, gap: 6, background: T.base } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
            h('span', { style: { fontWeight: 600 } }, row.title),
            h('span', { style: { ...css.hint, marginLeft: 'auto' } }, row.tasks.length ? `${row.done}/${row.tasks.length}` : '空'),
            h(Button, { onClick: () => openSession(row.id) }, '打开')),
          row.cwd ? h('div', { style: { ...css.hint, ...mono } }, row.cwd) : null,
          row.tasks.length
            ? h('ul', { style: { margin: 0, paddingLeft: 18, lineHeight: 1.65 } }, row.tasks.slice(0, 8).map(task =>
                h('li', { key: task.id, style: task.done ? css.done : null }, task.text)))
            : h('div', { style: css.hint }, '还没有总结。'))))
    }

    function BoardPageIcon() {
      return h('svg', { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 1.75, y: 2.25, width: 12.5, height: 9, rx: 1.4, stroke: 'currentColor', strokeWidth: 1.3 }),
        h('path', { d: 'M4.5 5.75h7M4.5 8.25h4.5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
        h('path', { d: 'M5.75 11.25 5 14l2.5-1.5', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    /* ------------------------------------------------------------------ setup */

    function apply(ctx) {
      ctxRef = ctx
      const slots = ctx.slots || ctx.get?.('slots')
      if (!slots) return

      try {
        slots.inject('main', () => slots.register({ name: 'main', key: PAGE_ID, locale: NS }, BoardPage))
        slots.inject('sidebar.panellist', () => slots.register({
          name: 'sidebar.panellist',
          id: PAGE_ID,
          order: 60,
          label: () => '会话白板',
          locale: NS,
        }, BoardPageIcon))
      } catch (error) { ctx.logger?.('session-board')?.warn?.(`page: ${String(error)}`) }

      try {
        if (typeof ctx.inject === 'function') {
          ctx.inject(['sidebarRightTabs'], (scope) => {
            const tabs = scope.sidebarRightTabs
            if (!tabs || typeof tabs.register !== 'function') return
            scope.effect(() => tabs.register({
              id: TAB_ID,
              kind: TAB_ID,
              title: () => '白板',
              guide: [{
                id: TAB_ID,
                order: 30,
                title: () => '白板',
                description: () => '本对话的任务清单，以及按轮次折叠/复原',
              }],
            }))
            slots.inject('sidebar.right.pane.tab', () => slots.register({
              name: 'sidebar.right.pane.tab',
              key: TAB_ID,
              locale: NS,
            }, BoardPanel))
          })
        }
      } catch (error) { ctx.logger?.('session-board')?.warn?.(`tab: ${String(error)}`) }

      try {
        slots.inject('sidebar.workspaces.session.menu.item', () => slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'dsh-session-board.transfer',
          order: 600,
          locale: NS,
        }, TransferMenuRow))
        slots.inject('sidebar.workspaces.session.menu.item', () => slots.register({
          name: 'sidebar.workspaces.session.menu.item',
          id: 'dsh-session-board.fork',
          order: 610,
          locale: NS,
        }, ForkMenuRow))
        slots.inject('shell.overlay', () => slots.register({
          name: 'shell.overlay',
          id: 'dsh-session-board.dialog',
          locale: NS,
        }, DialogHost))
      } catch (error) { ctx.logger?.('session-board')?.warn?.(`menu: ${String(error)}`) }
    }

    var module = { exports: {} }
    module.exports.apply = apply
    module.exports.inject = ['slots', 'sessions', 'sidebarRight', 'uiWorkspace']
    return module.exports
  },
})
