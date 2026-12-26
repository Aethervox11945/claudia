import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

// Web Push: RFC 8030 (sending), 8291 (encryption) and 8292 (who is sending).
// The push services of Google, Apple and others only carry it, sealed.

export type Subscription = { endpoint: string; p256dh: string; auth: string }

// A made-up contact. The real address of whoever runs this is nobody's business.
const CONTACT = 'mailto:claude-phone@example.com'
const TOKEN_LIFE = 12 * 3600
const KEEP_FOR = 4 * 3600
const RETRIES = [2000, 15_000]
const SERVICES = /^(fcm\.googleapis\.com|([\w-]+\.)*push\.apple\.com|([\w-]+\.)*push\.services\.mozilla\.com|([\w-]+\.)*notify\.windows\.com)$/

const b64 = (b: Uint8Array | ArrayBuffer) => Buffer.from(b as ArrayBuffer).toString('base64url')
const from64 = (text: string) => Buffer.from(text, 'base64url')

// The PC only ever calls real push services, whatever a phone asks for.
export function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint)
    return url.protocol === 'https:' && url.port === '' && url.username === '' && SERVICES.test(url.hostname)
  } catch {
    return false
  }
}

export function toSubscription(value: any, isAllowed = isPushService): Subscription | undefined {
  const { endpoint, keys } = value ?? {}
  if (typeof endpoint !== 'string' || endpoint.length > 2000 || !isAllowed(endpoint)) return undefined
  if (typeof keys?.p256dh !== 'string' || typeof keys?.auth !== 'string') return undefined
  if (from64(keys.p256dh).length !== 65 || from64(keys.p256dh)[0] !== 4 || from64(keys.auth).length !== 16) return undefined

  return { endpoint, p256dh: keys.p256dh, auth: keys.auth }
}

// `salt` and `secret` are only given by the test, which has a known answer.
export function seal(text: string, to: Subscription, salt: Buffer = randomBytes(16), secret?: Buffer): Buffer {
  const ours = createECDH('prime256v1')
  if (secret) ours.setPrivateKey(secret)
  else ours.generateKeys()
  const theirs = from64(to.p256dh)
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours.getPublicKey()])
  const input = hkdfSync('sha256', ours.computeSecret(theirs), from64(to.auth), info, 32)
  const key = hkdfSync('sha256', Buffer.from(input), salt, 'Content-Encoding: aes128gcm\0', 16)
  const nonce = hkdfSync('sha256', Buffer.from(input), salt, 'Content-Encoding: nonce\0', 12)
  const cipher = createCipheriv('aes-128-gcm', Buffer.from(key), Buffer.from(nonce))
  const head = Buffer.alloc(5)
  head.writeUInt32BE(4096, 0)
  head[4] = 65

  return Buffer.concat([salt, head, ours.getPublicKey(), cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
}

export class Push {
  // What a browser subscribes with; only this PC can then send to it.
  readonly key: string
  private readonly jwk: { x: string; y: string; d: string }

  constructor(file: string, readonly isAllowed = isPushService, private readonly retries = RETRIES) {
    let jwk
    try {
      jwk = JSON.parse(readFileSync(file, 'utf8'))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
      jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(`${file}.tmp`, JSON.stringify(jwk), { mode: 0o600 })
      renameSync(`${file}.tmp`, file)
    }
    this.jwk = jwk
    this.key = b64(Buffer.concat([Buffer.from([4]), from64(jwk.x), from64(jwk.y)]))
  }

  private token(endpoint: string) {
    const part = (value: object) => b64(Buffer.from(JSON.stringify(value)))
    const text = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + TOKEN_LIFE, sub: CONTACT })}`
    const key = createPrivateKey({ key: this.jwk as any, format: 'jwk' })

    return `${text}.${b64(sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }))}`
  }

  // `gone`: the phone no longer wants these. A newer one about the same topic
  // replaces one still on its way.
  async send(to: Subscription, message: object, topic?: string): Promise<'sent' | 'gone' | 'failed'> {
    let problem = ''
    for (const wait of [...this.retries, undefined]) {
      try {
        const answer = await fetch(to.endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Encoding': 'aes128gcm',
            TTL: String(KEEP_FOR),
            Urgency: 'high',
            ...(topic ? { Topic: topic } : {}),
            Authorization: `vapid t=${this.token(to.endpoint)}, k=${this.key}`,
          },
          body: new Uint8Array(seal(JSON.stringify(message), to)),
        })
        if (answer.ok) return 'sent'
        if (answer.status === 404 || answer.status === 410) return 'gone'
        problem = `${answer.status} ${(await answer.text()).slice(0, 100)}`
        if (answer.status < 500 && answer.status !== 429) break
      } catch (e) {
        problem = (e as Error).message
      }
      if (wait !== undefined) await new Promise(done => setTimeout(done, wait))
    }
    // The address itself stays out of the log: whoever has it can be told apart.
    console.error(`A notification was not sent (${new URL(to.endpoint).hostname}): ${problem.trim()}`)

    return 'failed'
  }
}
