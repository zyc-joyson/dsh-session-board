import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = name => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')

test('package name, Host name, client id and bundle patch stay in sync', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, '@zyc_joyson/dsh-session-board')
  assert.equal(pkg.engines.dsh, '>=0.4.0-rc.2 <0.5.0-0')
  assert.match(read('index.js'), /export const name = '@zyc_joyson\/dsh-session-board'/)
  assert.match(read('client.js'), /id: '@zyc_joyson\/dsh-session-board'/)
  // Keep the YAML column positions exact: a paste that shifts `name` out of its mapping
  // makes the bundle unreadable and the whole plugin silently unloads at startup.
  const patch = read('cordis.patch.yml').replace(/\r\n/g, '\n')
  assert.equal(
    patch,
    "- insert:\n    - id: session-board\n      name: '@zyc_joyson/dsh-session-board'\n      config: {}\n",
  )
})
