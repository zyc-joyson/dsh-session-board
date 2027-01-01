/**
 * dsh-session-board — Host half.
 *
 * Two capabilities, one storage file and one HTTP surface under `/dsh-session-board`:
 *  1. A per-Session "summary whiteboard": an ordered task list that the user can edit
 *     by hand and that the configured model can regenerate from the Session log.
 *  2. Moving or copying a conversation into other workspaces. A Session's workspace
 *     membership is validated against the cwd recorded in its immutable header, so a
 *     real move is a seeded copy created in the target directory; `move` additionally
 *     archives the source Session.
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { buildBundle, injectBundle, writeBundle } from './handoff.js'

export const name = '@zyc-joyson/dsh-session-board'
export const inject = [
  'webServer',
  'tools',
  'sessions',
  'workspaceRegistry',
  'agents',
  'agentDefaultModel',
  'llm',
  'sessionProjections',
  'sessionQuery',
  'agentPresets',
  'sessionTitle',
]

const PREFIX = '/dsh-session-board'
const SEP = '·'

let config = {}
let ctxRef

/* ------------------------------------------------------------------ storage */

function homeDir() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

function dataDir() {
  return config.dataDir || path.join(homeDir(), 'session-board')
}

function boardsFile() {
  return path.join(dataDir(), 'boards.json')
}

function emptyStore() {
  return { version: 1, sessions: {} }
}

function readStore() {
  try {
    const raw = fs.readFileSync(boardsFile(), 'utf8')
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || typeof parsed.sessions !== 'object' || parsed.sessions === null) {
      return emptyStore()
    }
    return parsed
  } catch {
    return emptyStore()
  }
}

function writeStore(store) {
  fs.mkdirSync(dataDir(), { recursive: true })
  const target = boardsFile()
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8')
  fs.renameSync(tmp, target)
}

/* ------------------------------------------------------------------ helpers */

function textOf(value, depth = 0) {
  if (value === null || value === undefined || depth > 6) return ''
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(item => textOf(item, depth + 1)).filter(Boolean).join('\n')
  if (typeof value !== 'object') return ''
  const record = value
  if (typeof record.text === 'string' && (record.type === 'text' || record.type === undefined)) return record.text
  const parts = []
  for (const key of ['content', 'blocks', 'message', 'parts']) {
    if (key in record) {
      const text = textOf(record[key], depth + 1)
      if (text) parts.push(text)
    }
  }
  return parts.join('\n')
}

function transcriptOf(session, limit = 24000) {
  return transcriptOfEvents(session?.events, limit)
}

function transcriptOfEvents(events, limit = 24000) {
  const list = Array.isArray(events) ? events : []
  const lines = []
  for (const event of list) {
    const type = event?.type
    if (type !== 'user/message' && type !== 'assistant/message') continue
    const text = textOf(event.data ?? event).trim()
    if (!text) continue
    const who = type === 'user/message' ? '用户' : '助手'
    lines.push(`${who}: ${text.length > 2000 ? `${text.slice(0, 2000)}…` : text}`)
  }
  const joined = lines.join('\n\n')
  return joined.length > limit ? joined.slice(-limit) : joined
}

/** Open a Session observation, which also works for a cold Session. */
async function observe(ctx, sessionId) {
  const query = ctx.get('sessionQuery')
  if (query === undefined || typeof query.observeSession !== 'function') {
    throw new Error('这个 DSH 版本没有提供会话读取服务（sessionQuery）')
  }
  return await query.observeSession(sessionId)
}

function disposeObservation(observed) {
  try {
    if (typeof observed?.[Symbol.dispose] === 'function') observed[Symbol.dispose]()
    else if (typeof observed?.dispose === 'function') observed.dispose()
  } catch { /* already released */ }
}

function sessionTitle(session) {
  const header = session?.header
  const candidates = [header?.title, session?.title, header?.displayTitle]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate
  }
  // A conversation's title is a Session projection (`title`), not a header field.
  try {
    const projections = ctxRef?.get?.('sessionProjections')
    const state = projections?.stateOf?.(session, 'title')
    for (const key of ['title', 'value', 'text']) {
      const value = state?.[key]
      if (typeof value === 'string' && value.trim()) return value
    }
  } catch { /* projections unavailable */ }
  return undefined
}

function sessionCwd(session) {
  const cwd = session?.header?.cwd
  return typeof cwd === 'string' ? cwd : undefined
}

function liveSessions(ctx) {
  try {
    const sessions = ctx.get('sessions')
    return sessions?.list?.() ?? []
  } catch {
    return []
  }
}

function liveSession(ctx, id) {
  try {
    return ctx.get('sessions')?.get?.(id)
  } catch {
    return undefined
  }
}

function listWorkspaces(ctx) {
  try {
    const registry = ctx.get('workspaceRegistry')
    const all = registry?.list?.() ?? []
    return all.map(workspace => ({
      id: String(workspace.id),
      title: workspace.title,
      // 0.4: a workspace owns an environment; its main directory replaces the old `workspace.path`
      path: registry.environments?.mainDirectory?.(workspace.defaultEnvironmentId) ?? workspace.path,
    }))
  } catch {
    return []
  }
}

function boardOf(store, sessionId) {
  const board = store.sessions[sessionId]
  if (!board) return { tasks: [], updatedAt: null }
  const value = {
    tasks: Array.isArray(board.tasks) ? board.tasks : [],
    updatedAt: board.updatedAt ?? null,
  }
  // 0.4 validates tool output as lossless JSON and rejects explicit `undefined` values.
  // A freshly created board (for example through session_board_set) has no title/cwd yet.
  if (board.title !== undefined) value.title = board.title
  if (board.cwd !== undefined) value.cwd = board.cwd
  return value
}

function normalizeTasks(input) {
  const list = Array.isArray(input) ? input : []
  return list
    .map((task) => {
      if (typeof task === 'string') return { id: randomUUID(), text: task.trim(), done: false }
      if (!task || typeof task !== 'object') return null
      const text = typeof task.text === 'string' ? task.text.trim() : ''
      if (!text) return null
      const status = task.status === 'done' || task.status === 'doing' || task.status === 'todo'
        ? task.status
        : undefined
      return {
        id: typeof task.id === 'string' && task.id ? task.id : randomUUID(),
        text,
        done: status === undefined ? task.done === true : status === 'done',
        ...(status === undefined ? {} : { status }),
        ...(typeof task.note === 'string' && task.note.trim() ? { note: task.note.trim() } : {}),
      }
    })
    .filter(Boolean)
}

