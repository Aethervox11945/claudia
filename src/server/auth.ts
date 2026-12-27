import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import type { Subscription } from './push'

const CODE_LIFE = 10 * 60_000
const MAX_WRONG = 5
const SEEN_EVERY = 3_600_000
// No letters or digits that look alike.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export type Device = { id: string; name: string; hash: string; addedAt: number; seenAt?: number; push?: Subscription }

const sha256 = (text: string) => createHash('sha256').update(text).digest()

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b)

export class Auth {
  // Hears of every change to the code or the devices.
  onChange: (news?: { paired?: string; showing?: string }) => void = () => undefined
  private devices: Device[] = []
  private code: { hash: Buffer; expiresAt: number; wrong: number } | undefined

  constructor(private readonly file: string, private readonly now: () => number = Date.now) {
    let raw: string
    try {
      raw = readFileSync(file, 'utf8')
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      throw e
    }
    this.devices = JSON.parse(raw).devices
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify({ devices: this.devices }, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, this.file)
  }

  // Replaces any earlier code. With `by`, a paired device asked for it.
  newCode(by?: string): string {
    const code = Array.from({ length: 10 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
    this.code = { hash: sha256(code), expiresAt: this.now() + CODE_LIFE, wrong: 0 }
    if (by !== undefined) this.onChange({ showing: by })

    return code
  }

  // Until when the code can be used, if there is one.
  get codeEndsAt() {
    return this.code && this.now() < this.code.expiresAt ? this.code.expiresAt : undefined
  }

  // With `only`, just when it is still that one.
  dropCode(only?: string) {
    if (only !== undefined && !(this.code && same(sha256(only), this.code.hash))) return
    this.code = undefined
    this.onChange()
  }

  // The key for a device that brought the right code, or undefined.
  pair(code: string, name: string): string | undefined {
    if (!this.code) return undefined
    if (this.now() >= this.code.expiresAt) {
      this.code = undefined
      return undefined
    }
    if (!same(sha256(code.toUpperCase().replace(/[^A-Z0-9]/g, '')), this.code.hash)) {
      if (++this.code.wrong >= MAX_WRONG) this.dropCode()
      return undefined
    }
    this.code = undefined
    const key = randomBytes(32).toString('base64url')
    this.devices.push({ id: randomUUID(), name: this.nameFor(name.slice(0, 60) || 'Phone'), hash: sha256(key).toString('hex'), addedAt: this.now() })
    this.save()
    this.onChange({ paired: this.devices.at(-1)!.name })

    return key
  }

  // Two of the same kind can be told apart.
  private nameFor(name: string) {
    const isTaken = (n: string) => this.devices.some(d => d.name === n)
    if (!isTaken(name)) return name
    let n = 2
    while (isTaken(`${name} (${n})`)) n++

    return `${name} (${n})`
  }

  deviceOf(key: string | undefined): Device | undefined {
    if (!key) return undefined
    const hash = sha256(key)

    const device = this.devices.find(d => same(Buffer.from(d.hash, 'hex'), hash))
    if (device && !(this.now() - (device.seenAt ?? 0) < SEEN_EVERY)) {
      device.seenAt = this.now()
      try {
        this.save()
      } catch {
        // Only a note for the list of devices.
      }
    }

    return device
  }

  list() {
    return this.devices.map(({ id, name, addedAt, seenAt }) => ({ id, name, addedAt, seenAt }))
  }

  // Where a device wants its notifications, or `undefined` for nowhere. With
  // `only`, just when it is still that one.
  subscribe(id: string, push: Subscription | undefined, only?: string) {
    const device = this.devices.find(d => d.id === id)
    if (!device || (only !== undefined && device.push?.endpoint !== only)) return
    if (JSON.stringify(device.push) === JSON.stringify(push)) return
    // Paired twice, one phone would be told twice.
    if (push) for (const d of this.devices) if (d.push?.endpoint === push.endpoint) d.push = undefined
    device.push = push
    this.save()
  }

  subscribers() {
    return this.devices.filter((d): d is Device & { push: Subscription } => d.push !== undefined)
  }

  remove(id: string): boolean {
    const left = this.devices.filter(d => d.id !== id)
    if (left.length === this.devices.length) return false
    this.devices = left
    this.save()
    this.onChange()

    return true
  }
}
