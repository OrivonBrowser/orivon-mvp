// What the confirmation sheet asks of whoever can draw an Account's panel, and what it hands over. The sheet is asked, it never asks an
// integration: the integration host registers its source here at start, and the sheet only calls `resolve` and `open` on it. Types only,
// plus the one slot the source is kept in.
import type { BaseWindow } from 'electron'
import type { DeviceStripSpec } from '../../sessions/integration-hid.js'

/** A rectangle of pixels in the window's content. */
export interface PanelBox {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/** What a panel is told of the operation: the code, the facts the decoder read from the payload, and the operation's id. Never who asks, the site or its score. */
export interface PanelContext {
  readonly code: string
  readonly facts: {
    readonly headline: string
    readonly rows: ReadonlyArray<{ readonly label: string, readonly value: string, readonly payload?: boolean }>
    readonly chips: ReadonlyArray<{ readonly kind: 'danger' | 'caution', readonly text: string }>
  }
  readonly operationId: string
}

/** The question of the strip: whose panel asks, and the devices it may connect. */
export interface DeviceChoice extends DeviceStripSpec {
  /** What the person reads: the Account's name, already cleaned. */
  readonly name: string
}

/** What a panel may do to the sheet: a key typed in it, the person leaving it by the keyboard, a rejection (the one answer that can only refuse), and a height it would like. */
export interface PanelHooks {
  /**
   * The panel's integration asks to connect to a USB device: the sheet shows a strip above the panel with the devices and
   * resolves to the id of the one the person connected, or null. At most one strip is open per sheet; a second asked while it is open is cancelled.
   */
  readonly chooseDevice: (spec: DeviceChoice) => Promise<string | null>
  /** The browser has answered the panel's camera request (true), or the camera ended with the panel (false): the band over the panel says so, in the shell's own words. */
  readonly camera: (on: boolean) => void
  readonly key: () => void
  /** The keyboard goes back to the sheet's own frame. */
  readonly leave: () => void
  readonly reject: (reason: string) => void
  /** The height the panel wants, in its own pixels: asked for by its page, or `measured` by the browser's preload from what the page draws. */
  readonly height: (px: number, measured?: boolean) => void
}

/** A panel that is open. */
export interface OpenedPanel {
  /** Reads the placement again and moves the panel there; false, with the panel hidden, when the placement is not valid. */
  readonly reposition: () => boolean
  /** Lifts the panel's view right above whatever the host has just put back. */
  readonly restack: () => void
  /** Ends the panel; it tells its page first. */
  readonly close: () => void
}

export interface PanelOpening {
  /** The window the sheet is in, which the panel's view is added to. */
  readonly parent: BaseWindow
  /** Where the panel goes now; null hides it. Read at every reposition. */
  readonly placement: () => PanelBox | null
  /** What the panel is told of the operation; null when it was opened with no request (an Account's setup). */
  readonly context: PanelContext | null
  readonly hooks: PanelHooks
  /** Called once when the panel ends for a reason of its own (its renderer died), not for `close`. */
  readonly onGone: () => void
}

/** The panel of the Account that will sign, found for a body the wallet asked for. */
export interface ResolvedPanel {
  /** What the person reads, already cleaned. */
  readonly name: string
  /** Starts the Account's host if it is not running, then opens the panel. Rejects when it cannot. */
  readonly open: (opening: PanelOpening) => Promise<OpenedPanel>
}

export interface ConfirmPanelSource {
  /** The panel for `body`, or null: not an Account of the registry, off, its page not held, or its origin holds what an Account's origin may not. The sheet then draws the body without a panel. */
  readonly resolve: (body: { readonly origin: string, readonly path: string }) => ResolvedPanel | null
}

let source: ConfirmPanelSource | null = null

/** The integration host's source, set once it exists; until then every sheet draws the shell's body. */
export function setConfirmPanelSource (next: ConfirmPanelSource | null): void {
  source = next
}

export const confirmPanelSource = (): ConfirmPanelSource | null => source