function publicState(ctx) {
  const store = readStore()
  const workspaces = listWorkspaces(ctx)
  const workspaceOfPath = new Map(workspaces.map(workspace => [workspace.path, workspace]))
  const registry = ctx.get('workspaceRegistry')
  const sessions = {}
  for (const session of liveSessions(ctx)) {
    const id = String(session.id ?? session.sessionId ?? '')
    if (!id) continue
    const cwd = sessionCwd(session)
    // 0.4: membership is a registry fact (`resolveBySession`), not "header cwd === workspace dir".
    let workspaceId
    try {
      workspaceId = registry?.resolveBySession?.(id)?.id
    } catch { /* fall through to the directory match */ }
    if (workspaceId === undefined && cwd !== undefined) workspaceId = workspaceOfPath.get(cwd)?.id
    sessions[id] = {
      title: sessionTitle(session),
      cwd,
      workspaceId: workspaceId === undefined ? undefined : String(workspaceId),
    }
  }
  const boards = {}
  for (const [id, board] of Object.entries(store.sessions)) {
    boards[id] = boardOf(store, id)
  }
  return {
    sessions,
    boards,
    workspaces,
    archived: [...(ctx.get('workspaceRegistry')?.archivedSessionIds ?? [])],
    dataDir: dataDir(),
  }
}

/* ------------------------------------------------------------- summarization */

function extractJson(text) {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const body = (fenced ? fenced[1] : trimmed).trim()
  // Try the whole payload first: a board answer is an object that also contains arrays,
  // so slicing from the first `[` would cut the object open and fail to parse.
  const attempts = [body]
  const objectStart = body.indexOf('{')
  const objectEnd = body.lastIndexOf('}')
  if (objectStart >= 0 && objectEnd > objectStart) attempts.push(body.slice(objectStart, objectEnd + 1))
  const arrayStart = body.indexOf('[')
  const arrayEnd = body.lastIndexOf(']')
  if (arrayStart >= 0 && arrayEnd > arrayStart) attempts.push(body.slice(arrayStart, arrayEnd + 1))
  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate)
    } catch { /* try the next shape */ }
  }
  return undefined
}

async function summarize(ctx, sessionId, options = {}) {
  const observed = await observe(ctx, sessionId)
  let events
  try {
    events = Array.isArray(observed.events) ? observed.events : []
  } finally {
    disposeObservation(observed)
  }

  let window = events
  const startSeq = Number(options.start)
  const endSeq = Number(options.end)
  if (Number.isFinite(startSeq) && Number.isFinite(endSeq)) {
    window = events.filter(event => event.seq >= startSeq && event.seq <= endSeq)
  } else if (Number.isFinite(Number(options.recent)) && Number(options.recent) > 0) {
    const prompts = events.filter(event => event.type === 'user/message' && event.data?.source?.kind === 'user')
    const cut = prompts[Math.max(0, prompts.length - Number(options.recent))]
    if (cut !== undefined) window = events.filter(event => event.seq >= cut.seq)
  }

  const transcript = transcriptOfEvents(window)
  if (!transcript.trim()) throw new Error('这个范围里没有可读的对话内容')

  const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
  if (!selection?.provider || !selection?.model) throw new Error('没有找到当前模型，无法总结')

  const { BlockAssembler } = await import('@deepseek-ai/dsh-llm')
  const assembler = new BlockAssembler()
  const style = options.style === 'board' ? 'board' : 'tasks'
  const instructions = style === 'board'
    ? [
        '下面是一段 DSH 会话记录。请把它整理成看板：已完成 / 进行中 / 待办。',
        '每项一句话，动词开头，具体到对象；已完成的只列真正做完的；待办只列对话里明确还没做的。',
        '各分组最多 6 项，没有就留空数组。',
        '只输出 JSON 对象：{"done": [{"text": "…"}], "doing": [{"text": "…"}], "todo": [{"text": "…"}]}',
      ]
    : [
        '下面是一段 DSH 会话记录。请把它整理成"这段对话做了哪几项任务"的清单。',
        '要求：每项一句话，动词开头，具体到对象（文件、页面、插件、命令）；合并重复工作；',
        '只列已经发生的事，不要建议、不要计划、不要复述闲聊。最多 8 项。',
        '只输出 JSON 数组，元素形如 {"text": "…"}。',
      ]
  const messages = [{
    role: 'user',
    content: [{ type: 'text', text: [...instructions, '', '会话记录：', transcript].join('\n') }],
  }]
  // A reasoning model can burn the whole budget before writing prose: start generous and
  // retry once with more room when the first attempt ends truncated with no text.
  const streamOnce = async (maxTokens) => {
    const local = new (assembler.constructor)()
    for await (const chunk of ctx.llm.stream({
      provider: selection.provider,
      model: selection.model,
      messages,
      maxTokens,
      signal: AbortSignal.timeout(120_000),
    })) {
      local.push(chunk)
    }
    const produced = local.blocks()
      .filter(block => block?.type === 'text' && typeof block.text === 'string')
      .map(block => block.text)
      .join('\n')
    return { text: produced, finish: local.finish }
  }
  let attempt = await streamOnce(4000)
  if (!attempt.text.trim() && attempt.finish?.kind === 'max-tokens') {
    attempt = await streamOnce(9000)
  }
  const text = attempt.text
  const parsed = extractJson(text)
  let tasks
  if (style === 'board' && parsed !== undefined && !Array.isArray(parsed)) {
    const group = (key, status) => (Array.isArray(parsed[key]) ? parsed[key] : [])
      .map(item => ({ ...(typeof item === 'string' ? { text: item } : item), status }))
    tasks = normalizeTasks([...group('done', 'done'), ...group('doing', 'doing'), ...group('todo', 'todo')])
  } else {
    tasks = normalizeTasks(Array.isArray(parsed) ? parsed : parsed?.tasks)
  }
  if (tasks.length === 0) {
    throw new Error(attempt.finish?.kind === 'max-tokens'
      ? '模型把额度用完了（推理占满），没写出正文；再点一次，或换一个非推理模型'
      : '模型没有返回可解析的任务清单')
  }
  return { tasks, raw: text }
}

/**
 * DSH records injected context (runtime reminders, skill catalogs, timestamps, mnemon
 * snapshots...) as `user/message` events inside the same turn as the user's prompt.
 * Only a message whose source is the user starts a new turn; everything else belongs
 * to the turn that is already open.
 */
function isUserPromptEvent(event) {
  return event?.type === 'user/message' && event?.data?.source?.kind === 'user'
}

/**
 * Turns as two views of the same history:
 *  - `original` — what the append-only log recorded, i.e. what the chat UI shows;
 *  - `visible`  — what the model's surface currently holds, i.e. after replacements.
 * A turn is a user message plus everything up to the next user message.
 */
