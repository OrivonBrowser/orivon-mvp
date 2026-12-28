// The strip above an Account's panel in the confirmation sheet: "<Account> wants to connect to a USB device", the devices, Connect and
// Cancel. The panel asks for it (`navigator.hid.requestDevice()`), so it is guarded like Confirm: its buttons answer only a guard's
// length after the page reports the strip drawn and the keyboard has been quiet, and its opening and closing start Confirm's guard
// over, because it moves what is under the person's pointer. At most one is open per sheet. Pure over a clock: no `electron`.
import type { OverlayKey } from '../../overlays/overlay-types.js'
import { createConfirmGate } from './confirm-gate.js'
import type { ConfirmGate } from './confirm-gate.js'
import { cleanLine } from './confirm-spec.js'
import type { DeviceChoice } from './panel-seam.js'

const MAX_NAME = 60
const MAX_TITLE = 60
const MAX_SUB = 100
const MAX_ITEMS = 5

/** What the page is sent: every string a device or the Account's name wrote, cleaned the way the facts are. */
export function cleanDeviceChoice (spec: DeviceChoice): DeviceChoice {
  return {
    name: cleanLine(spec.name, MAX_NAME),
    items: spec.items.slice(0, MAX_ITEMS).map((item) => ({ id: cleanLine(item.id, 8), title: cleanLine(item.title, MAX_TITLE), sub: cleanLine(item.sub, MAX_SUB) }))
  }
}

/** `{ type: 'strip-drawn', id }` and nothing else. */
function drawnId (command: unknown): string | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  return record['type'] === 'strip-drawn' && Object.keys(record).length === 2 && typeof record['id'] === 'string' ? record['id'] : undefined
}

type Pick = { readonly id: string, readonly button: 'cancel' } | { readonly id: string, readonly button: 'connect', readonly choice: string }

/** `{ type: 'strip-pick', id, button: 'cancel' }` or `{ type: 'strip-pick', id, button: 'connect', choice }` and nothing else. */
function asPick (command: unknown): Pick | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { type, id, button, choice } = record
  if (type !== 'strip-pick' || typeof id !== 'string') return undefined
  if (button === 'cancel') return Object.keys(record).length === 3 ? { id, button } : undefined
  return button === 'connect' && Object.keys(record).length === 4 && typeof choice === 'string' ? { id, button, choice } : undefined
}

export interface DeviceStripDeps {
  readonly now: () => number
  /** Tells the sheet's page. */
  readonly send: (message: object) => void
  /** Confirm's guard starts over. */
  readonly rearm: () => void
  /** True once the wash behind the sheet has drawn: nothing is answered before, as with Confirm and Reject. */
  readonly ready: () => boolean
}

export interface DeviceStrips {
  /** Opens the strip for the sheet shown under `id` and resolves to the id of the device connected, or null. Null at once when one is open or there is no device. */
  readonly open: (id: string, spec: DeviceChoice) => Promise<string | null>
  /** The window or the panel moved under the pointer: the strip's guard starts over, as Confirm's does. */
  readonly rearm: () => void
  /** A key pressed in the sheet: it restarts the strip's guard. */
  readonly key: (key: OverlayKey) => void
  /** True when `command` was one of the strip's: the page's report that it is drawn, or a press. */
  readonly request: (command: unknown) => boolean
  readonly isOpen: () => boolean
  /** The sheet ends, is answered or shows another confirmation: the strip goes with it, unanswered. */
  readonly end: () => void
}

export function createDeviceStrips (deps: DeviceStripDeps): DeviceStrips {
  let current: { readonly id: string, readonly choices: ReadonlySet<string>, readonly gate: ConfirmGate, readonly settle: (choice: string | null) => void } | null = null

  function close (answer: string | null): void {
    const finished = current
    if (finished === null) return
    current = null
    deps.send({ type: 'strip-end', id: finished.id })
    deps.rearm()
    finished.settle(answer)
  }

  return {
    open: async (id, spec) => {
      const cleaned = cleanDeviceChoice(spec)
      if (current !== null || cleaned.items.length === 0) return null
      return await new Promise<string | null>((resolve) => {
        const gate = createConfirmGate({ now: deps.now, doublePress: false })
        gate.show()
        current = { id, choices: new Set(cleaned.items.map((item) => item.id)), gate, settle: resolve }
        deps.send({ type: 'strip', id, name: cleaned.name, items: cleaned.items })
        deps.rearm()
      })
    },
    rearm: () => { current?.gate.rearm() },
    key: (key) => { current?.gate.key(key) },
    request: (command) => {
      const drawn = drawnId(command)
      if (drawn !== undefined) {
        if (current?.id === drawn) current.gate.drawn()
        return true
      }
      const pick = asPick(command)
      if (pick === undefined) return false
      const held = current
      if (held === null || held.id !== pick.id || !deps.ready()) return true
      if (pick.button === 'cancel') {
        if (held.gate.reject() === 'answer') close(null)
      } else if (held.choices.has(pick.choice) && held.gate.confirm() === 'answer') {
        close(pick.choice)
      }
      return true
    },
    isOpen: () => current !== null,
    end: () => { close(null) }
  }
}
