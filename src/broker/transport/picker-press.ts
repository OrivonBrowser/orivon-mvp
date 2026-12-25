// The browser process's own record of the person's last click or key press in each page, which `fs.userSelected` spends
// before it opens a picker: the preload asks for a user activation too, but runs in the page's own process. Only input
// the browser process sees counts. No `electron` import: a page is used only through `on`.

/** Chromium's activation lasts 5 s from when the page handles the input, which a busy page does late. */
export const PICK_PRESS_MS = 10_000

const PRESSES: ReadonlySet<string> = new Set(['mouseDown', 'pointerDown', 'touchStart', 'gestureTap', 'rawKeyDown', 'keyDown'])

/** The events of a webContents this reads, typed as Electron emits them. */
export interface PressedPage {
  on: ((event: 'input-event', listener: (event: unknown, input: { type: string }) => void) => unknown) &
  ((event: 'before-mouse-event', listener: (event: unknown, input: { type: string }) => void) => unknown) &
  ((event: 'before-input-event', listener: (event: unknown, input: { type: string }) => void) => unknown) &
  ((event: 'did-frame-navigate', listener: (event: unknown, url: string, code: number, status: string, isMainFrame: boolean) => void) => unknown)
}

export interface PickerPresses {
  watch: (page: PressedPage) => void
  /** True when `sender` was pressed a moment ago; that press then opens nothing else. */
  spend: (sender: unknown) => boolean
}

/** `assisted`: assistive technology presses a control without any input event, so no press is asked for while it is on. */
export function createPickerPresses (now: () => number, assisted: () => boolean = () => false): PickerPresses {
  const pressedAt = new WeakMap<object, number>()
  return {
    watch (page) {
      const note = (_event: unknown, input: { type: string }): void => { if (PRESSES.has(input.type)) pressedAt.set(page, now()) }
      page.on('input-event', note)
      // A press in a frame from another site raises no `input-event`; this one it does, and a key raises the next.
      page.on('before-mouse-event', note)
      page.on('before-input-event', note)
      // A press belongs to the document it was made on.
      page.on('did-frame-navigate', (_event, _url, _code, _status, isMainFrame) => { if (isMainFrame) pressedAt.delete(page) })
    },
    spend (sender) {
      if (assisted()) return true
      if (typeof sender !== 'object' || sender === null) return false
      const at = pressedAt.get(sender)
      pressedAt.delete(sender)
      return at !== undefined && now() - at <= PICK_PRESS_MS
    }
  }
}
