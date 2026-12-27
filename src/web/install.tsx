import { useEffect, useState } from 'preact/hooks'
import { copy } from './copy'
import { buzz } from './native'
import { CROSS, Icon, Sheet } from './ui'

// Putting the app on the home screen. Android offers this to the page, once and
// early; on an iPhone only the person can do it.

type Offer = Event & { prompt(): Promise<unknown>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

const LATER = 'no-install'
let offer: Offer | undefined
let isDone = false
const waiting = new Set<() => void>()
const tellAll = () => waiting.forEach(tell => tell())

export function watchInstall() {
  addEventListener('beforeinstallprompt', e => {
    e.preventDefault()
    offer = e as Offer
    tellAll()
  })
  addEventListener('appinstalled', () => {
    offer = undefined
    isDone = true
    tellAll()
  })
  // It also keeps the app on the phone, see sw.js.
  if (!isSecureContext || !navigator.serviceWorker) return
  const isFirst = !navigator.serviceWorker.controller
  navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  let isOld = false
  navigator.serviceWorker.addEventListener('controllerchange', () => void (isOld = !isFirst))
  // A newer version comes in while nobody is looking, and nothing is open.
  document.addEventListener('visibilitychange', () => {
    if (isOld && document.visibilityState === 'hidden' && !document.querySelector('dialog[open]')) location.reload()
  })
}

const isApple = () => 'standalone' in navigator && navigator.maxTouchPoints > 0
const isApp = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
// A page shown inside another app, such as a QR scanner, can't be installed.
const isInside = () => /; wv\)/.test(navigator.userAgent) || (isApple() && !/Safari\//.test(navigator.userAgent))

function useInstall() {
  const [, tell] = useState(0)
  useEffect(() => {
    const again = () => tell(n => n + 1)
    waiting.add(again)
    return () => void waiting.delete(again)
  }, [])

  return { canInstall: !isDone && !isApp() && (offer !== undefined || navigator.maxTouchPoints > 0) }
}

const SHARE = 'M10 12.5V3M6.75 6 10 2.75 13.25 6M6.5 8.5H6A1.5 1.5 0 0 0 4.5 10v5.5A1.5 1.5 0 0 0 6 17h8a1.5 1.5 0 0 0 1.5-1.5V10A1.5 1.5 0 0 0 14 8.5h-.5'
const ADD = 'M6 3.5h8A2.5 2.5 0 0 1 16.5 6v8a2.5 2.5 0 0 1-2.5 2.5H6A2.5 2.5 0 0 1 3.5 14V6A2.5 2.5 0 0 1 6 3.5ZM10 7v6M7 10h6'
const DOTS = 'M10 4.5h.01M10 10h.01M10 15.5h.01'
const OUT = 'M11.5 4H16v4.5M16 4l-6.5 6.5M8.5 5H6a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2v-2.5'

function Steps({ onClose }: { onClose: () => void }) {
  const [said, setSaid] = useState('')
  const inside = isInside()
  const browser = isApple() ? 'Safari' : 'Chrome'
  const steps: [string, string][] = inside
    ? [[OUT, `Copy the address and open it in ${browser}`], [ADD, `Pair there: press P on your PC for a code`], [ADD, 'Then tap Add in the app again']]
    : isApple()
      ? [[SHARE, 'Tap Share in the browser bar'], [ADD, 'Scroll down and tap Add to Home Screen'], ['m4.5 10.5 3.5 3.5 7.5-8', 'Tap Add']]
      : [[DOTS, 'Tap the menu at the top right of your browser'], [ADD, 'Tap Add to Home screen or Install app'], ['m4.5 10.5 3.5 3.5 7.5-8', 'Tap Install']]

  return (
    <Sheet titleId="install-title" onClose={onClose}>
      <header><div>
        <h2 id="install-title">{inside ? `Open it in ${browser} first` : 'Add it to your home screen'}</h2>
        <p class="sub">{inside ? "You're looking at this inside another app, which can't add it." : 'It then opens like any other app, without the browser around it.'}</p>
      </div></header>
      <div class="sheet-body">
        <ol class="steps">{steps.map(([d, text]) => <li><span class="choice-icon"><Icon d={d} /></span>{text}</li>)}</ol>
        {!inside && <p class="sub">{isApple() ? 'The new app may ask for a pairing code once. Press P in the Claudia window on your PC to get it.' : `No such entry? Copy the address and open it in ${browser}.`}</p>}
      </div>
      <footer>
        <p role="status" class="sub">{said}</p>
        <button class="button" onClick={() => void copy(`${location.origin}/`).then(ok => { if (ok) buzz('done'); setSaid(ok ? 'Address copied' : `The address is ${location.origin}`) })}>Copy the address</button>
        <button class="button main" onClick={onClose}>Done</button>
      </footer>
    </Sheet>
  )
}

function useAdd() {
  const [isGuided, setGuided] = useState(false)
  const add = async () => {
    const mine = offer
    if (!mine) return setGuided(true)
    // It can be used only once. A browser may bring a new one.
    offer = undefined
    await mine.prompt().catch(() => setGuided(true))
    const { outcome } = await mine.userChoice
    if (outcome === 'accepted') isDone = true
    tellAll()
  }

  return { add: () => void add(), guide: isGuided && <Steps onClose={() => setGuided(false)} /> }
}

// On the list, until it is added or sent away.
export function InstallCard() {
  const { canInstall } = useInstall()
  const { add, guide } = useAdd()
  const [isLater, setLater] = useState(() => {
    try {
      return localStorage.getItem(LATER) !== null
    } catch {
      return false
    }
  })
  const later = () => {
    setLater(true)
    try {
      localStorage.setItem(LATER, '1')
    } catch {
      // It comes back next time.
    }
  }
  if (!canInstall || isLater) return null

  return (
    <section class="install" aria-label="Install the app">
      <img src="/icon-192.png?v=2" alt="" width="48" height="48" />
      <p>Install Claudia<span class="sub">Full screen, own icon</span></p>
      <button class="button small" onClick={add}>Install</button>
      <button class="drop" aria-label="Not now. You can still do this in Settings" onClick={later}><Icon d={CROSS} /></button>
      {guide}
    </section>
  )
}

export function InstallSetting() {
  const { canInstall } = useInstall()
  const { add, guide } = useAdd()
  if (!canInstall) return null

  return (
    <section>
      <h2>Home screen</h2>
      <p class="sub">Opens like any other app, without the browser around it.</p>
      <button class="button main" onClick={add}>Install the app</button>
      {guide}
    </section>
  )
}
