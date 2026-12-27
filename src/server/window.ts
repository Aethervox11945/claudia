import qrcode from 'qrcode-generator'

// What the window on the PC shows. Only text goes in and out, so it can be tested.

export type Phone = { id: string; name: string; seenAt?: number; isOpen: boolean }
export type Look = {
  phones: Phone[]
  // Where a phone can connect; without it, only this PC can.
  url?: string
  local: string
  isLocalOnly: boolean
  problem?: string
  // Claude Code has no login of its own: chats can be read, but not gone on with.
  isSignedOut?: boolean
  code?: { text: string; endsAt: number }
  // What has just happened, such as a phone that was paired.
  news?: string
  // A phone was just paired, and may still show Claudia in its browser.
  isNew?: boolean
  isExpired?: boolean
  error?: string
  width: number
  isPlain?: boolean
}

const paint = (codes: string) => (text: string) => `\x1b[${codes}m${text}\x1b[0m`
const clay = paint('38;2;217;119;87')
const strong = paint('1')
const dim = paint('90')
const good = paint('38;2;120;170;100')
const bad = paint('38;2;230;110;110')
const key = (name: string, does: string) => `${paint('48;2;217;119;87;38;2;30;20;15')(` ${name} `)} ${does}`

const COLORS = /\x1b\[[\d;]*m/g
const lengthOf = (text: string) => text.replace(COLORS, '').length

// Names come from the phones. Nothing in them may steer the terminal.
export const harmless = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, '')

function wrap(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    if (line && lengthOf(line) + 1 + lengthOf(word) > width) {
      lines.push(line)
      line = word
    } else line = line ? `${line} ${word}` : word
  }

  return [...lines, line]
}

export function lastUsed(at: number | undefined, now: number) {
  if (at === undefined) return 'not used yet'
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  if (at >= midnight) return 'last used today'
  if (at >= midnight - 86_400_000) return 'last used yesterday'

  return `last used ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`
}

function make(address: string) {
  const qr = qrcode(0, 'M')
  qr.addData(address)
  qr.make()

  return qr
}

// For a phone to draw: one text a row, 1 where it is dark.
export function qrRows(address: string): string[] {
  const qr = make(address)
  const all = Array.from({ length: qr.getModuleCount() }, (_, i) => i)

  return all.map(y => all.map(x => (qr.isDark(y, x) ? '1' : '0')).join(''))
}

function qrOf(address: string): string[] {
  const qr = make(address)

  return qr.createASCII(1, 2).split('\n').filter(Boolean)
}

const typed = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`

export function draw({ phones, url, local, isLocalOnly, problem, isSignedOut, code, news, isNew, isExpired, error, width, isPlain }: Look, now = Date.now()): string {
  const room = Math.max(40, Math.min(width, 100) - 4)
  const canConnect = url !== undefined || isLocalOnly
  const status = url ? `${good('●')} Ready for your phone` : isLocalOnly ? `${good('●')} Running, for this PC only` : problem ? `${bad('●')} Your phone can't connect yet` : `${clay('●')} Connecting to Tailscale`
  const out = [
    `${clay('▄█████▄')}   ${strong('Claudia')}`,
    `${clay('███')}${paint('48;2;217;119;87;38;2;255;250;240')('*')}${clay('███')}   ${status}`,
    `${clay('██████▀')}   ${dim(url ?? (isLocalOnly ? local : ''))}`.trimEnd(),
    '',
  ]
  if (problem && !canConnect) out.push(...wrap(problem, room), '')
  if (isSignedOut) out.push(...wrap(`${bad('Claude Code isn\'t signed in.')} Open a terminal, type ${strong('claude')} and sign in. Until then you can read chats on your phone, but not send messages. A login in the Claude app isn't enough.`, room), '')
  if (news) out.push(good(`✓ ${news}`), '')
  // An iPhone pairs again from its Home Screen, and has nothing left to install then.
  if (isNew && url) out.push(...wrap(`${strong('Next:')} tap Install at the top of the list on your phone. If you opened Claudia from the Home Screen, you're done.`, room), '')

  if (code) {
    const minutes = Math.max(1, Math.ceil((code.endsAt - now) / 60_000))
    const left = `Works once, for ${minutes} more ${minutes === 1 ? 'minute' : 'minutes'}.`
    const title = strong(phones.length > 0 ? 'Pair another phone' : 'Pair your phone')
    if (url) {
      // Behind a #, the code never reaches a server log.
      const qr = qrOf(`${url}/#pair=${code.text}`)
      const size = qr[0]!.length
      const isBeside = room >= size + 36
      const words = (space: number) => [
        title, '',
        ...wrap('1. Install Tailscale on the phone, sign in with the same account as on this PC and turn it on.', space),
        ...wrap('2. Scan this with its camera.', space), '',
        dim('Or open the address above and type'), strong(clay(typed(code.text))), '',
        ...wrap(left, space).map(dim),
        ...(phones.length > 0 ? ['', ...wrap('Phones paired before stay paired.', space).map(dim)] : []),
      ]
      // Always light on dark, or a camera can't read it.
      const rows = qr.map(r => paint('38;2;255;255;255;48;2;0;0;0')(r))
      if (isBeside) {
        const beside = words(room - size - 4)
        for (let i = 0; i < Math.max(rows.length, beside.length + 1); i++) out.push(`${rows[i] ?? ' '.repeat(size)}    ${beside[i - 1] ?? ''}`.trimEnd())
      } else out.push(...rows, '', ...words(room))
    } else out.push(title, '', `Open ${local} on this PC and type ${strong(clay(typed(code.text)))}`, dim(left))
    out.push('')
  } else if (isExpired) out.push('The pairing code is no longer valid. Press P for a new one.', '')

  if (phones.length > 0) {
    if (!code) out.push(strong(phones.length === 1 ? 'Your phone is paired' : `${phones.length} devices are paired`), '')
    else out.push(strong('Already paired'), '')
    // The latest first; more than a few would push the rest off the window.
    const sorted = [...phones].sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || (b.seenAt ?? 0) - (a.seenAt ?? 0))
    const most = code ? 2 : 6
    const names = sorted.slice(0, most).map(p => harmless(p.name).slice(0, 28) || 'Phone')
    const column = Math.max(...names.map(n => n.length)) + 3
    for (const [i, p] of sorted.slice(0, most).entries()) out.push(`${p.isOpen ? good('●') : dim('○')} ${names[i]!.padEnd(column)}${p.isOpen ? good('open now') : dim(lastUsed(p.seenAt, now))}`)
    if (sorted.length > most) out.push(dim(`  and ${sorted.length - most} more`))
    out.push('')
    if (!code) out.push(...wrap('Nothing to scan. Just open Claudia on it.', room), ...wrap('Press P only if the phone asks for a code, or to add another one.', room).map(dim), '')
  } else if (!code && !isExpired) out.push(dim('No phone is paired yet.'), '')

  if (error) out.push(...wrap(`Last problem: ${harmless(error).slice(0, 300)}`, room).map(dim), '')
  out.push([key('P', code ? 'New code' : phones.length > 0 ? 'Pair another phone' : 'Show a code'), ...(code && phones.length > 0 ? [key('H', 'Hide code')] : []), key('Q', 'Quit')].join('    '))
  if (url) out.push('', dim('Keep this window open while you use your phone.'))
  const text = `\n${out.map(line => (line ? `  ${line}` : '')).join('\n')}\n`

  return isPlain ? text.replace(COLORS, '') : text
}
