import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { APPROVALS } from '../shared/types'
import type { Approval } from '../shared/types'

// How much Claude may do unasked, for everything sent from a phone. Whatever
// can't be read counts as asking.
export class Approvals {
  mode: Approval = 'ask'

  constructor(private readonly file: string) {
    try {
      this.mode = APPROVALS.find(a => a === JSON.parse(readFileSync(file, 'utf8')).mode) ?? 'ask'
    } catch {
      // Never chosen.
    }
  }

  set(mode: Approval) {
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify({ mode })}\n`, { mode: 0o600 })
    renameSync(temporary, this.file)
    this.mode = mode
  }
}
