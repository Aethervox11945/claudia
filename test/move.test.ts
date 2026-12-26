import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { moveOldData } from '../src/server/move'

const config = mkdtempSync(join(tmpdir(), 'phone-m-'))
after(() => rmSync(config, { recursive: true, force: true }))

test('what is there from before moves once, and not while the old one runs', async () => {
  const [from, to] = [join(config, 'claude-phone'), join(config, 'claudia')]
  const running = createServer().listen(0, '127.0.0.1')
  await new Promise(done => running.once('listening', done))
  const { port } = running.address() as AddressInfo
  mkdirSync(join(from, 'uploads'), { recursive: true })
  writeFileSync(join(from, 'devices.json'), 'mine')
  await moveOldData(config, port)
  assert.ok(existsSync(from) && !existsSync(to))
  await new Promise(done => running.close(done))
  await moveOldData(config, port)
  assert.equal(readFileSync(join(to, 'devices.json'), 'utf8'), 'mine')
  assert.ok(existsSync(join(to, 'uploads')) && !existsSync(from))
  // Never over what is there by now.
  mkdirSync(from)
  writeFileSync(join(from, 'devices.json'), 'older')
  await moveOldData(config, port)
  assert.equal(readFileSync(join(to, 'devices.json'), 'utf8'), 'mine')
})
