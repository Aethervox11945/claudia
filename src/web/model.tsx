import { useEffect, useRef, useState } from 'preact/hooks'
import type { Effort, Model, Settings } from '../shared/types'
import { ApiError, loadModels } from './api'

// What was chosen here for the next message. Empty is "as before".
export type Pick = { model?: string; name?: string; effort?: Effort }

const EFFORT: Record<Effort, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' }

// "claude-opus-5-6" is Opus 5.6.
export function modelName(id: string) {
  const [, name, major, minor] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?!\d)/.exec(id) ?? []
  return name ? `${name[0]!.toUpperCase()}${name.slice(1)} ${major}${minor ? `.${minor}` : ''}` : id
}

export function describe(now: Settings | undefined, pick: Pick) {
  const model = pick.name ?? (now?.model && modelName(now.model))
  const effort = pick.effort ?? now?.effort
  return [model ?? 'Default model', effort && `${EFFORT[effort].toLowerCase()} effort`].filter(Boolean).join(', ')
}

export function ModelSheet({ now, pick, onPick, onClose }: { now: Settings | undefined; pick: Pick; onPick: (pick: Pick) => void; onClose: () => void }) {
  const [models, setModels] = useState<Model[]>()
  const [error, setError] = useState('')
  const [model, setModel] = useState(pick.model)
  const [effort, setEffort] = useState(pick.effort ?? now?.effort)
  const dialog = useRef<HTMLDialogElement>(null)
  const load = () => {
    setError('')
    loadModels().then(setModels, e => setError(e instanceof ApiError ? e.message : "Can't reach your PC."))
  }
  useEffect(() => {
    dialog.current?.showModal()
    load()
  }, [])

  const current = models?.find(m => m.id !== undefined && m.id === now?.model)
  const chosen = model === undefined ? current : models?.find(m => m.value === model)
  // Without a known model, all levels are offered and the PC has the last word.
  const efforts = chosen?.efforts ?? (Object.keys(EFFORT) as Effort[])
  const level = effort && efforts.includes(effort) ? effort : undefined

  const done = () => {
    const isNew = model !== undefined && chosen !== undefined && chosen !== current
    onPick({ ...(isNew ? { model, name: chosen.name } : {}), ...(level && (level !== now?.effort || isNew) ? { effort: level } : {}) })
    onClose()
  }

  return (
    <dialog class="sheet" ref={dialog} aria-labelledby="model-title" onCancel={e => { e.preventDefault(); onClose() }}>
      <header><div><h2 id="model-title">Model and effort</h2><p class="sub">For this chat, from your next message on</p></div></header>
      <div class="ask">
        {!models && !error && <p class="sub late">Loading models</p>}
        {error && <><p class="error">{error}</p><button class="button" onClick={load}>Try again</button></>}
        {models && (
          <>
            <fieldset>
              <legend>Model</legend>
              {!current && (
                <label class="option">
                  <input type="radio" name="model" checked={model === undefined} onChange={() => setModel(undefined)} />
                  <span>{now?.model ? modelName(now.model) : 'Your default model'}<span class="sub">{now?.model ? 'Used in this chat so far' : 'As set in Claude Code on your PC'}</span></span>
                </label>
              )}
              {models.map(m => (
                <label class="option" key={m.value}>
                  <input type="radio" name="model" checked={m === chosen} onChange={() => setModel(m.value)} />
                  <span>{m.name}<span class="sub">{m.about}</span></span>
                </label>
              ))}
            </fieldset>
            {efforts.length > 0 && (
              <fieldset>
                <legend>Effort</legend>
                <p class="sub">Higher levels think longer and use more of your limits.</p>
                <div class="levels">
                  {efforts.map(e => (
                    <label key={e}><input type="radio" name="effort" checked={e === level} onChange={() => setEffort(e)} /><span>{EFFORT[e]}</span></label>
                  ))}
                </div>
              </fieldset>
            )}
          </>
        )}
      </div>
      <footer>
        <div class="pair-of"><button class="button" onClick={onClose}>Cancel</button><button class="button main" disabled={!models} onClick={done}>Done</button></div>
      </footer>
    </dialog>
  )
}
