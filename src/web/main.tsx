import { render } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Chat } from '../shared/types'
import { Accounts } from './accounts'
import { ApiError, checkPaired, Connection, pair } from './api'
import { ChatView } from './chat'
import type { ChatHooks } from './chat'
import { List } from './list'
import { watchInstall } from './install'
import { applyLook } from './look'
import { buzz, feelNative, isCalm } from './native'
import { NewChat } from './new'
import { clearNotifications, keepPush } from './notifications'
import { familyOf } from './rows'

// Screens other than a chat.
const SCREENS = ['accounts', 'new']
const screenInUrl = () => SCREENS.find(s => location.hash === `#/${s}`) ?? chatInUrl()

const chatInUrl = () => /^#\/chat\/([\w-]+)$/.exec(location.hash)?.[1]

const deviceName = () => (/iPhone|iPad|Android/.exec(navigator.userAgent)?.[0] ?? 'Browser on this PC')

// The code in the QR link, taken out of the address right away.
function takeCode() {
  const code = /^#pair=([\w-]+)$/.exec(location.hash)?.[1]
  if (code) history.replaceState(null, '', '/')

  return code
}

function Pair({ code: scanned, onPaired }: { code: string | undefined; onPaired: () => void }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [isBusy, setBusy] = useState(scanned !== undefined)

  const send = async (value: string) => {
    if (value.replace(/[^a-z0-9]/gi, '').length !== 10) return setError('Enter all 10 characters of the code.')
    setBusy(true)
    setError('')
    try {
      await pair(value, deviceName())
      buzz('done')
      onPaired()
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? 'That code is wrong or has expired. Press P on your PC for a new one.' : "Can't reach your PC. Check that Claude Phone is running there.")
      setBusy(false)
    }
  }
  useEffect(() => {
    if (scanned) void send(scanned)
  }, [])

  return (
    <form class="pair" onSubmit={e => { e.preventDefault(); void send(code) }}>
      <h1>Pair this phone</h1>
      <p>Scan the QR code in the Claude Phone window on your PC, or type the code shown below it.</p>
      <label for="code">Pairing code</label>
      <input id="code" value={code} onInput={e => { setCode(e.currentTarget.value); setError('') }} autocomplete="one-time-code" autocapitalize="characters" spellcheck={false} maxLength={14} aria-describedby="pair-error" />
      <p id="pair-error" class="error" aria-live="polite">{error}</p>
      <button class="button main" disabled={isBusy}>{isBusy ? 'Pairing' : 'Pair phone'}</button>
    </form>
  )
}

