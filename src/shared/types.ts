// What the helper sends to the phone.

export type ChatState = 'working' | 'waiting' | 'open' | 'closed'

export type Chat = {
  id: string
  title: string
  folder: string
  path: string
  at: number
  state: ChatState
}

// `at` is the byte offset of the transcript line an item came from. With `n`,
// its place in that line, it names the item for good: transcripts only grow.
type Base = { at: number; n: number; time?: number }

export type DiffLine = { kind: 'add' | 'del' | 'same' | 'gap'; text: string }

export type Item = Base &
  (
    | { k: 'user'; text: string; images: number }
    | { k: 'text'; text: string }
    | { k: 'tool'; id: string; name: string; label: string; detail: string; cut: boolean; diff?: DiffLine[]; path?: string }
    | { k: 'result'; id: string; text: string; cut: boolean; error: boolean; diff?: DiffLine[] }
    | { k: 'note'; text: string }
  )

// Conversation between `after` and `before` was rewound and no longer counts.
export type Cut = { after: number; before: number }

export type Page = { items: Item[]; cuts: Cut[]; start: number; end: number; more: boolean }

export type Append = { chat: string; items: Item[]; cuts: Cut[]; end: number }
