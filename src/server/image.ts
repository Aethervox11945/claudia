import type { Json } from './parse'

// Images live inside the transcript's lines. Each is named by its line and its
// place among the images of that line.
const isImage = (b: Json) => b?.type === 'image' && b.source?.type === 'base64' && typeof b.source.data === 'string'

export function imagesIn(line: Json): Json[] {
  const blocks = line.type === 'attachment' ? line.attachment?.prompt : line.message?.content
  if (!Array.isArray(blocks)) return []

  return blocks.flatMap((b: Json) => (b?.type === 'tool_result' && Array.isArray(b.content) ? b.content.filter(isImage) : isImage(b) ? [b] : []))
}

// What the bytes are, whatever the transcript calls them: a chat can hold
// anything, and only a picture may reach the phone as one.
export function typeOfImage(b: Buffer): string | undefined {
  const text = b.toString('latin1', 0, 12)
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (text.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (/^GIF8[79]a/.test(text)) return 'image/gif'
  if (/^RIFF[^]{4}WEBP/.test(text)) return 'image/webp'

  return undefined
}
