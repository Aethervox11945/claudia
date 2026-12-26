import { useRef } from 'preact/hooks'

// What makes the page feel like an app: touches that can be felt, and none of
// the browser's own menus and gestures.

const OFF = 'no-vibration'
const FEEL = { tap: 12, done: [12, 70, 18], alert: [30, 80, 30] }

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

export function buzz(feel: keyof typeof FEEL = 'tap') {
  if (!isVibrating()) return
  if (hasMotor()) navigator.vibrate(FEEL[feel])
  else if (hasSwitch()) tick()
}

export const isCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const FELT = '.button, .choice, .send, .stop, .tool, .fold, .menu-row, .start, .new-chat, .switch, .project-head button, .levels input, .tap, .copy, .copy-line button'

export function feelNative() {
  const isTouch = matchMedia('(pointer: coarse)')
  document.addEventListener('click', e => {
    if (e.isTrusted && (e.target as Element).closest?.(FELT)) buzz()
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
        buzz()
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
