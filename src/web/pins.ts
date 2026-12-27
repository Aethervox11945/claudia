import type { Order } from './rows'
import { ids, saved } from './saved'

// Chats and projects kept at the top, and lists put in order by hand.
export const pins = saved('pins', ids)
export const projectPins = saved('project-pins', ids)

const isOrder = (o: unknown): o is Order => typeof o === 'object' && o !== null && typeof (o as Order).at === 'number' && Array.isArray((o as Order).ids)
export const orders = saved('order', raw => new Map(Object.entries(raw && typeof raw === 'object' ? raw : {}).filter((e): e is [string, Order] => isOrder(e[1]))), all => Object.fromEntries(all))

const flip = (list: string[], id: string) => (list.includes(id) ? list.filter(p => p !== id) : [id, ...list])
export const togglePin = (id: string) => pins.set(flip(pins.get(), id))
export const toggleProjectPin = (key: string) => projectPins.set(flip(projectPins.get(), key))

export function setOrder(list: string, order: string[] | undefined) {
  const next = new Map(orders.get())
  if (order) next.set(list, { at: Date.now(), ids: order })
  else next.delete(list)
  orders.set(next)
}
