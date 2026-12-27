import { open } from 'node:fs/promises'
import type { FileHandle } from 'node:fs/promises'

import { play } from '../shared/steps'
import type { Steps } from '../shared/steps'
import type { Cut, Item, Page } from '../shared/types'
import { imagesIn, typeOfImage } from './image'
import { CutFinder, isWorthParsing, parseLine } from './parse'
import type { Json, Row } from './parse'

const NEWLINE = 0x0a
const CHUNK = 512 * 1024
// The most one request reads, so a stretch of bookkeeping can't stall the PC.
const BUDGET = 24 * 1024 * 1024

async function readRange(file: FileHandle, start: number, end: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(end - start)
  let done = 0
  while (done < buffer.length) {
    const { bytesRead } = await file.read(buffer, done, buffer.length - done, start + done)
    if (bytesRead === 0) break
    done += bytesRead
  }

  return buffer.subarray(0, done)
}

// The lines that end inside `buffer`, and how many bytes they take.
function parseRows(buffer: Buffer, offset: number): { rows: Row[]; used: number } {
  const rows: Row[] = []
  let from = 0
  for (let to = buffer.indexOf(NEWLINE); to !== -1; to = buffer.indexOf(NEWLINE, from)) {
    if (to > from) {
      const row = parseLine(buffer.subarray(from, to), offset + from)
      if (row) rows.push(row)
    }
    from = to + 1
  }

  return { rows, used: from }
}

const itemsOf = (rows: Row[]): Item[] => rows.flatMap(row => row.items)

// Where the last whole line at or before `end` stops. A line still being
// written waits for its end.
async function lastLineEnd(file: FileHandle, end: number): Promise<number> {
  for (let to = end; to > 0; ) {
    // Usually the byte right before is the line break.
    const from = Math.max(0, to - (to === end ? 1 : CHUNK))
    const found = (await readRange(file, from, to)).lastIndexOf(NEWLINE)
    if (found !== -1) return from + found + 1
    to = from
  }

  return 0
}

async function readBack(file: FileHandle, end: number, limit: number): Promise<{ rows: Row[]; start: number }> {
  const batches: Row[][] = []
  let count = 0
  // Everything from `known`, a line's start, to `end` is parsed. `tail` holds
  // the bytes from `reached` to `known`, whose first line started earlier.
  let known = end
  let reached = end
  let tail: Buffer[] = []

  while (known > 0 && count < limit && (end - reached < BUDGET || known === end)) {
    const from = Math.max(0, reached - CHUNK)
    const buffer = await readRange(file, from, reached)
    reached = from
    const lineStart = from === 0 ? 0 : buffer.indexOf(NEWLINE) + 1
    if (from > 0 && lineStart === 0) {
      tail.unshift(buffer)
      continue
    }
    const { rows } = parseRows(Buffer.concat([buffer.subarray(lineStart), ...tail]), from + lineStart)
    tail = [buffer.subarray(0, lineStart)]
    known = from + lineStart
    batches.unshift(rows)
    count += rows.reduce((sum, row) => sum + row.items.length, 0)
  }

  return { rows: batches.flat(), start: known }
}

// The newest `limit` items that end before byte `before`, read from the back:
// the size of the file makes no difference. `more` may come with few or no
// items when it hit the budget; asking again from `start` goes on.
export async function readPage(path: string, before: number | undefined, limit: number): Promise<Page> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const end = await lastLineEnd(file, Math.min(before ?? size, size))
    let { rows, start } = await readBack(file, end, limit)
    // Keep to about `limit`, without splitting a line.
    let kept = 0
    let i = rows.length
    while (i > 0 && kept < limit) kept += rows[--i]!.items.length
    if (i > 0) {
      rows = rows.slice(i)
      start = rows[0]!.at
    }

    return { items: itemsOf(rows), cuts: new CutFinder().add(rows), start, end, more: start > 0 }
  } finally {
    await file.close()
  }
}

// Follows a transcript from a byte offset on. Only whole lines count, so the
// offset it answers is always safe to resume from.
export class Follower {
  private cuts: CutFinder | undefined

  constructor(readonly path: string, public offset: number) {}

