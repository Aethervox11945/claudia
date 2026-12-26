import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

// Stands in for a phone's browser and its push service: checks who sends, and
// opens what arrives, the way RFC 8291 says a browser does.
export async function startPushService() {
  const keys = createECDH('prime256v1')
  keys.generateKeys()
  const auth = randomBytes(16)
  const got: { message: any; headers: Record<string, any>; claims: any }[] = []
  let answer = 201

  const open = (body: Buffer) => {
    const salt = body.subarray(0, 16)
    const sender = body.subarray(21, 21 + body[20]!)
    const sealed = body.subarray(21 + body[20]!)
    const input = Buffer.from(hkdfSync('sha256', keys.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), keys.getPublicKey(), sender]), 32))
    const part = (info: string, size: number) => Buffer.from(hkdfSync('sha256', input, salt, info, size))
    const plain = createDecipheriv('aes-128-gcm', part('Content-Encoding: aes128gcm\0', 16), part('Content-Encoding: nonce\0', 12))
    plain.setAuthTag(sealed.subarray(-16))
    const text = Buffer.concat([plain.update(sealed.subarray(0, -16)), plain.final()])
    return JSON.parse(text.subarray(0, text.lastIndexOf(2)).toString())
  }

  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const part of req) parts.push(part as Buffer)
    const [, token, key] = /^vapid t=(\S+), k=(\S+)$/.exec(req.headers.authorization ?? '')!
    const [head, claims, signature] = token!.split('.')
    const point = Buffer.from(key!, 'base64url')
    const publicKey = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: point.subarray(1, 33).toString('base64url'), y: point.subarray(33).toString('base64url') } })
    const isGood = verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature!, 'base64url'))
    if (isGood) got.push({ message: open(Buffer.concat(parts)), headers: req.headers, claims: JSON.parse(Buffer.from(claims!, 'base64url').toString()) })
    res.writeHead(isGood ? answer : 403).end()
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

  return {
    origin, got,
    answerWith: (status: number) => (answer = status),
    subscription: { endpoint: `${origin}/send/secret-address`, keys: { p256dh: keys.getPublicKey('base64url'), auth: auth.toString('base64url') } },
    close: () => server.close(),
  }
}
