import { useEffect, useRef, useState } from 'preact/hooks'
import type { Device } from '../shared/types'
import { ApiError, dropPairCode, loadDevices, newPairCode, removeDevice } from './api'
import type { PairCode } from './api'
import { buzz } from './native'
import { whenText } from './rows'
import { Loading, Sheet } from './ui'

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")

function Remove({ device, onDone, onClose }: { device: Device; onDone: () => void; onClose: () => void }) {
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const go = async () => {
    setBusy(true)
    setError('')
    try {
      await removeDevice(device.id)
      onDone()
    } catch (e) {
      // Someone else removed it first.
      if (e instanceof ApiError && e.status === 404) return onDone()
      setError(messageOf(e))
      setBusy(false)
    }
  }

  return (
    <Sheet titleId="remove-title" isStuck={isBusy} onClose={onClose}>
      <header><h2 id="remove-title">{device.isCurrent ? 'Remove this device?' : `Remove ${device.name}?`}</h2></header>
      <div class="sheet-body">
        <p>{device.isCurrent
          ? 'You are signed out here right away, and your unsent drafts are deleted. To come back you need a new code from your PC.'
          : 'It is signed out right away. It can’t see your chats or run anything until you pair it again.'}</p>
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        <button class="button danger" disabled={isBusy} onClick={() => void go()}>{isBusy ? 'Removing' : 'Remove'}</button>
        <button class="button" disabled={isBusy} onClick={onClose}>Keep it</button>
      </footer>
    </Sheet>
  )
}

const pathOf = (qr: string[]) => qr.map((row, y) => [...row.matchAll(/1+/g)].map(m => `M${m.index} ${y}h${m[0].length}v1h-${m[0].length}z`).join('')).join('')

function PairAnother({ known, onPaired, onClose }: { known: string[]; onPaired: () => void; onClose: () => void }) {
  const [code, setCode] = useState<PairCode>()
  const [added, setAdded] = useState<string>()
  const [isOver, setOver] = useState(false)
  const [error, setError] = useState('')
  const shown = useRef<string | undefined>(undefined)
  const isGone = useRef(false)
  const drop = () => { if (shown.current) dropPairCode(shown.current).catch(() => undefined) }
  const ask = () => {
    setError('')
    newPairCode().then(c => {
      shown.current = c.code
      if (isGone.current) return drop()
      setOver(false)
      setCode(c)
    }, e => setError(messageOf(e)))
  }
  // A code nobody looks at is a code nobody should use.
  useEffect(() => {
    ask()
    return () => {
      isGone.current = true
      drop()
    }
  }, [])
  useEffect(() => {
    if (!code || added) return
    const timer = setInterval(() => {
      if (Date.now() >= code.endsAt) return setOver(true)
      loadDevices().then(devices => {
        const one = devices.find(d => !known.includes(d.id))
        if (!one || isGone.current) return
        shown.current = undefined
        setAdded(one.name)
        buzz('done')
        onPaired()
      }, () => undefined)
    }, 2000)
    return () => clearInterval(timer)
  }, [code, added])

  return (
    <Sheet titleId="pair-title" onClose={onClose}>
      <header><div><h2 id="pair-title">{added ? `${added} is paired` : 'Pair another device'}</h2>
        <p class="sub">{added ? 'It can use Claude on your PC now.' : 'Turn on Tailscale there, with the same account. Then scan this with its camera.'}</p></div></header>
      {!added && (
        <div class="sheet-body">
          {code && !isOver && <>
            <svg class="qr" viewBox={`-4 -4 ${code.qr.length + 8} ${code.qr.length + 8}`} role="img" aria-label="QR code for pairing"><path d={pathOf(code.qr)} /></svg>
            <p class="note">Or open {code.url.replace('https://', '')} there and type</p>
            <p class="typed">{code.code.slice(0, 5)}-{code.code.slice(5)}</p>
            <p class="note">Works once, for 10 minutes. Only while this is open.</p>
          </>}
          {isOver && <p>This code is no longer valid.</p>}
          {!code && !error && <Loading what="Getting a code" />}
        </div>
      )}
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        {!added && (isOver || error) && <button class="button main" onClick={ask}>New code</button>}
        <button class={added ? 'button main' : 'button'} onClick={onClose}>{added ? 'Done' : 'Cancel'}</button>
      </footer>
    </Sheet>
  )
}

function about({ addedAt, seenAt }: Device) {
  const added = `Paired ${new Date(addedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
  if (!seenAt) return added
  const when = whenText(seenAt)

  // It is only noted once an hour.
  return `${added}, last used ${Date.now() - seenAt < 3_700_000 ? 'within the hour' : when === 'Yesterday' ? 'yesterday' : / h$/.test(when) ? `${when} ago` : when}`
}

export function Devices({ isOnline, onUnpaired }: { isOnline: boolean; onUnpaired: () => void }) {
  const [devices, setDevices] = useState<Device[]>()
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState<Device>()
  const [isAdding, setAdding] = useState(false)
  const load = () => loadDevices().then(d => (setDevices(d), setError('')), e => setError(messageOf(e)))
  useEffect(() => {
    if (isOnline) void load()
  }, [isOnline])

  return (
    <section>
      <h2>Paired devices</h2>
      <p class="sub">These can read your chats and run commands on your PC. Pair as many as you like, and remove any you don't use.</p>
      {!devices && !error && <Loading what="Loading devices" />}
      <ul class="group">
        {devices?.map(d => (
          <li key={d.id}>
            <div>
              <p class="who">{d.name}</p>
              {d.isCurrent && <p class="needs">This device</p>}
              <p class="sub">{about(d)}</p>
            </div>
            <button class="button small" disabled={!isOnline} aria-label={`Remove ${d.isCurrent ? 'this device' : d.name}`} onClick={() => setRemoving(d)}>Remove</button>
          </li>
        ))}
      </ul>
      {devices && <button class="button add" disabled={!isOnline} onClick={() => setAdding(true)}>Pair another device</button>}
      <p class="error" aria-live="polite">{error}</p>
      {isAdding && devices && <PairAnother known={devices.map(d => d.id)} onPaired={() => void load()} onClose={() => setAdding(false)} />}
      {removing && <Remove key={removing.id} device={removing} onClose={() => setRemoving(undefined)} onDone={() => {
        setRemoving(undefined)
        if (!removing.isCurrent) return void load()
        localStorage.clear()
        onUnpaired()
      }} />}
    </section>
  )
}
