// Files that Claude names in what it says. The phone looks for them to know
// whether to ask, the PC to find them.

// What people look at, rather than code that was worked on.
const SEEN = 'png|jpe?g|gif|webp|svg|bmp|pdf|docx?|xlsx?|pptx?|csv|tsv|html?|md|txt|zip|7z|mp4|webm|mov|mp3|wav|ogg|m4a|stl|3mf|epub|apk|ics'
export const isSeen = (path: string) => new RegExp(`\\.(?:${SEEN})$`, 'i').test(path)

const LINK = /\]\((?:<([^>\n]+)>|([^)\s]+))(?:\s+"[^"\n]*")?\)/g
const CODE = /`([^`\n]{1,300})`/g
// Without a look behind, which older iPhones don't know.
const FULL = /(?:^|[^\w])([a-z]:[\\/][^\s"'`<>|*?()[\]]+\.\w{1,8})/gi
const BARE = new RegExp(`(?:^|[^\\w\\\\/.:%-])((?:[\\w.-]+[\\\\/])*[\\w-][\\w.-]*\\.(?:${SEEN}))(?![\\w\\\\/-])`, 'gim')

// Without what an editor adds: a line number, or the file: in front.
export function cleanPath(text: string): string | undefined {
  let path = text.trim().replace(/^file:\/\/\/(?=[a-z]:)/i, '')
  try {
    path = decodeURIComponent(path)
  } catch {
    // A name with a % in it.
  }
  path = path.replace(/#L?\d[\w-]*$/i, '').replace(/:\d+(?:[-:]\d+)?$/, '')
  const rest = path.replace(/^[a-z]:(?=[\\/])/i, '')
  // Web addresses, streams, commands, patterns and other computers.
  if (/[:*?"<>|\n]/.test(rest) || /^[\\/]{2}/.test(path) || !/\.\w{1,8}$/.test(path)) return undefined

  return path
}

export function pathsIn(text: string): string[] {
  const found = new Set<string>()
  const add = (raw: string | undefined) => {
    const path = raw && cleanPath(raw)
    if (path && found.size < 40) found.add(path)
  }
  for (const [, a, b] of text.matchAll(LINK)) add(a ?? b)
  for (const [, code] of text.matchAll(CODE)) add(code)
  // What is in backticks or a link may have spaces, so it is not looked at twice.
  const rest = text.replace(LINK, '] ').replace(CODE, ' ')
  for (const [, path] of rest.matchAll(FULL)) add(path)
  for (const [, path] of rest.replace(FULL, ' ').matchAll(BARE)) add(path)

  return [...found]
}
