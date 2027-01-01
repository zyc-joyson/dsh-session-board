import test from 'node:test'
import assert from 'node:assert/strict'
import { redact, buildBundle } from '../handoff.js'

test('external redaction hides drive-letter paths outside Users and preserves following prose', () => {
  const input = '配置文件：D:\\local-sd\\GinkgoR01\\config.json，缓存：D:/projects/demo/note.md（备份）；链接：https://example.com/a/b，主目录：C:\\Users\\alice\\secret.txt，还有 C:\\Users\\alice\\key.txt。'
  const result = redact(input, { username: 'alice', hostname: 'HOSTX' })

  assert.equal(result.text,
    '配置文件：«本地路径»，缓存：«本地路径»（备份）；链接：https://example.com/a/b，主目录：«本地路径»，还有 «本地路径»。')
  assert.equal(result.counts.path, 4)
  assert.ok(result.hits.every(hit => hit.kind === 'path'))
})

test('external redaction replaces a whole backtick-quoted Windows path even with spaces and CJK punctuation', () => {
  const input = '文件：`D:\\Desktop_HP\\素养课\\浙里，求是 - 10.18\\notes\\secret.md` 已处理'
  const result = redact(input)

  assert.equal(result.text, '文件：`«本地路径»` 已处理')
  assert.equal(result.counts.path, 1)
})

test('buildBundle external channel redacts D-drive paths from user text and tool arguments', () => {
  const events = [
    { seq: 1, type: 'user/message', data: { content: [{ type: 'text', text: '请检查 D:\\local-sd\\demo\\secret.txt' }] } },
    {
      seq: 2,
      type: 'assistant/message',
      data: {
        message: {
          content: [
            { type: 'text', text: '已读取 D:\\local-sd\\demo\\secret.txt。' },
            { type: 'tool-call', id: 'call-1', name: 'read', arguments: { path: 'D:\\local-sd\\demo\\secret.txt' } },
          ],
        },
      },
    },
  ]

  const external = buildBundle({ events, startSeq: 1, endSeq: 2, title: 'demo', channel: 'external' })
  assert.ok(!external.markdown.includes('D:\\local-sd'), 'raw local path must not remain in external bundle')
  assert.ok(external.markdown.includes('«本地路径»'))
  assert.ok(external.redactionCounts.path >= 1)
  assert.match(external.markdown, /redacted: path=\d+/)

  const local = buildBundle({ events, startSeq: 1, endSeq: 2, title: 'demo', channel: 'local' })
  assert.ok(local.markdown.includes('D:\\local-sd\\demo\\secret.txt'), 'local channel keeps absolute paths')
})