export async function turnsOf(ctx, sessionId) {
  const live = ctx.get('sessions').get(sessionId)
  const observed = await observe(ctx, sessionId)
  try {
    const events = Array.isArray(observed.events) ? observed.events : []
    const bySeq = new Map()
    for (const event of events) bySeq.set(event.seq, event)
    const eventOf = seq => (live?.eventAt ? (live.eventAt(seq) ?? bySeq.get(seq)) : bySeq.get(seq))
    // A replacement may itself shadow an earlier replacement; follow the chain down to the
    // append-origin events, which are what the chat transcript still shows.
    const originalTextOf = (seq, depth = 0) => {
      if (depth > 8) return ''
      const event = eventOf(seq)
      if (event === undefined) return ''
      const op = event.surfaceOp
      if (op !== undefined && op !== 'append' && Array.isArray(event.sourceEventSeqs)) {
        return event.sourceEventSeqs.map(inner => originalTextOf(inner, depth + 1)).filter(Boolean).join('\n\n')
      }
      return textOf(event.data ?? event)
    }

    const surface = live !== undefined && Array.isArray(live.surface?.nodes) ? live.surface.nodes : null
    const source = surface ?? events.filter(event => event.surfaceOp === 'append').map(event => event.seq)

    // Old/imported logs may have no explicit source kinds. Keep the old split behaviour
    // there instead of returning zero turns.
    const hasUserPrompts = source.some(seq => isUserPromptEvent(eventOf(seq)))
    const startsTurn = event => event.type === 'user/message' && (!hasUserPrompts || isUserPromptEvent(event))

    const turns = []
    let current
    const close = () => { if (current !== undefined) turns.push(current) }

    for (const seq of source) {
      const event = eventOf(seq)
      if (event === undefined) continue
      if (startsTurn(event)) {
        close()
        current = {
          startSeq: seq,
          endSeq: seq,
          sourceKind: event.data?.source?.kind,
          original: textOf(event.data ?? event).trim(),
          visible: '',
          replaced: event.surfaceOp !== 'append' && event.surfaceOp !== undefined,
          shadowed: [],
        }
        if (current.replaced) {
          const shadowed = event.sourceEventSeqs ?? []
          current.shadowed = shadowed
          current.original = shadowed.map(inner => originalTextOf(inner)).filter(Boolean).join('\n\n').trim()
        }
        current.visible = current.replaced ? textOf(event.data ?? event).trim() : current.original
        continue
      }
      if (current === undefined) continue
      current.endSeq = seq
      // Injected user/message context stays inside the turn for range selection, but it
      // is not part of the exchange shown/exported as the user's words.
      if (event.type === 'user/message') continue
      if (event.type === 'assistant/message') {
        const text = textOf(event.data ?? event).trim()
        if (text) {
          current.visible = current.visible ? `${current.visible}\n\n${text}` : text
          if (!current.replaced) current.original = current.original ? `${current.original}\n\n${text}` : text
        }
      }
      if (event.type === 'tool/result') {
        const text = textOf(event.data ?? event).trim()
        if (text) {
          const block = `〔工具结果〕${text.slice(0, 200)}`
          current.visible = current.visible ? `${current.visible}\n${block}` : block
          if (!current.replaced) current.original = current.original ? `${current.original}\n${block}` : block
        }
      }
    }
    close()

    const real = turns.filter(turn => turn.sourceKind === 'user')
    const shown = hasUserPrompts && real.length > 0 ? real : turns
    return shown.map((turn, index) => ({
      index: index + 1,
      sourceKind: turn.sourceKind,
      startSeq: turn.startSeq,
      endSeq: turn.endSeq,
      original: turn.original.slice(0, 400),
      visible: turn.visible.slice(0, 400),
      replaced: turn.replaced === true,
      // A restore is also a replacement; only the collapse marker means "hidden from the model".
      kind: turn.replaced === true
        ? (turn.visible.startsWith('（这里原本有') ? 'folded' : 'restored')
        : 'normal',
      ...(live === undefined ? { note: '会话未打开，只读原文视图' } : {}),
    }))
  } finally {
    disposeObservation(observed)
  }
}


/**
 * Fork points for a conversation: one row per exchange.
 *
 * A cut is an inclusive event prefix, so the natural point to branch from is the
 * assistant reply that finished a turn: the child keeps that whole exchange and
 * continues from there. A turn whose reply never landed offers its user message
 * instead, which the Host balances into a closed turn on its own.
 */
export async function timelineOf(ctx, sessionId) {
  const observed = await observe(ctx, sessionId)
  try {
    const events = Array.isArray(observed.events) ? observed.events : []
    // One point per prompt the user actually typed. A prompt's cut is the event just
    // before the next prompt, so the child keeps that whole exchange; the last prompt
    // cuts at the newest event.
    const prompts = []
    const candidates = []
    events.forEach((event, index) => {
      if (event?.type === 'user/message' && isUserPromptEvent(event)) candidates.push({ event, index })
    })
    // Fall back to every user/message only for old logs without source kinds.
    if (candidates.length === 0) {
      events.forEach((event, index) => { if (event?.type === 'user/message') candidates.push({ event, index }) })
    }
    candidates.forEach(({ event, index }) => {
      const label = cleanPreview(textOf(event.data ?? event))
      if (label) prompts.push({ index, label })
    })
    const turns = []
    prompts.forEach((prompt, position) => {
      const next = prompts[position + 1]
      const cutIndex = next === undefined ? events.length - 1 : Math.max(prompt.index, next.index - 1)
      const seq = events[cutIndex]?.seq
      if (seq === undefined) return
      if (turns.length > 0 && turns[turns.length - 1].seq === seq) return
      turns.push({ seq, label: prompt.label })
    })
    return turns
  } finally {
    disposeObservation(observed)
  }
}

/**
 * A user message often opens with injected reminders and timestamps; a fork point
 * should read as the sentence the user typed, not as harness metadata.
 */
function cleanPreview(text) {
  let value = String(text ?? '')
  value = value.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, ' ')
  value = value.replace(/<[^>]{0,300}>/g, ' ')
  const noise = /^(time sampled|elapsed since|current |you are |image tools|configured image|unless the user|subscription parameters|minimal calls|browser time zone|approval prompts|the user changed)/i
  const lines = value.split('\n').map(line => line.trim()).filter(line => line && !noise.test(line))
  value = lines.join(' ').replace(/\s+/g, ' ').trim()
  return value.length > 72 ? `${value.slice(0, 72)}…` : value
}

/**
 * Resolve the Agent preset a conversation runs, so a copied conversation keeps its
 * tools and skills. `presetForObservation` is internal to the session controller in
 * this release, so this reads the same preset projection through `agentPresets`.
 */
