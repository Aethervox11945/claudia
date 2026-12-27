import type { Chat } from '../shared/types'
import { ids, saved } from './saved'

// Chats with news nobody has looked at yet. They stay marked until they are
// opened, also when the notification itself was swiped away.
export const unread = saved('unread', ids)

// Where sw.js leaves the chat of every notification: it can't reach what the page keeps.
const INBOX = 'unread'
const MOST = 200

export function markUnread(chats: string[]) {
  const all = unread.get()
  const fresh = chats.filter(id => !all.includes(id))
  if (fresh.length > 0) unread.set([...all, ...fresh].slice(-MOST))
}

let last: Promise<void> = Promise.resolve()
// Takes in what has come, one after the other, so that nothing read comes back.
export function collectUnread(read?: string): Promise<void> {
  const take = async () => {
    if ('caches' in globalThis) {
      const inbox = await caches.open(INBOX)
      const found = await inbox.keys()
      markUnread(found.map(r => new URL(r.url).pathname.split('/').at(-1)!).filter(id => id !== read))
      await Promise.all(found.map(r => inbox.delete(r)))
    }
  }
  if (read !== undefined && unread.get().includes(read)) unread.set(unread.get().filter(id => id !== read))

  return (last = last.then(take).catch(() => undefined))
}

// Claude finished in these while the list was open, or while the phone was away.
export const finishedIn = (before: Map<string, Chat>, changed: Chat[]) =>
  changed.filter(c => before.get(c.id)?.state === 'working' && (c.state === 'open' || c.state === 'closed')).map(c => c.id)
