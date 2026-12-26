// Colours for code: comments, strings, numbers and common keywords. Not a
// parser, so what it isn't sure of stays plain.

export type Part = { kind?: 'note' | 'text' | 'number' | 'word'; text: string }

const HASH = /^(py|python|sh|bash|shell|zsh|powershell|ps1|yaml|yml|toml|ruby|rb|dockerfile|make|makefile|ini|r|perl)$/
const DASH = /^(sql|lua|haskell|hs)$/
const PLAIN = /^(|text|txt|plain|plaintext|md|markdown|diff|console|output|log)$/
const MARKUP = /^(html|xml|svg|vue)$/

const WORDS = new Set(`abstract and as assert async await begin bool boolean break case catch char class const continue create def default defer del delete do double echo elif else end enum except export extends extern false fi final finally float fn for foreach from func function global go goto group if impl implements import in int interface into is join lambda let limit long match mod module mut namespace new nil none not null of on or order package pass private protected pub public raise readonly return select self set static string struct super switch table then this throw throws trait true try type typeof undefined union unless until update use using val values var void when where while with yield`.split(' '))

const STRING = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`
const REST = String.raw`|(?<number>\b(?:0x[\da-f]+|\d[\d_]*(?:\.\d+)?)\b)|(?<word>[a-z_$][\w$]*)`
const make = (note: string, text: string) => new RegExp(`(?<note>${note})|(?<text>${text})${REST}`, 'gi')
const RULES = {
  slash: make(String.raw`\/\/[^\n]*|\/\*[\s\S]*?\*\/`, `${STRING}|\`(?:\\\\[\\s\\S]|[^\`\\\\])*\``),
  hash: make(String.raw`(?<=^|\s)#[^\n]*`, String.raw`"""[\s\S]*?"""|${STRING}`),
  dash: make(String.raw`--[^\n]*|\/\*[\s\S]*?\*\/`, STRING),
  markup: make(String.raw`<!--[\s\S]*?-->`, STRING),
}

export function highlight(code: string, language = ''): Part[] {
  const lang = language.toLowerCase()
  if (PLAIN.test(lang) || code.length > 20_000) return [{ text: code }]
  const rule = RULES[HASH.test(lang) ? 'hash' : DASH.test(lang) ? 'dash' : MARKUP.test(lang) ? 'markup' : 'slash']
  const parts: Part[] = []
  let done = 0
  for (const m of code.matchAll(rule)) {
    const { note, text, number } = m.groups!
    const kind = note ? 'note' : text ? 'text' : number ? 'number' : WORDS.has(lang === 'sql' ? m[0].toLowerCase() : m[0]) ? 'word' : undefined
    if (!kind) continue
    if (m.index > done) parts.push({ text: code.slice(done, m.index) })
    parts.push({ kind, text: m[0] })
    done = m.index + m[0].length
  }
  if (done < code.length) parts.push({ text: code.slice(done) })

  return parts
}
