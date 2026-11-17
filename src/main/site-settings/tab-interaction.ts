// When the person last clicked or pressed a key in each tab, and whether that
// input has already been spent on a window. Only input the browser process
// sees counts: a script's `dispatchEvent` never reaches it. Keyed weakly by
// the tab's webContents. No `electron` import: a tab is used only through `on`.

/** What `input-event` says of an input: its kind and the modifiers held. It does not name a key; `before-input-event` does (`KeyInput`). */
export interface PressInput {
  readonly type: string
  readonly modifiers?: readonly string[]
}

/** What `before-input-event` says of a key: which one, and whether Control, Alt or Meta is held. */
export interface KeyInput {
  readonly type: string
  readonly key: string
  readonly control?: boolean
  readonly alt?: boolean
  readonly meta?: boolean
}

/** The events of a tab's webContents the presses are read from, typed as Electron emits them. */
export interface PressSource {
  on: ((event: 'input-event', listener: (event: unknown, input: PressInput) => void) => unknown) &
  ((event: 'before-input-event', listener: (event: unknown, input: KeyInput) => void) => unknown)
}

/** The events of a tab's webContents this reads. */
export interface InputTab extends PressSource {
  on: PressSource['on'] & ((event: 'did-navigate', listener: () => void) => unknown)
}

export interface Interaction {
  readonly at: number | null
  readonly consumed: boolean
}

/**
 * Input the person has to make on purpose; pointer movement, scrolling and key release are not. A touch or a pen counts when it is lifted, as in
 * Chromium: one that turns into a scroll has not pressed anything, and a touch that has only started is not yet a press. A key counts through
 * `watchPresses`, which leaves out the keys that are not one.
 */
export const DELIBERATE_INPUT: ReadonlySet<string> = new Set(['mouseDown', 'pointerUp', 'touchEnd', 'rawKeyDown', 'keyDown'])

/** Keys that press nothing: they only hold a modifier, or the browser takes them for its own (the function keys: reload, full screen, tools). */
const NOT_A_PRESS = /^(?:escape|esc|control|ctrl|shift|alt|altgraph|meta|command|cmd|super|os|hyper|fn|fnlock|capslock|numlock|scrolllock|f(?:[1-9]|1\d|2[0-4]))$/i
/** A key held with one of these is a shortcut of the browser or the system, never a press at the page. */
const SHORTCUT_MODIFIERS = new Set(['control', 'ctrl', 'alt', 'meta', 'command', 'cmd'])
const KEY_DOWN = new Set(['rawKeyDown', 'keyDown'])
/** A key's `before-input-event` and its `input-event` are one keystroke when they come this close. */
const SAME_KEYSTROKE_MS = 100

/** Whether a key goes to the page as a press: no Escape, no modifier alone, no function key, and none held with Control, Alt or Meta. */
export function pressesAtPage (input: KeyInput): boolean {
  return !NOT_A_PRESS.test(input.key) && input.control !== true && input.alt !== true && input.meta !== true
}

/**
 * Calls `onPress` for each input of the person's own at the page: a click, a lifted touch, a key that presses something. Electron names the key only
 * on `before-input-event`, which comes first for a keystroke that reaches the page; the key the `input-event` that follows belongs to is the one it named.
 */
export function watchPresses (tab: PressSource, clock: () => number, onPress: () => void): void {
  let key: { readonly at: number, readonly presses: boolean } | undefined
  tab.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown') key = { at: clock(), presses: pressesAtPage(input) }
  })
  tab.on('input-event', (_event, input) => {
    if (!DELIBERATE_INPUT.has(input.type)) return
    if (KEY_DOWN.has(input.type)) {
      const named = key
      key = undefined
      if ((input.modifiers ?? []).some((modifier) => SHORTCUT_MODIFIERS.has(modifier.toLowerCase()))) return
      if (named !== undefined && !named.presses && clock() - named.at <= SAME_KEYSTROKE_MS) return
    }
    onPress()
  })
}

/** `spender` is who spent the input, so a spend is given back by its own hand alone. */
interface Mark { at: number | null, consumed: boolean, spender: object | undefined }

export class TabInteraction<T extends InputTab & object> {
  private readonly marks = new WeakMap<T, Mark>()

  constructor (private readonly clock: () => number = Date.now) {}

  /** Starts listening to `tab`; calling it again does nothing. */
  watch (tab: T): void {
    if (this.marks.has(tab)) return
    const mark: Mark = { at: null, consumed: false, spender: undefined }
    this.marks.set(tab, mark)
    watchPresses(tab, this.clock, () => {
      mark.at = this.clock()
      mark.consumed = false
      mark.spender = undefined
    })
    // Input belongs to the document it was made on: a page reached by a click cannot spend the click that led to it.
    tab.on('did-navigate', () => {
      mark.at = null
      mark.consumed = false
      mark.spender = undefined
    })
  }

  read (tab: T): Interaction {
    const mark = this.marks.get(tab)
    return mark === undefined ? { at: null, consumed: false } : { at: mark.at, consumed: mark.consumed }
  }

  /**
   * The last input opened a window: the next open needs a new one. Returns what gives the input back, for a spend that led to nothing; it does so only
   * for the click it spent, and only while nothing has spent or replaced that click since.
   */
  consume (tab: T): () => void {
    const mark = this.marks.get(tab)
    if (mark === undefined || mark.consumed) return () => {}
    const spender = {}
    mark.consumed = true
    mark.spender = spender
    return () => {
      if (mark.spender !== spender) return
      mark.consumed = false
      mark.spender = undefined
    }
  }
}