async function presetComposition(ctx, sessionId) {
  const presets = ctx.get('agentPresets')
  const live = liveSession(ctx, sessionId)
  if (presets === undefined || live === undefined) return undefined
  try {
    const presetId = typeof presets.presetForSession === 'function'
      ? presets.presetForSession(live)
      : undefined
    const resolved = await presets.resolve(presetId)
    if (resolved === undefined || resolved === null || resolved.id === undefined) return undefined
    return {
      agentPreset: resolved.id,
      setup: async (agentCtx) => { await presets.mount(agentCtx, resolved.id) },
    }
  } catch {
    return undefined
  }
}

/**
 * Collapse a surface range into one placeholder message. The originals stay in the
 * append-only log; only the model-visible surface loses them. The chat UI keeps
 * rendering the transcript, so this is a model-side operation only.
 */
async function collapseRange(ctx, sessionId, start, end) {
  const live = ctx.get('sessions').get(sessionId)
  if (live === undefined) throw new Error('会话没有打开，先打开它再折叠')
  const rawNodes = Array.isArray(live.surface?.nodes) ? live.surface.nodes : []
  // A surface node can itself be a range (a previous replacement over several seqs); flatten it
  // so selection, shadowing and `sourceEventSeqs` always deal in plain numbers.
  const nodes = []
  for (const node of rawNodes) {
    if (Array.isArray(node)) nodes.push(...node)
    else nodes.push(node)
  }
  const from = nodes.indexOf(start)
  const requested = nodes.indexOf(end)
  if (from < 0) throw new Error(`选区不在当前表面里（start=${start}）`)
  // A reply can land after the caller read its turn list, so the requested end may sit
  // mid-turn. Snap forward to the node before the next user message (or the surface end):
  // collapsing half an exchange would leave the reply visible to the model.
  let last = requested < 0 ? from : Math.max(from, requested)
  for (let index = last + 1; index < nodes.length; index += 1) {
    const next = live.eventAt(nodes[index])
    // Injected reminders are user messages too; only a real user prompt starts a new turn.
    if (next?.type === 'user/message' && next.data?.source?.kind === 'user') break
    last = index
  }
  const endSeq = nodes[last]
  // Fold one turn at a time, each into its own placeholder over that turn's own range. A single
  // placeholder spanning several turns cannot be undone in place (one node must expand back into
  // many), which is what made restore scramble the order; per-turn placeholders keep a 1:1
  // replacement, so restore is a plain in-place swap.
  const isPrompt = (seq) => {
    const item = live.eventAt(seq)
    return item?.type === 'user/message' && item?.data?.source?.kind === 'user'
  }
  const segments = []
  let segmentStart = from
  for (let index = from + 1; index <= last; index += 1) {
    if (isPrompt(nodes[index])) {
      segments.push([segmentStart, index - 1])
      segmentStart = index
    }
  }
  segments.push([segmentStart, last])

  // The final segment can be just a prompt: the reply has not landed yet (still generating).
  // Folding that would leave the reply outside the placeholder, which reads to the model as
  // "answers with no questions". Refuse instead of producing a half-folded exchange.
  const tailSegment = segments[segments.length - 1]
  if (tailSegment[0] === tailSegment[1] && isPrompt(nodes[tailSegment[0]])) {
    throw new Error('这一轮的回答还没落盘（可能仍在生成）：等它回复结束后再折叠，否则回答会留在折叠之外')
  }

  const created = []
  const at = Date.now()
  let shadowedCount = 0
  for (const [segmentFrom, segmentTo] of segments) {
    const shadowed = nodes.slice(segmentFrom, segmentTo + 1)
    const turns = shadowed.filter(seq => isPrompt(seq)).length || 1
    const text = `（这里原本有 ${turns} 段对话，已折叠；原文仍在日志里，可在白板里复原）`
    const record = live.append('user/message', {
      content: [{ type: 'text', text }],
      source: { kind: 'user', rpcId: `collapse-${at}-${created.length}` },
      role: 'user',
      id: randomUUID(),
    }, {
      surfaceOp: { op: 'replace', startSeq: nodes[segmentFrom], endSeq: nodes[segmentTo] },
      sourceEventSeqs: shadowed,
    })
    created.push({ seq: record.seq, shadowed: shadowed.length, turns })
    shadowedCount += shadowed.length
  }
  return {
    seq: created[0]?.seq,
    created,
    shadowedCount,
    turns: segments.length,
  }
}

/**
 * Put text back where a replacement stands. Structure is not restored: the whole span
 * comes back as one message, because the log is append-only and the replacement stays.
 */