  // `undefined` means that the file was replaced: what was shown is void.
  async next(): Promise<{ items: Item[]; cuts: Cut[]; end: number; more: boolean } | undefined> {
    const file = await open(this.path, 'r')
    try {
      const { size } = await file.stat()
      if (size < this.offset) return undefined
      if (size === this.offset) return { items: [], cuts: [], end: this.offset, more: false }
      if (this.cuts === undefined) {
        // Lines already shown, so a rewind to one of them is noticed.
        this.cuts = new CutFinder()
        this.cuts.add((await readBack(file, this.offset, 200)).rows)
      }
      let length = Math.min(size - this.offset, 4 * CHUNK)
      let buffer = await readRange(file, this.offset, this.offset + length)
      while (!buffer.includes(NEWLINE) && this.offset + length < size) {
        length = Math.min(size - this.offset, length * 2)
        buffer = await readRange(file, this.offset, this.offset + length)
      }
      const { rows, used } = parseRows(buffer, this.offset)
      this.offset += used

      return { items: itemsOf(rows), cuts: this.cuts.add(rows), end: this.offset, more: used > 0 && this.offset < size }
    } finally {
      await file.close()
    }
  }
}

// How the chat last ran, so that going on from the phone changes nothing.
export async function lastSettings(path: string): Promise<{ model?: string; effort?: string; mode?: string }> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    const { rows } = await readBack(file, await lastLineEnd(file, size), 120)
    const last = (key: 'model' | 'effort' | 'mode') => rows.findLast(row => row[key] !== undefined)?.[key]

    return { model: last('model'), effort: last('effort'), mode: last('mode') }
  } finally {
    await file.close()
  }
}

async function readRaw(path: string, at: number): Promise<Buffer | undefined> {
  const file = await open(path, 'r')
  try {
    const { size } = await file.stat()
    if (at < 0 || at >= size) return undefined
    if (at > 0 && (await readRange(file, at - 1, at))[0] !== NEWLINE) return undefined
    let length = CHUNK
    for (;;) {
      const buffer = await readRange(file, at, Math.min(size, at + length))
      const to = buffer.indexOf(NEWLINE)
      if (to !== -1) return buffer.subarray(0, to)
      if (at + length >= size || length > 64 * CHUNK) return undefined
      length *= 2
    }
  } finally {
    await file.close()
  }
}

// One line in full, for a tool call someone opened.
export async function readLine(path: string, at: number): Promise<Item[]> {
  const line = await readRaw(path, at)

  return (line && parseLine(line, at, true)?.items) ?? []
}

// The lines `isWanted` picks by their bytes, from the newest part of a chat.
async function scan(path: string, isWanted: (line: Buffer) => boolean, each: (line: Buffer, at: number) => void, to = Infinity): Promise<void> {
  const file = await open(path, 'r')
  try {
    const size = Math.min(to, (await file.stat()).size)
    const from = Math.max(0, size - BUDGET)
    const buffer = await readRange(file, from, size)
    for (let start = from === 0 ? 0 : buffer.indexOf(NEWLINE) + 1, end; (end = buffer.indexOf(NEWLINE, start)) !== -1; start = end + 1) {
      const line = buffer.subarray(start, end)
      if (isWanted(line)) each(line, from + start)
    }
  } finally {
    await file.close()
  }
}

export async function readRecords(path: string, isWanted: (line: Buffer) => boolean): Promise<Json[]> {
  const found: Json[] = []
  await scan(path, isWanted, line => {
    try {
      found.push(JSON.parse(line.toString('utf8')))
    } catch {
      // Not whole.
    }
  })

  return found
}

const HAS_STEP = ['"TodoWrite"', '"TaskCreate"', '"TaskUpdate"', '__update_plan"', '"task":{"id"']

// Claude's task list as it was at byte `to`.
export async function readSteps(path: string, to: number): Promise<Steps> {
  const items: Item[] = []
  await scan(path, line => isWorthParsing(line) && HAS_STEP.some(s => line.includes(s)), (line, at) => items.push(...(parseLine(line, at)?.items ?? [])), to)

  return play({ all: [], at: 0 }, items.filter(i => i.k === 'tool' || i.k === 'result'))
}

export async function readRecord(path: string, at: number): Promise<Json | undefined> {
  const line = await readRaw(path, at)
  try {
    return line && JSON.parse(line.toString('utf8'))
  } catch {
    return undefined
  }
}

export async function readImage(path: string, at: number, i: number): Promise<{ type: string; body: Buffer } | undefined> {
  const line = await readRaw(path, at)
  if (!line) return undefined
  try {
    const image = imagesIn(JSON.parse(line.toString('utf8')))[i]
    const body = Buffer.from(image?.source.data ?? '', 'base64')
    const type = typeOfImage(body)

    return type ? { type, body } : undefined
  } catch {
    return undefined
  }
}
