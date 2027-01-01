import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

test('package name, Host name, client id and bundle patch stay in sync', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, '@zyc_joyson/dsh-session-board')
  assert.match(read('index.js'), /export const name = '@zyc_joyson\/dsh-session-board'/)
  assert.match(read('client.js'), /id: '@zyc_joyson\/dsh-session-board'/)
  assert.match(read('cordis.patch.yml'), /name: '@zyc_joyson\/dsh-session-board'/)
})
