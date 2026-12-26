import { useEffect, useState } from 'preact/hooks'
import { ApiError, loadPush, savePush, testPush } from './api'

const isAble = () => isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
// Only Safari on iPhone and iPad has this, and there only an installed app gets notifications.
const needsInstall = () => (navigator as { standalone?: boolean }).standalone === false && navigator.maxTouchPoints > 0

const current = async () => (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) ?? undefined

const toBytes = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => a != null && String(new Uint8Array(a)) === String(b)

async function subscribe(key: string) {
  await navigator.serviceWorker.register('/sw.js')
  const { pushManager } = await navigator.serviceWorker.ready
  const applicationServerKey = toBytes(key)
  const old = await pushManager.getSubscription()
  if (old && sameKey(old.options.applicationServerKey, applicationServerKey)) return old
  await old?.unsubscribe()

  return pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
}

// Browsers change the address now and then, so the PC hears it at every start.
export async function keepPush() {
  if (!isAble() || Notification.permission !== 'granted') return
  const mine = await current()
  if (!mine) return
  const { key } = await loadPush()
  await savePush(await subscribe(key))
}

export async function clearNotifications(chat: string) {
  if (!('serviceWorker' in navigator)) return
  const shown = await (await navigator.serviceWorker.getRegistration())?.getNotifications?.({ tag: chat })
  shown?.forEach(n => n.close())
  const left = await (await navigator.serviceWorker.getRegistration())?.getNotifications?.()
  if (!left?.length) await (navigator as { clearAppBadge?: () => Promise<void> }).clearAppBadge?.()
}

type State = 'checking' | 'install' | 'unable' | 'blocked' | 'off' | 'on'

export function Notifications({ isOnline }: { isOnline: boolean }) {
  const [state, setState] = useState<State>('checking')
  const [busy, setBusy] = useState<'switch' | 'test'>()
  const [error, setError] = useState('')
  const [said, setSaid] = useState('')

  useEffect(() => {
    if (needsInstall()) return setState('install')
    if (!isAble()) return setState('unable')
    if (Notification.permission === 'denied') return setState('blocked')
    if (isOnline) Promise.all([loadPush(), current()]).then(([{ isOn }, mine]) => setState(isOn && mine ? 'on' : 'off'), () => setState('off'))
  }, [isOnline])

  const doing = (what: 'switch' | 'test', act: () => Promise<void>, failed: string) => async () => {
    setBusy(what)
    setError('')
    setSaid('')
    try {
      await act()
    } catch (e) {
      setError(e instanceof ApiError ? e.message : failed)
    }
    setBusy(undefined)
  }
  const turnOn = doing('switch', async () => {
    // First, while the tap still counts as the reason for asking.
    const answer = await Notification.requestPermission()
    if (answer !== 'granted') return setState(answer === 'denied' ? 'blocked' : 'off')
    const { key } = await loadPush()
    await savePush(await subscribe(key))
    setState('on')
  }, "Couldn't turn notifications on. Try again.")
  const turnOff = doing('switch', async () => {
    await savePush(undefined)
    await (await current())?.unsubscribe()
    setState('off')
  }, "Can't reach your PC. Try again.")
  const test = doing('test', async () => {
    await testPush()
    setSaid('Sent. It shows up in a moment.')
  }, "Can't reach your PC. Try again.")

  return (
    <section>
      <h2>Notifications</h2>
      <p class="sub">When Claude needs your answer or finishes, on this device. They show the chat's name and the start of Claude's answer, never a command.</p>
      {state === 'install' && <p>Install the app first, with the button above. Open it from your Home Screen and come back to this page.</p>}
      {state === 'unable' && <p>This browser can't show notifications from Claude Phone.</p>}
      {state === 'blocked' && <p>Notifications are blocked. Allow them for Claude Phone in your phone's settings, then open the app again.</p>}
      {state === 'off' && <button class="button main" disabled={!isOnline || busy !== undefined} onClick={() => void turnOn()}>{busy ? 'Turning on' : 'Turn on notifications'}</button>}
      {state === 'on' && (
        <div class="pair-of">
          <button class="button" disabled={!isOnline || busy !== undefined} onClick={() => void test()}>{busy === 'test' ? 'Sending' : 'Send a test'}</button>
          <button class="button" disabled={!isOnline || busy !== undefined} onClick={() => void turnOff()}>{busy === 'switch' ? 'Turning off' : 'Turn off'}</button>
        </div>
      )}
      <p role="status">{said}</p>
      <p class="error" aria-live="polite">{error}</p>
    </section>
  )
}
