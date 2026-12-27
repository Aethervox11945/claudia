// Choices that Claude writes out in its answer, as "A) ..." or "1. ...".

export type Pick = { key: string; label: string; about: string }
export type Asked = { question: string; isMulti: boolean; options: Pick[] }

const OPTION = /^\s*(?:#{1,5}\s+)?(?:[-*+]\s+)?(?:[*_]{2})?(?:option\s+)?\(?([a-h]|[1-9])(?:[).:](?:[*_]{2})?|(?:[*_]{2})\s*[).:–—-])\s*(\S.*)$/i
// Someone is to choose, wherever that is said.
const CHOOSING = /\b(?:which|choose|pick|prefer|select|rather|options?)\b[^.?!]*\?|\b(?:reply|answer|respond|tell me|let me know|choose|pick|select)\b[^.?!]*\b(?:which|one|number|letter|option|[a-h1-9](?:, | or |\/)[a-h1-9])\b|\b[A-H1-9],? or [A-H1-9]\b[^.!]*\?/i
const TO_YOU = /\b(?:which|you|your|should i|shall i|do i|would|want|prefer)\b[^.!]*\?/i
const MANY = /\b(?:all that apply|one or more|as many as|any of (?:these|them)|more than one)\b/i

const plain = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*|__|`/g, '').replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|[.,:;!?]|$)/g, '$1$2').trim()

function toPick(key: string, said: string, more: string): Pick {
  // The bold may have begun before the letter.
  const text = said.split('**').length % 2 === 0 ? `**${said}` : said
  // "**Fast:** what it means", or "Fast - what it means".
  const bold = /^\*\*(.+?)\*\*\s*[:–—-]?\s*(.*)$/.exec(text)
  const [, name, rest] = bold ?? /^(.{2,70}?)(?:\s+[–—-]+\s+|:\s+)(\S.*)$/.exec(text) ?? [, text, '']
  return { key, label: plain(name!).replace(/[:*]+$/, ''), about: plain([rest, more].filter(Boolean).join(' ')) }
}

export function choicesIn(text: string): Asked[] {
  // Code can hold any list.
  const lines = text.replace(/^([ \t]*)(```|~~~)[^]*?(?:^\1\2|$(?![^]))/gm, '').split('\n')
  type Group = { isLetters: boolean; from: number; to: number; options: { key: string; text: string; more: string }[] }
  const groups: Group[] = []
  const open: Partial<Record<'letters' | 'numbers', Group>> = {}
  lines.forEach((line, i) => {
    const [, key, said] = OPTION.exec(line) ?? []
    if (!key) {
      const last = groups.findLast(g => g.to === i - 1)
      // Goes on right below: part of that option.
      if (last && line.trim()) {
        last.to = i
        const option = last.options.at(-1)!
        option.more = `${option.more} ${line.trim().replace(/^[-*+]\s+/, '')}`.trim()
      }
      return
    }
    const kind = /\d/.test(key) ? 'numbers' : 'letters'
    const place = kind === 'numbers' ? Number(key) - 1 : key.toLowerCase().charCodeAt(0) - 97
    let group = open[kind]
    if (place === 0) groups.push((group = open[kind] = { isLetters: kind === 'letters', from: i, to: i, options: [] }))
    if (!group || place !== group.options.length) return void delete open[kind]
    group.options.push({ key, text: said!.trim(), more: '' })
    group.to = i
  })
  // Numbered questions, each with its own letters, are no choice themselves.
  const real = groups.filter(g => g.options.length >= 2 && g.options.length <= 8 && g.options.filter(o => /\?\W*$/.test(o.text)).length * 2 < g.options.length)

  return real.flatMap((g, n): Asked[] => {
    const before = lines.slice(0, g.from).findLast(l => l.trim()) ?? ''
    const after = lines.slice(g.to + 1, real[n + 1]?.from).join('\n').trim()
    const intro = plain(before.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+)?(?:\*\*)?(?:\d+[).]\s+)?/, ''))
    const isAsked = CHOOSING.test(after) || (g.isLetters ? /\?\W*$/.test(intro) : TO_YOU.test(intro)) || (/[:?]\W*$/.test(intro) && CHOOSING.test(intro))
    // What is far from the end was not the last word.
    if (!isAsked || (n === real.length - 1 && after.length > 700)) return []

    return [{ question: intro, isMulti: MANY.test(intro) || MANY.test(after), options: g.options.map(o => toPick(o.key, o.text, o.more)) }]
  })
}

const spoken = ({ key, label }: Pick) => `${key}) ${label}`

export const answerWith = (asked: Asked[], picked: number[][]) =>
  asked.map((a, i) => {
    const said = picked[i]!.map(n => spoken(a.options[n]!)).join('\n')
    return asked.length > 1 ? `${a.question}\n${said}` : said
  }).join('\n\n')
