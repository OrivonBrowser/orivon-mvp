import type { PressButton } from '../../main/shell/press-stamps.js'
import type { OrivonShell } from '../../preload/shell.js'

/** How long the pointer rests on a button before its popup is built: one that only crosses the toolbar builds nothing. */
export const REST_MS = 60

/**
 * What every button that opens a popup tells main besides its click: the press, stamped by main so the click that follows
 * reads as the same gesture however long the button was held (src/main/shell/press-stamps.ts), and the pointer resting on
 * it, or the keyboard reaching it, so the popup's page is drawn by the time the click comes. `name` is asked each time: a
 * button may open another popup on another page.
 */
export function popupButton (button: HTMLElement, shell: Pick<OrivonShell, 'press' | 'prewarm'>, name: () => PressButton): void {
  let rest: ReturnType<typeof setTimeout> | undefined
  const prewarm = (): void => { shell.prewarm(name()) }
  button.addEventListener('pointerenter', () => { clearTimeout(rest); rest = setTimeout(prewarm, REST_MS) })
  button.addEventListener('pointerleave', () => { clearTimeout(rest) })
  button.addEventListener('focus', prewarm)
  button.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    shell.press(name())
    prewarm()
  })
}