async function restoreReplacement(ctx, sessionId, seq) {
  const live = ctx.get('sessions').get(sessionId)
  if (live === undefined) throw new Error('会话没有打开，先打开它再复原')
  const event = live.eventAt(seq)
  if (event === undefined) throw new Error('找不到这条替换记录')
  if (event.surfaceOp === 'append' || event.surfaceOp === undefined) throw new Error('这条不是替换件，无法复原')
  const sources = Array.isArray(event.sourceEventSeqs) ? event.sourceEventSeqs : []
  // A per-turn placeholder covers exactly one turn, so restore is a 1:1 in-place swap: the turn's
  // own text goes back where it was. Order, position and turn count all stay as they were; only
  // the structure inside the turn (tool cards, separate reply steps) becomes plain text.
  const pieces = []
  for (const source of sources) {
    const item = live.eventAt(source)
    if (item === undefined) continue
    const text = String(textOf(item.data ?? {})).trim()
    if (text !== '') pieces.push(text)
  }
  if (pieces.length === 0) throw new Error('替换件没有记录原文，无法复原')
  const joined = pieces.join('\n\n')
  const text = joined.length > 40000
    ? `${joined.slice(0, 40000)}\n…（复原内容过长，已截断 ${joined.length - 40000} 字）`
    : joined
  const record = live.append('user/message', {
    content: [{ type: 'text', text }],
    source: { kind: 'user', rpcId: `restore-${Date.now()}` },
    role: 'user',
    id: randomUUID(),
  }, {
    surfaceOp: { op: 'replace', startSeq: seq, endSeq: seq },
    sourceEventSeqs: [seq],
  })
  return {
    seq: record.seq,
    restored: 1,
    restoredLength: text.length,
  }
}
async function transfer(ctx, { sessionId, workspaceIds, mode }) {
  const registry = ctx.get('workspaceRegistry')
  const agents = ctx.get('agents')
  if (!registry || !agents) throw new Error('当前 profile 缺少会话或工作区服务')

  const targets = []
  for (const workspaceId of Array.isArray(workspaceIds) ? workspaceIds : []) {
    const workspace = registry.get(workspaceId)
    if (workspace === undefined) throw new Error(`找不到工作区 ${workspaceId}`)
    targets.push(workspace)
  }
  if (targets.length === 0) throw new Error('没有选择目标工作区')

  const observed = await observe(ctx, sessionId)
  let created = []
  try {
    const events = observed.events
    const boundary = events?.at(-1)?.seq
    if (boundary === undefined) throw new Error('这个会话还没有可复制的历史')
    let sourceEventTitle
    for (let index = events.length - 1; index >= 0; index--) {
      const event = events[index]
      if (event?.type === 'session/title' && typeof event?.data?.title === 'string' && event.data.title.trim()) {
        sourceEventTitle = event.data.title
        break
      }
    }
    const composition = await presetComposition(ctx, sessionId)
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.() ?? {}

    for (const workspace of targets) {
      const childId = `session-${randomUUID()}`
      const targetPath = registry.environments?.mainDirectory?.(workspace.defaultEnvironmentId) ?? workspace.path
      if (typeof targetPath !== 'string' || targetPath.length === 0) {
        throw new Error(`工作区 ${workspace.title} 没有可用目录`)
      }
      const child = await observed.data.fork(childId, {
        at: boundary,
        meta: {
          cwd: targetPath,
          ...(composition?.agentPreset === undefined ? {} : { agentPreset: composition.agentPreset }),
        },
      })
      await agents.createFromData(child, {
        ...(selection.provider === undefined || selection.model === undefined
          ? {}
          : { agentOptions: { provider: selection.provider, model: selection.model } }),
        ...(composition?.setup === undefined ? {} : { setup: composition.setup }),
      })
      await workspace.attachSession(childId)
      // A copy keeps the source's first messages, so its derived title is identical; without a
      // suffix the sidebar shows several indistinguishable conversations.
      try {
        const titles = ctx.get('sessionTitle')
        let base
        try {
          const source = ctx.get('sessions')?.get?.(sessionId)
          const sourceTitle = source === undefined ? undefined : await titles?.get?.(source)
          if (typeof sourceTitle?.title === 'string' && sourceTitle.title.trim()) base = sourceTitle.title
        } catch { /* fall back below */ }
        base = (base ?? sourceEventTitle ?? sessionTitle(liveSession(ctx, sessionId)) ?? '会话').replace(/（副本(?: \d+)?）$/, '')
        const child = ctx.get('agents')?.get?.(childId)?.session
        if (titles !== undefined && typeof titles.rename === 'function') {
          if (child !== undefined) await titles.rename(child, `${base}（副本）`)
          else await titles.rename(childId, `${base}（副本）`)
        }
      } catch { /* the copy still works without a rename */ }
      created.push({ sessionId: childId, workspaceId: String(workspace.id), workspaceTitle: workspace.title })
    }
  } finally {
    disposeObservation(observed)
  }

  if (mode === 'move') {
    const registryArchive = registry.archiveSession
    if (typeof registryArchive !== 'function') {
      throw new Error('这个版本的工作区服务没有归档接口，已复制但没有归档原会话')
    }
    await registryArchive.call(registry, sessionId)
  }

  return { created, mode: mode === 'move' ? 'move' : 'copy' }
}

/* ---------------------------------------------------------------- HTTP layer */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

async function readBody(req) {
  // The desktop host may hand this handler either a Fetch-style request or a Node stream;
  // try the shapes it can have, newest first, so a POST never silently arrives empty.
  try {
    if (typeof req.json === 'function') {
      const value = await req.json()
      return value && typeof value === 'object' ? value : {}
    }
  } catch { /* fall through to the stream shape */ }

  const collect = async () => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    return Buffer.concat(chunks.map(chunk => Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))).toString('utf8')
  }

  let raw = ''
  try {
    raw = await collect()
  } catch {
    raw = ''
  }
  if (!raw) {
    raw = await new Promise((resolve) => {
      let text = typeof req.rawBody === 'string' ? req.rawBody : ''
      if (text) return resolve(text)
      req.on('data', (chunk) => { text += chunk })
      req.on('end', () => resolve(text))
      req.on('error', () => resolve(text))
      setTimeout(() => resolve(text), 1500)
    })
  }
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return {}
  }
}

function localOnly(req) {
  const address = req.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

/* --------------------------------------------------------------------- tools */

function toolOutput(render) {
  return {
    schema: { type: 'object', additionalProperties: true },
    render: (_args, value) => [{ type: 'text', text: render(value) }],
  }
}

const tools = [
  {
    name: 'session_board_get',
    description: 'Read the summary whiteboard (task list) of one conversation. Omit sessionId to read every stored board.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { sessionId: { type: 'string', description: 'Session id; omit to list all boards.' } },
    },
    output: toolOutput(value => JSON.stringify(value).slice(0, 4000)),
    execute: async (args, ctx) => {
      const store = readStore()
      const target = args?.sessionId ?? args?.__self
      if (!target) {
        return {
          boards: Object.entries(store.sessions).map(([id, board]) => ({
            sessionId: id,
            title: board.title,
            tasks: boardOf(store, id).tasks,
            updatedAt: board.updatedAt ?? null,
          })),
        }
      }
      return { sessionId: target, ...boardOf(store, target) }
    },
  },
  {
    name: 'session_board_set',
    description: 'Replace the task list of a conversation whiteboard. Tasks are ordered; each is { text, done?, note? }.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['tasks'],
      properties: {
        sessionId: { type: 'string' },
        tasks: { type: 'array', items: { type: 'object', additionalProperties: true } },
        title: { type: 'string' },
      },
    },
    output: toolOutput(value => `已保存 ${value.tasks.length} 项任务`),
    execute: async (args, ctx) => {
      const store = readStore()
      const target = args.sessionId ?? args.__self
      const session = liveSession(ctx, target)
      const tasks = normalizeTasks(args.tasks)
      store.sessions[target] = {
        ...(store.sessions[target] ?? {}),
        tasks,
        title: args.title ?? sessionTitle(session) ?? store.sessions[target]?.title,
        cwd: sessionCwd(session) ?? store.sessions[target]?.cwd,
        updatedAt: new Date().toISOString(),
      }
      writeStore(store)
      return { sessionId: target, tasks }
    },
  },
  {
    name: 'session_board_summarize',
    description: 'Regenerate the whiteboard task list of one conversation from its session log with the current model.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        sessionId: { type: 'string', description: 'Defaults to this conversation.' },
        start: { type: 'number', description: 'First event seq of the range to summarize.' },
        end: { type: 'number', description: 'Last event seq of the range to summarize.' },
        recent: { type: 'number', description: 'Summarize only the last N user prompts.' },
        style: { type: 'string', enum: ['tasks', 'board'], description: 'tasks = a flat list; board = done/doing/todo.' },
      },
    },
    output: toolOutput(value => value.tasks.map(task => `- ${task.text}`).join('\n')),
    execute: async (args, ctx) => {
      const target = args.sessionId ?? args.__self
      const { tasks } = await summarize(ctx, target, args)
      return { sessionId: target, tasks }
    },
  },
  {
    name: 'session_move_workspace',
    description: 'Copy one conversation into other workspaces (mode "copy"), or copy it and archive the original (mode "move").',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['sessionId', 'workspaceIds'],
      properties: {
        sessionId: { type: 'string' },
        workspaceIds: { type: 'array', items: { type: 'string' } },
        mode: { type: 'string', enum: ['copy', 'move'] },
      },
    },
    output: toolOutput(value => value.created.map(item => `${item.workspaceTitle} → ${item.sessionId}`).join('\n')),
    execute: async (args, ctx) => transfer(ctx, args),
  },
  {
    name: 'session_board_whoami',
    description: 'Report which conversation this agent is running in, so it never confuses itself with a copy.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: toolOutput(value => JSON.stringify(value)),
    execute: async (args, ctx, input) => {
      const agent = input?.agent
      const sessionId = agent?.id ?? agent?.session?.id ?? agent?.sessionId
      return {
        sessionId: sessionId === undefined ? null : String(sessionId),
        agentKeys: agent === undefined || agent === null ? [] : Object.keys(agent),
      }
    },
  },
]

