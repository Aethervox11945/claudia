import { useEffect, useRef, useState } from 'preact/hooks'
import type { Device } from '../shared/types'
import { ApiError, loadDevices, removeDevice } from './api'
import { whenText } from './rows'

const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : "Can't reach your PC. Try again.")

function Remove({ device, onDone, onClose }: { device: Device; onDone: () => void; onClose: () => void }) {
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])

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
    <dialog class="sheet" ref={dialog} aria-labelledby="remove-title" onCancel={e => { e.preventDefault(); if (!isBusy) onClose() }}>
      <header><h2 id="remove-title">{device.isCurrent ? 'Remove this device?' : `Remove ${device.name}?`}</h2></header>
      <div class="ask">
        <p>{device.isCurrent
          ? 'You are signed out here right away, and your unsent drafts are deleted. To come back you need a new code from your PC.'
          : 'It is signed out right away. It can’t see your chats or run anything until you pair it again.'}</p>
      </div>
      <footer>
        <p class="error" aria-live="polite">{error}</p>
        <button class="button danger" disabled={isBusy} onClick={() => void go()}>{isBusy ? 'Removing' : 'Remove'}</button>
        <button class="button" disabled={isBusy} onClick={onClose}>Keep it</button>
      </footer>
    </dialog>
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
  const load = () => loadDevices().then(d => (setDevices(d), setError('')), e => setError(messageOf(e)))
  useEffect(() => {
    if (isOnline) void load()
  }, [isOnline])

  return (
    <section>
      <h2>Paired devices</h2>
      <p class="sub">These can read your chats and run commands on your PC. Remove any you don't use. To add one, press P in the Claude Phone window on your PC.</p>
      {!devices && !error && <p class="sub late">Loading devices</p>}
      <ul>
        {devices?.map(d => (
          <li key={d.id}>
            <div>
              <p class="who">{d.name}</p>
              {d.isCurrent && <p class="needs">This device</p>}
              <p class="sub">{about(d)}</p>
            </div>
            <button class="button" disabled={!isOnline} aria-label={`Remove ${d.isCurrent ? 'this device' : d.name}`} onClick={() => setRemoving(d)}>Remove</button>
          </li>
        ))}
      </ul>
      <p class="error" aria-live="polite">{error}</p>
      {removing && <Remove key={removing.id} device={removing} onClose={() => setRemoving(undefined)} onDone={() => {
        setRemoving(undefined)
        if (!removing.isCurrent) return void load()
        localStorage.clear()
        onUnpaired()
      }} />}
    </section>
  )
}