function Main({ onUnpaired }: { onUnpaired: () => void }) {
  const [chats, setChats] = useState<Map<string, Chat>>()
  const [isOnline, setOnline] = useState(true)
  // The screen over the list, and the one that is sliding away.
  const [{ open, leaving, how }, setView] = useState<{ open?: string; leaving?: string; how: 'slide' | 'fade' | 'still' }>(() => ({ open: screenInUrl(), how: 'still' }))
  const isMoved = useRef(false)
  const hooks = useRef<ChatHooks>({}).current
  const [connection] = useState(() => new Connection({
    chats: ({ full, changed, gone }) => setChats(old => {
      const next = new Map(full ? [] : old)
      for (const chat of changed) next.set(chat.id, chat)
      for (const id of gone) next.delete(id)
      return next
    }),
    append: a => hooks.append?.(a),
    reset: () => hooks.reset?.(),
    run: c => hooks.run?.(c.run),
    delta: d => hooks.delta?.(d),
    online: setOnline,
    unpaired: onUnpaired,
  }))

  useEffect(() => {
    const onHash = () => {
      const id = screenInUrl()
      // Lets the back arrow undo the tap that opened the screen.
      if (id) history.replaceState({ inApp: true }, '')
      // A swipe back that the phone has animated already needs nothing more.
      const isStill = isMoved.current || isCalm()
      isMoved.current = false
      setView(old => ({ open: id, leaving: id || isStill ? undefined : old.open, how: isStill ? 'still' : id && old.open ? 'fade' : 'slide' }))
    }
    const onPop = (e: PopStateEvent) => void (isMoved.current = (e as { hasUAVisualTransition?: boolean }).hasUAVisualTransition === true)
    addEventListener('popstate', onPop)
    addEventListener('hashchange', onHash)
    if (!open || SCREENS.includes(open)) connection.open()
    return () => {
      removeEventListener('hashchange', onHash)
      removeEventListener('popstate', onPop)
      connection.close()
    }
  }, [])

  useEffect(() => {
    keepPush().catch(() => undefined)
    // A tap on a notification while the app is open.
    const onTap = ({ data }: MessageEvent) => {
      if (/^#\/(chat\/[\w-]+)?$/.test(data?.hash)) location.hash = data.hash
    }
    navigator.serviceWorker?.addEventListener('message', onTap)
    return () => navigator.serviceWorker?.removeEventListener('message', onTap)
  }, [])
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setView(v => ({ ...v, leaving: undefined })), 280)
    return () => clearTimeout(timer)
  }, [leaving])
  // What is on screen needs no notification any more.
  useEffect(() => {
    const clear = () => {
      if (open && !SCREENS.includes(open) && document.visibilityState === 'visible') clearNotifications(open).catch(() => undefined)
    }
    clear()
    document.addEventListener('visibilitychange', clear)
    return () => document.removeEventListener('visibilitychange', clear)
  }, [open])

  // The list stays in place behind a chat, so going back keeps its position.
  const shown = open ?? leaving
  const over = { class: `screen over ${open ? how : 'gone'}`, inert: !open }
  return (
    <>
      <div class={`screen ${open ? 'behind' : ''} ${how}`} inert={open !== undefined}><List chats={chats} isOnline={isOnline} /></div>
      {shown === 'new' && <div key="new" {...over}><NewChat isOnline={isOnline} /></div>}
      {shown === 'accounts' && <div key="accounts" {...over}><Accounts onUnpaired={() => { history.replaceState(null, '', '/'); onUnpaired() }} isOnline={isOnline} isRunning={[...(chats?.values() ?? [])].some(c => c.isPhone)} /></div>}
      {shown && !SCREENS.includes(shown) && <div key={shown} {...over}><ChatView id={shown} chat={chats?.get(shown)} family={chats ? familyOf(shown, chats) : []} isOnline={isOnline} connection={connection} hooks={hooks} /></div>}
    </>
  )
}

function App() {
  const [code, setCode] = useState(takeCode)
  const [state, setState] = useState<'checking' | 'pair' | 'ready'>(code ? 'pair' : 'checking')
  useEffect(() => {
    // A pairing link opened while the app is already on screen.
    const onHash = () => location.hash.startsWith('#pair=') && location.reload()
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])
  useEffect(() => {
    if (state !== 'checking') return
    // Only a clear refusal means unpaired; a PC that is off is just offline.
    checkPaired().then(() => setState('ready'), e => setState(e instanceof ApiError && e.status === 401 ? 'pair' : 'ready'))
  }, [])
  if (state === 'checking') return null

  return state === 'pair' ? <Pair code={code} onPaired={() => { setCode(undefined); setState('ready') }} /> : <Main onUnpaired={() => setState('pair')} />
}

// iOS lays the keyboard over the page; this keeps the bottom bar above it.
const fit = () => {
  // Zooming into an image shrinks the view too, but moves nothing.
  if (visualViewport!.scale > 1.01) return
  const { style, dataset } = document.documentElement
  style.setProperty('--height', `${visualViewport!.height}px`)
  style.setProperty('--top', `${visualViewport!.offsetTop}px`)
  dataset.keyboard = String(innerHeight - visualViewport!.height > 120)
}
if (window.visualViewport) {
  fit()
  visualViewport!.addEventListener('resize', fit)
  visualViewport!.addEventListener('scroll', fit)
}

applyLook()
feelNative()
watchInstall()
render(<App />, document.getElementById('app')!)