/* ---------------------------------------------------------------------- entry */

export function apply(ctx, pluginConfig) {
  config = pluginConfig || {}
  ctxRef = ctx
  const logger = ctx.logger?.('session-board')
  try {
    fs.mkdirSync(dataDir(), { recursive: true })
  } catch (error) {
    logger?.warn?.(`cannot create ${dataDir()}: ${String(error)}`)
  }

  if (ctx.get('tools') !== undefined) {
    for (const tool of tools) {
      ctx.effect(() => ctx.tools.register({
        ...tool,
        execute: async (args, input) => tool.execute({ ...(args ?? {}), __self: input?.agent?.id }, ctx, input),
      }))
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX,
    handler: async (req, res) => {
      try {
        if (!localOnly(req)) return sendJson(res, 403, { ok: false, error: 'local access only' })
        const url = new URL(req.url || '/', 'http://127.0.0.1')
        const route = url.pathname.replace(PREFIX, '') || '/'
        const method = req.method || 'GET'

        const params = Object.fromEntries(url.searchParams)
        const parseTasks = () => {
          if (typeof params.tasks !== 'string') return []
          try { return JSON.parse(params.tasks) } catch { return [] }
        }

        if (route === '/state' || route === '/') {
          return sendJson(res, 200, { ok: true, ...publicState(ctx) })
        }
        if (route === '/probe') {
          const sessions = ctx.get('sessions')
          const rows = (sessions?.list?.() ?? []).map(session => {
            const id = String(session.id ?? session.sessionId ?? '')
            let direct
            try { direct = sessions?.get?.(id) === undefined ? 'missing' : 'ok' } catch (error) { direct = `throw:${String(error?.message ?? error)}` }
            let events = 'none'
            try {
              const live = sessions?.get?.(id)
              const list = live?.events
              if (Array.isArray(list)) {
                const types = []
                for (const event of list) {
                  const type = String(event?.type ?? '?')
                  if (!types.includes(type)) types.push(type)
                }
                events = `n=${list.length} types=${types.slice(0, 14).join('|')}`
              } else {
                events = `events:${typeof list}`
              }
            } catch (error) { events = `throw:${String(error?.message ?? error)}` }
            return { id, cwd: session?.header?.cwd, get: direct, events }
          })
          return sendJson(res, 200, { ok: true, rows })
        }
        if (route === '/workspaces') {
          return sendJson(res, 200, { ok: true, workspaces: listWorkspaces(ctx) })
        }
        if (route === '/timeline') {
          if (typeof params.sessionId !== 'string' || !params.sessionId) {
            return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
          }
          return sendJson(res, 200, { ok: true, turns: await timelineOf(ctx, params.sessionId) })
        }
        if (route === '/turns') {
          if (typeof params.sessionId !== 'string' || !params.sessionId) {
            return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
          }
          return sendJson(res, 200, { ok: true, turns: await turnsOf(ctx, params.sessionId) })
        }

        if (route === '/export' || route === '/preview') {
          const sessionId = params.sessionId
          const start = Number(params.start)
          const end = Number(params.end)
          if (typeof sessionId !== 'string' || !Number.isFinite(start) || !Number.isFinite(end)) {
            return sendJson(res, 400, { ok: false, error: 'sessionId, start and end are required' })
          }
          const channel = params.channel === 'external' ? 'external' : 'local'
          const observed = await observe(ctx, sessionId)
          let events
          try {
            events = Array.isArray(observed.events) ? observed.events : []
          } finally {
            disposeObservation(observed)
          }
          const bundle = buildBundle({
            events,
            startSeq: start,
            endSeq: end,
            title: sessionTitle(liveSession(ctx, sessionId)) ?? sessionId.slice(0, 14),
            channel,
            description: params.description,
          })
          if (route === '/preview') {
            return sendJson(res, 200, {
              ok: true,
              bytes: Buffer.byteLength(bundle.markdown, 'utf8'),
              turns: bundle.turns,
              tools: bundle.tools,
              files: bundle.files,
              redactionCounts: bundle.redactionCounts,
              redactions: bundle.redactions.slice(0, 30),
              markdown: bundle.markdown,
            })
          }
          const written = writeBundle({
            directory: path.join(homeDir(), 'session-board', 'exports'),
            bundle,
            sessionId,
          })
          return sendJson(res, 200, {
            ok: true,
            ...written,
            turns: bundle.turns,
            tools: bundle.tools,
            files: bundle.files,
            redactionCounts: bundle.redactionCounts,
            redactions: bundle.redactions.slice(0, 30),
          })
        }
        if (route === '/svc') {
          if (typeof params.sessionId === 'string') {
            const titles = ctx.get('sessionTitle')
            const live = ctx.get('sessions').get(params.sessionId)
            const out = {}
            for (const [label, subject] of [['session', live?.session ?? live], ['id', params.sessionId]]) {
              if (subject === undefined) { out[label] = 'no-subject'; continue }
              try {
                out[label] = await titles.get(subject)
              } catch (error) {
                out[label] = `error:${String(error?.message ?? error).slice(0, 120)}`
              }
            }
            return sendJson(res, 200, { ok: true, titles: out })
          }
          const names = ['sessionTitle']
          const found = {}
          for (const name of names) {
            try {
              const service = ctx.get(name)
              if (service !== undefined) {
                found[name] = Object.getOwnPropertyNames(Object.getPrototypeOf(service))
                  .filter(key => key !== 'constructor')
                  .slice(0, 20)
              }
            } catch (error) {
              found[name] = `error:${String(error?.message ?? error)}`
            }
          }
          return sendJson(res, 200, { ok: true, found })
        }

        if (route === '/reveal') {
          const file = String(params.file ?? '')
          const root = path.resolve(path.join(homeDir(), 'session-board', 'exports'))
          const resolved = path.resolve(file)
          if (!resolved.startsWith(root)) {
            return sendJson(res, 400, { ok: false, error: '只能打开导出目录里的文件' })
          }
          try {
            const { spawn } = await import('node:child_process')
            spawn('explorer.exe', ['/select,', resolved], { detached: true, stdio: 'ignore' }).unref()
            return sendJson(res, 200, { ok: true })
          } catch (error) {
            return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
          }
        }

        if (route === '/inject') {
          if (typeof params.file !== 'string'
            || (typeof params.targetSessionId !== 'string' && typeof params.newIn !== 'string')) {
            return sendJson(res, 400, { ok: false, error: 'file plus targetSessionId or newIn is required' })
          }
          return sendJson(res, 200, { ok: true, ...(await injectBundle(ctx, {
            targetSessionId: params.targetSessionId,
            newIn: params.newIn,
            visible: params.visible === 'true',
            file: params.file,
            digest: params.digest,
          })) })
        }

        if (route === '/hide') {
          const start = Number(params.start)
          const end = Number(params.end)
          if (typeof params.sessionId !== 'string' || !Number.isFinite(start) || !Number.isFinite(end)) {
            return sendJson(res, 400, { ok: false, error: 'sessionId, start and end are required' })
          }
          return sendJson(res, 200, { ok: true, ...(await collapseRange(ctx, params.sessionId, start, end)) })
        }
        if (route === '/restore') {
          const seq = Number(params.seq)
          if (typeof params.sessionId !== 'string' || !Number.isFinite(seq)) {
            return sendJson(res, 400, { ok: false, error: 'sessionId and seq are required' })
          }
          return sendJson(res, 200, { ok: true, ...(await restoreReplacement(ctx, params.sessionId, seq)) })
        }
        // --- spike only: inspect and mutate the model-visible surface -----------------
        if (route === '/spike') {
          const live = ctx.get('sessions').get(params.sessionId)
          if (live === undefined) return sendJson(res, 200, { ok: false, error: 'session is not live' })
          const keys = Object.keys(live)
          const proto = Object.getOwnPropertyNames(Object.getPrototypeOf(live))
          if (params.action === 'messages') {
            const messages = live.deriveMessages()
            const rows = messages.map((message, index) => ({
              index,
              role: message?.role,
              head: JSON.stringify(message?.content ?? '').slice(0, 90),
            }))
            return sendJson(res, 200, { ok: true, count: rows.length, rows })
          }
          if (params.action === 'nodes') {
            const nodes = Array.isArray(live.surface?.nodes) ? live.surface.nodes : []
            const rows = nodes.map((seq) => {
              let type
              let text = ''
              try {
                const event = live.eventAt(seq)
                type = event?.type
                const content = event?.data?.content ?? event?.data?.message?.content
                if (Array.isArray(content)) {
                  text = content.filter(block => block?.type === 'text').map(block => block.text).join(' ').slice(0, 70)
                }
              } catch (error) { type = `error:${String(error?.message ?? error)}` }
              return { seq, type, text }
            })
            return sendJson(res, 200, { ok: true, count: rows.length, rows })
          }
          if (params.action !== 'append') {
            return sendJson(res, 200, {
              ok: true,
              keys,
              proto,
              surfaceType: typeof live.surface,
              surfaceNodes: Array.isArray(live.surface?.nodes) ? live.surface.nodes.length : null,
              surfaceHead: Array.isArray(live.surface?.nodes) ? live.surface.nodes.slice(0, 8) : null,
              eventsLen: Array.isArray(live.events) ? live.events.length : null,
              lastSeq: Array.isArray(live.events) ? live.events.at(-1)?.seq : null,
            })
          }
          const start = Number(params.start)
          const end = Number(params.end)
          const replacement = {
            content: [{ type: 'text', text: params.text || '（占位：spike）' }],
            source: { kind: 'user', rpcId: `spike-${Date.now()}` },
            role: 'user',
            id: randomUUID(),
          }
          try {
            const appended = live.append('user/message', replacement, {
              surfaceOp: { op: 'replace', startSeq: start, endSeq: end },
              sourceEventSeqs: [start],
            })
            return sendJson(res, 200, {
              ok: true,
              appended: { seq: appended?.seq, type: appended?.type, surfaceOp: appended?.surfaceOp },
              surfaceNodes: Array.isArray(live.surface?.nodes) ? live.surface.nodes.length : null,
              surfaceTail: Array.isArray(live.surface?.nodes) ? live.surface.nodes.slice(-8) : null,
              eventsLen: Array.isArray(live.events) ? live.events.length : null,
            })
          } catch (error) {
            return sendJson(res, 200, {
              ok: false,
              error: error instanceof Error ? error.message : String(error),
              stack: error instanceof Error ? String(error.stack).slice(0, 800) : undefined,
            })
          }
        }
        if (route === '/listids') {
          const query = ctx.get('sessionQuery')
          try {
            const records = await query.listSessions()
            return sendJson(res, 200, {
              ok: true,
              count: records.length,
              ids: records.map(record => record.header?.id).filter(Boolean),
            })
          } catch (error) {
            return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
          }
        }
        if (route === '/orphans') {
          const registry = ctx.get('workspaceRegistry')
          const roots = path.join(homeDir(), 'sessions')
          const onDisk = []
          try {
            for (const bucket of fs.readdirSync(roots)) {
              const bucketPath = path.join(roots, bucket)
              let entries = []
              try { entries = fs.readdirSync(bucketPath) } catch { continue }
              for (const name of entries) {
                if (!name.startsWith('session-')) continue
                const dir = path.join(bucketPath, name)
                let modified = null
                try { modified = fs.statSync(dir).mtime.toISOString() } catch { /* ignore */ }
                onDisk.push({ id: name, bucket, modified })
              }
            }
          } catch (error) {
            return sendJson(res, 200, { ok: false, error: `cannot read sessions: ${String(error)}` })
          }
          const archived = new Set([...(registry?.archivedSessionIds ?? [])].map(String))
          const live = new Set(liveSessions(ctx).map(session => String(session.id ?? '')))
          const perWorkspace = {}
          for (const workspace of registry?.list?.() ?? []) {
            perWorkspace[String(workspace.id)] = {
              title: workspace.title,
              path: registry?.environments?.mainDirectory?.(workspace.defaultEnvironmentId) ?? workspace.path,
              sessions: [...(workspace.sessionIds ?? [])].map(String),
            }
          }
          const accounted = new Set([...live, ...archived])
          for (const workspace of Object.values(perWorkspace)) {
            for (const id of workspace.sessions) accounted.add(id)
          }
          const orphans = onDisk.filter(entry => !accounted.has(entry.id))
          return sendJson(res, 200, {
            ok: true,
            onDiskCount: onDisk.length,
            liveCount: live.size,
            archivedCount: archived.size,
            orphans,
            perWorkspace,
            recent: onDisk
              .filter(entry => entry.modified !== null && Date.parse(entry.modified) > Date.now() - 3 * 3600_000)
              .sort((a, b) => String(b.modified).localeCompare(String(a.modified))),
          })
        }

        if (route === '/archive') {
          const registry = ctx.get('workspaceRegistry')
          const archived = registry?.archivedSessionIds
          if (params.action === 'archive' && typeof params.sessionId === 'string') {
            try {
              await registry.archiveSession(params.sessionId)
              return sendJson(res, 200, { ok: true, archived: params.sessionId })
            } catch (error) {
              return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          }
          if (params.action === 'unarchive' && typeof params.sessionId === 'string') {
            try {
              await registry.unarchiveSession(params.sessionId)
              return sendJson(res, 200, { ok: true, unarchived: params.sessionId })
            } catch (error) {
              return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          }
          if (params.action === 'archive' && typeof params.sessionId === 'string') {
            try {
              await registry.archiveSession(params.sessionId)
              return sendJson(res, 200, { ok: true, archived: params.sessionId })
            } catch (error) {
              return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          }
          if (params.action === 'detail') {
            const rows = []
            for (const id of [...(registry?.archivedSessionIds ?? [])]) {
              let cwd
              let first = ''
              try {
                const observed = await observe(ctx, id)
                try {
                  cwd = observed.header?.cwd
                  const event = (observed.events ?? []).find(item => item.type === 'user/message')
                  const text = event === undefined ? '' : textOf(event.data ?? event).trim()
                  first = text.replace(/\s+/g, ' ').slice(0, 60)
                } finally {
                  disposeObservation(observed)
                }
              } catch (error) {
                first = `（读取失败：${error instanceof Error ? error.message : String(error)}）`
              }
              rows.push({ id, cwd, first })
            }
            return sendJson(res, 200, { ok: true, rows })
          }
          if (params.action === 'archive' && typeof params.sessionId === 'string') {
            try {
              await registry.archiveSession(params.sessionId)
              return sendJson(res, 200, { ok: true, archived: params.sessionId })
            } catch (error) {
              return sendJson(res, 200, { ok: false, error: error instanceof Error ? error.message : String(error) })
            }
          }
          const ids = Array.isArray(archived) ? archived : [...(archived ?? [])]
          const sessions = liveSessions(ctx).map(session => ({
            id: String(session.id ?? ''),
            cwd: session?.header?.cwd,
          }))
          return sendJson(res, 200, {
            ok: true,
            archivedCount: ids.length,
            archived: ids,
            live: sessions,
            pinned: [...(registry?.pinnedSessionIds ?? [])],
          })
        }

        if (route === '/dump') {
          const observed = await observe(ctx, params.sessionId)
          try {
            const events = observed.events ?? []
            const surface = Array.isArray(observed.surface?.nodes) ? observed.surface.nodes : null
            const sampleUser = events.find(event => event.type === 'user/message')
            const sampleAssistant = events.find(event => event.type === 'assistant/message')
            return sendJson(res, 200, {
              ok: true,
              surfaceSeqs: surface,
              header: observed.header,
              eventCount: events.length,
              tail: events.slice(-6).map(event => ({ seq: event.seq, type: event.type, keys: Object.keys(event.data ?? {}) })),
              userSample: sampleUser ? JSON.stringify(sampleUser).slice(0, 1200) : null,
              assistantKeys: sampleAssistant ? Object.keys(sampleAssistant.data ?? {}) : null,
            })
          } finally {
            disposeObservation(observed)
          }
        }
        if (route === '/rename') {
        if (typeof params.sessionId !== 'string' || typeof params.title !== 'string' || params.title.trim() === '') {
          return sendJson(res, 400, { ok: false, error: 'sessionId and title are required' })
        }
        const live = ctx.get('sessions').get(params.sessionId)
        if (live === undefined) throw new Error('会话没有打开，无法改名')
        const service = ctx.get('sessionTitle')
        if (!service || typeof service.rename !== 'function') throw new Error('当前版本没有会话标题服务')
        const snapshot = service.rename(live, params.title.trim())
        return sendJson(res, 200, { ok: true, sessionId: params.sessionId, title: snapshot?.title ?? params.title.trim() })
      }
      if (route === '/board') {
          if (typeof params.sessionId !== 'string' || !params.sessionId) {
            return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
          }
          const store = readStore()
          const session = liveSession(ctx, params.sessionId)
          const tasks = normalizeTasks(parseTasks())
          store.sessions[params.sessionId] = {
            ...(store.sessions[params.sessionId] ?? {}),
            tasks,
            title: params.title ?? sessionTitle(session) ?? store.sessions[params.sessionId]?.title,
            cwd: sessionCwd(session) ?? store.sessions[params.sessionId]?.cwd,
            updatedAt: new Date().toISOString(),
          }
          writeStore(store)
          return sendJson(res, 200, { ok: true, sessionId: params.sessionId, tasks })
        }
        if (route === '/summarize') {
          if (typeof params.sessionId !== 'string' || !params.sessionId) {
            return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
          }
          const result = await summarize(ctx, params.sessionId, {
            start: params.start === undefined ? undefined : Number(params.start),
            end: params.end === undefined ? undefined : Number(params.end),
            recent: params.recent === undefined ? undefined : Number(params.recent),
            style: params.style,
          })
          const store = readStore()
          const session = liveSession(ctx, params.sessionId)
          store.sessions[params.sessionId] = {
            ...(store.sessions[params.sessionId] ?? {}),
            tasks: result.tasks,
            title: params.title ?? sessionTitle(session) ?? store.sessions[params.sessionId]?.title,
            cwd: sessionCwd(session) ?? store.sessions[params.sessionId]?.cwd,
            updatedAt: new Date().toISOString(),
          }
          writeStore(store)
          return sendJson(res, 200, { ok: true, sessionId: params.sessionId, tasks: result.tasks })
        }
        if (route === '/transfer') {
          if (typeof params.sessionId !== 'string' || !params.sessionId) {
            return sendJson(res, 400, { ok: false, error: 'sessionId is required' })
          }
          const workspaceIds = String(params.workspaceIds ?? '').split(',').map(item => item.trim()).filter(Boolean)
          const result = await transfer(ctx, { sessionId: params.sessionId, workspaceIds, mode: params.mode })
          return sendJson(res, 200, { ok: true, ...result })
        }        return sendJson(res, 404, { ok: false, error: `no route for ${method} ${route}` })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger?.warn?.(`${req.method} ${req.url} failed: ${message}`)
        return sendJson(res, 200, { ok: false, error: message })
      }
    },
  }), 'session-board: http surface')
}
