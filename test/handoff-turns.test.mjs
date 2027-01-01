import test from 'node:test'
import assert from 'node:assert/strict'
import { buildBundle } from '../handoff.js'
import { timelineOf, turnsOf } from '../index.js'

const events = [
  {
    seq: 1, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第一问' }] },
  },
  {
    seq: 2, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', source: { kind: 'time-context' }, content: [{ type: 'text', text: '<system-reminder>当前时间</system-reminder>' }] },
  },
  {
    seq: 3, type: 'assistant/message', surfaceOp: 'append',
    data: { message: { role: 'assistant', content: [{ type: 'text', text: '第一答' }] } },
  },
  { seq: 4, type: 'turn/end', data: { reason: { kind: 'completed' } } },
  {
    seq: 5, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '第二问' }] },
  },
  {
    seq: 6, type: 'user/message', surfaceOp: 'append',
    data: { role: 'user', source: { kind: 'skill-catalog' }, content: [{ type: 'text', text: '<system-reminder>技能目录</system-reminder>' }] },
  },
  {
    seq: 7, type: 'assistant/message', surfaceOp: 'append',
    data: { message: { role: 'assistant', content: [{ type: 'text', text: '第二答' }] } },
  },
  { seq: 8, type: 'turn/end', data: { reason: { kind: 'completed' } } },
]

function fakeContext(list) {
  const bySeq = new Map(list.map(event => [event.seq, event]))
  const surfaceNodes = list.filter(event => event.surfaceOp === 'append').map(event => event.seq)
  const live = { surface: { nodes: surfaceNodes }, eventAt: seq => bySeq.get(seq) }
  return {
    get(name) {
      if (name === 'sessions') return { get: () => live }
      if (name === 'sessionQuery') {
        return { observeSession: async () => ({ events: list, [Symbol.dispose]() {} }) }
      }
      return undefined
    },
  }
}

test('buildBundle keeps injected user/message context in the same turn and exports the reply', () => {
  const bundle = buildBundle({ events, startSeq: 1, endSeq: 3, title: 'demo', channel: 'local' })
  assert.equal(bundle.turns, 1)
  assert.match(bundle.markdown, /\*\*助手\*\*：\n\n第一答/)
  assert.doesNotMatch(bundle.markdown, /system-reminder|当前时间/)
  assert.match(bundle.markdown, /turns: 1/)
})

test('buildBundle starts a new turn only at real user prompts', () => {
  const bundle = buildBundle({ events, startSeq: 1, endSeq: 7, title: 'demo', channel: 'local' })
  assert.equal(bundle.turns, 2)
  assert.match(bundle.markdown, /### 第 1 段[\s\S]*?\*\*用户\*\*：\n\n第一问[\s\S]*?\*\*助手\*\*：\n\n第一答/)
  assert.match(bundle.markdown, /### 第 2 段[\s\S]*?\*\*用户\*\*：\n\n第二问[\s\S]*?\*\*助手\*\*：\n\n第二答/)
  assert.doesNotMatch(bundle.markdown, /技能目录|system-reminder/)
})

test('a single selected turn exports both the prompt and the assistant reply', () => {
  const bundle = buildBundle({ events, startSeq: 5, endSeq: 7, title: 'demo', channel: 'local' })
  assert.equal(bundle.turns, 1)
  assert.match(bundle.markdown, /\*\*用户\*\*：\n\n第二问[\s\S]*?\*\*助手\*\*：\n\n第二答/)
})

test('turnsOf ranges include reminders and replies, and timelineOf offers only real prompts', async () => {
  const ctx = fakeContext(events)
  const turns = await turnsOf(ctx, 's1')
  assert.equal(turns.length, 2)
  assert.deepEqual([turns[0].startSeq, turns[0].endSeq], [1, 3])
  assert.deepEqual([turns[1].startSeq, turns[1].endSeq], [5, 7])
  assert.match(turns[0].original, /第一答/)
  assert.doesNotMatch(turns[0].original, /system-reminder/)

  const timeline = await timelineOf(ctx, 's1')
  assert.deepEqual(timeline.map(point => point.seq), [4, 8])
  assert.deepEqual(timeline.map(point => point.label), ['第一问', '第二问'])
})
