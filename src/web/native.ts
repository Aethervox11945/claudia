import { useRef } from 'preact/hooks'

// What makes the page feel like an app: touches that can be felt, and none of
// the browser's own menus and gestures.

const OFF = 'no-vibration'
// Short and sharp, or it feels cheap: a motor needs about 10 ms to be felt, and
// past 25 it rattles. What matters more has a rhythm, never more force.
const FEEL = {
  // Moving about: a row, a fold, a choice.
  tick: 8,
  // A button that does something.
  tap: 12,
  // Press and hold, sending, stopping: a little weight.
  firm: 18,
  on: [8, 45, 14],
  off: 10,
  done: [10, 65, 16],
  error: [16, 45, 16, 45, 22],
  // Claude needs you.
  alert: [18, 90, 24],
}
type Feel = keyof typeof FEEL
const WEIGHT: Record<Feel, number> = { tick: 0, tap: 1, off: 1, on: 1, firm: 2, done: 3, error: 4, alert: 4 }
const SPACE = 60

const hasMotor = () => typeof navigator.vibrate === 'function' && navigator.maxTouchPoints > 0
// iPhones have no vibration for pages, but Safari's own switch ticks.
const hasSwitch = () => navigator.maxTouchPoints > 0 && 'switch' in HTMLInputElement.prototype
export const canVibrate = () => hasMotor() || hasSwitch()

export function isVibrating() {
  try {
    return localStorage.getItem(OFF) === null
  } catch {
    return true
  }
}
export function setVibrating(isOn: boolean) {
  try {
    if (isOn) localStorage.removeItem(OFF)
    else localStorage.setItem(OFF, '1')
  } catch {
    // Blocked: it stays as it is.
  }
}

let knob: HTMLLabelElement | undefined
function tick() {
  if (!knob) {
    knob = document.createElement('label')
    knob.ariaHidden = 'true'
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.setAttribute('switch', '')
    knob.append(box)
    knob.hidden = true
    document.head.append(knob)
  }
  knob.click()
}

let last = { at: -SPACE, weight: 0 }
export function buzz(feel: Feel = 'tap') {
  if (!isVibrating() || document.visibilityState === 'hidden') return
  // Two at once blur into one long rattle: the one that matters more wins.
  const now = performance.now()
  const weight = WEIGHT[feel]
  if (now - last.at < SPACE && weight <= last.weight) return
  last = { at: now, weight }
  if (hasMotor()) navigator.vibrate(FEEL[feel])
  else if (hasSwitch()) tick()
}

// One way of moving for everything, the same as in style.css: `--ease`, `--slow` and `--quick`.
export const EASE = 'cubic-bezier(.32, .72, 0, 1)'
export const TIME = 360
export const QUICK = 200

// What arrives while a screen slides in waits for it: drawing a long chat then
// would make the slide stutter.
let still: Promise<unknown> = Promise.resolve()
export const holdStill = () => void (still = new Promise(done => setTimeout(done, 300)))
export const settled = () => still

export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// The first that fits. Copying and switches answer for themselves.
const FELT: [string, Feel | undefined][] = [
  ['.switch, .tap, .copy, .copy-line button', undefined],
  ['.send, .stop, .button.danger', 'firm'],
  ['.button, .menu-row, .ways label, .new-chat, .start, .attach, .tool, .held-line button, .asking', 'tap'],
  ['button, a[href], input[type=radio], input[type=checkbox]', 'tick'],
]

export function feelNative() {
  const isTouch = matchMedia('(pointer: coarse)')
  document.addEventListener('click', e => {
    if (!e.isTrusted) return
    const feel = FELT.find(([where]) => (e.target as Element).closest?.(where))?.[1]
    if (feel) buzz(feel)
  }, true)
  // Typing keeps the menu to paste from.
  document.addEventListener('contextmenu', e => {
    if (isTouch.matches && !(e.target as Element).closest?.('input, textarea')) e.preventDefault()
  })
  document.addEventListener('dragstart', e => e.preventDefault())
  // Safari zooms the page with these, whatever the page says.
  document.addEventListener('gesturestart', e => e.preventDefault())
}

// Press and hold, or a right click.
export function useHold(act: () => void) {
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; x: number; y: number; isHeld: boolean }>({ x: 0, y: 0, isHeld: false }).current
  const end = () => clearTimeout(hold.timer)
  return {
    onPointerDown: (e: PointerEvent) => {
      end()
      hold.isHeld = false
      if (e.pointerType === 'mouse' || !e.isPrimary) return
      Object.assign(hold, { x: e.clientX, y: e.clientY })
      hold.timer = setTimeout(() => {
        hold.isHeld = true
        buzz('firm')
        act()
      }, 430)
    },
    onPointerMove: (e: PointerEvent) => {
      if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 10) end()
    },
    onPointerUp: end,
    onPointerCancel: end,
    onContextMenu: (e: MouseEvent) => {
      // With a mouse, text can be selected and links have a menu of their own.
      if ((e as PointerEvent).pointerType === 'mouse' && getSelection()?.isCollapsed === false) return
      e.preventDefault()
      end()
      if (!hold.isHeld) act()
      hold.isHeld = true
    },
    // Letting go is not a tap.
    onClickCapture: (e: MouseEvent) => {
      if (!hold.isHeld) return
      hold.isHeld = false
      e.preventDefault()
      e.stopPropagation()
    },
  }
}
