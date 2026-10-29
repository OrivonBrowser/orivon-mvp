// What an end-to-end spec uses to drive the confirmation sheet and the wash behind it (src/main/shell/confirm-sheet/).
// The wash is proven with the display's own pointer and keyboard: a debugger's input is injected into the page and so
// never meets the view stack the wash lies in.
import { execFileSync } from 'node:child_process'
import type { ElectronApplication } from 'playwright'
import { pressPointer } from './native-pointer.js'

type App = ElectronApplication

/** The wheel buttons of the display: 4 turns it up, 5 down. */
export const WHEEL_DOWN = 5
export const MIDDLE_BUTTON = 2

/** The centre of the tab in front, in screen pixels: the window's content plus the view's place in it. */
export async function tabCentre (app: App): Promise<{ x: number, y: number }> {
  const at = await app.evaluate(({ BaseWindow }) => {
    const win = BaseWindow.getAllWindows()[0]
    if (win === undefined) return null
    const content = win.getContentBounds()
    const tabs = win.contentView.children.filter((child) => {
      const url = (child as unknown as { webContents?: { getURL: () => string } }).webContents?.getURL() ?? ''
      return url.startsWith('http') && child.getVisible()
    })
    const bounds = tabs.at(-1)?.getBounds()
    return bounds === undefined ? null : { x: content.x + bounds.x + bounds.width / 2, y: content.y + bounds.y + bounds.height / 2 }
  })
  if (at === null) throw new Error('no web tab is showing')
  return at
}

/** A key press by the display, with the pointer at (x, y): the display sends the key to the window under it. `keysym` is an X name such as `a`, `Return` or `Tab`. */
export function pressDisplayKey (x: number, y: number, keysym: string): void {
  const script = [
    'import ctypes, sys, time',
    "x11 = ctypes.CDLL('libX11.so.6'); xtst = ctypes.CDLL('libXtst.so.6')",
    'x11.XOpenDisplay.restype = ctypes.c_void_p',
    'x11.XStringToKeysym.restype = ctypes.c_ulong',
    'x11.XKeysymToKeycode.restype = ctypes.c_ubyte',
    'x11.XKeysymToKeycode.argtypes = [ctypes.c_void_p, ctypes.c_ulong]',
    'display = ctypes.c_void_p(x11.XOpenDisplay(None))',
    'x, y = int(sys.argv[1]), int(sys.argv[2])',
    'code = x11.XKeysymToKeycode(display, x11.XStringToKeysym(sys.argv[3].encode()))',
    'xtst.XTestFakeMotionEvent(display, -1, x, y, 0); x11.XFlush(display); time.sleep(0.15)',
    'xtst.XTestFakeKeyEvent(display, code, 1, 0); x11.XFlush(display); time.sleep(0.08)',
    'xtst.XTestFakeKeyEvent(display, code, 0, 0); x11.XFlush(display); time.sleep(0.1)',
    'x11.XCloseDisplay(display)'
  ].join('\n')
  execFileSync('python3', ['-c', script, String(Math.round(x)), String(Math.round(y)), keysym], { timeout: 15_000 })
}

/** Everything the display can say to a page without opening a menu: a left and a middle press, a wheel turn and a key. */
export function useDisplayInputOn (at: { x: number, y: number }): void {
  pressPointer(at.x, at.y, 1)
  pressPointer(at.x, at.y, MIDDLE_BUTTON)
  pressPointer(at.x, at.y, WHEEL_DOWN)
  pressDisplayKey(at.x, at.y, 'a')
}

/** Puts the wash alone over the tab in front, or takes it away (the e2e build's test hook). */
export async function setCover (app: App, on: boolean): Promise<void> {
  await app.evaluate((_electron, wanted) => {
    (globalThis as unknown as { __orivonDevAskConfirmation?: { cover: (on: boolean) => void } }).__orivonDevAskConfirmation?.cover(wanted)
  }, on)
}

/** How many listeners the tab in front has for the two events the wash drops. */
export async function inputListeners (app: App, urlPart: string): Promise<{ keys: number, mouse: number }> {
  return await app.evaluate(({ webContents }, part) => {
    const target = webContents.getAllWebContents().find((wc) => wc.getURL().includes(part))
    return { keys: target?.listenerCount('before-input-event') ?? -1, mouse: target?.listenerCount('before-mouse-event') ?? -1 }
  }, urlPart)
}
