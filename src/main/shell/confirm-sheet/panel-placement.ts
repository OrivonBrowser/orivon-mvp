// An Account's panel inside the confirmation sheet, from the moment the sheet is shown until it ends. The sheet's page lays a body box out
// between bands and reports it; this validates that report against what main computed (panel-layout.ts), opens the panel through the
// source the integration host registered (panel-seam.ts), and keeps it where the box is as the window moves. The height the panel wants (what it asks for, or what
// its page draws) is one input of the bands, narrowed there to what the room leaves. It decides nothing the person answers: the panel can reject and nothing else, and a
// key typed in it, a height it asks for or a change of the sheet's bands restarts the sheet's guard.
import type { BaseWindow } from 'electron'
import { STRIP_PX, bandsOf, panelRectFor } from './panel-layout.js'
import type { PanelBands } from './panel-layout.js'
import { cleanFailure, cleanPanelName } from './confirm-spec.js'
import type { ConfirmBody, ConfirmSpec, PanelFrame } from './confirm-spec.js'
import { panelOf, withoutPanel } from './panel-body.js'
import { confirmPanelSource } from './panel-seam.js'
import type { ConfirmPanelSource, DeviceChoice, OpenedPanel, PanelBox, ResolvedPanel } from './panel-seam.js'

export interface PanelPlacementDeps {
  readonly parent: BaseWindow
  /** The sheet's own view: where it sits in the window and its page's zoom factor. */
  readonly viewBounds: () => { readonly bounds: PanelBox, readonly zoom: number } | null
  /** How tall the window lets the sheet be, worked out from the window alone, never from the panel; null when it has no room for the least height. */
  readonly sheetHeight: () => number | null
  /** The window or the panel changed the bands of the sheet under the confirmation shown under `id`: the page lays its rows out to the new top and height. */
  readonly resized: (id: string, bands: PanelBands) => void
  /** The guard starts over: a key typed in the panel, a height asked for, a rectangle that changed. */
  readonly rearm: () => void
  /** The person left the panel by the keyboard: the sheet's own page takes the keyboard. */
  readonly leave: () => void
  /** The panel asked to reject the confirmation shown under `id`. */
  readonly reject: (id: string) => void
  /** The panel did not open, its renderer died, or the window shrank under it (`noRoom`): the sheet draws the shell's own body from here on. */
  readonly gone: (noRoom: boolean) => void
  /** The panel's integration asks to connect to a USB device in the confirmation shown under `id`: the strip above the panel, answered with the device connected or null. */
  readonly chooseDevice: (id: string, spec: DeviceChoice) => Promise<string | null>
  /** The panel's camera went on or off in the confirmation shown under `id`: the band over the panel says so. */
  readonly camera: (id: string, on: boolean) => void
  /** Where the panel's source is read from; the registered one by default. */
  readonly source?: () => ConfirmPanelSource | null
}

export interface PanelPlacement {
  /** What the sheet draws for `spec` under `id`: the body (without the panel it names when none can be placed), and the frame of a panel when one will be placed over it. Ends the panel of an earlier show. */
  readonly begin: (id: string, spec: ConfirmSpec) => { readonly body: ConfirmBody, readonly panel?: PanelFrame, readonly noRoom?: true }
  /** The page's report of where its body box is. True when `command` was one; it is ignored unless it names the confirmation shown. */
  readonly frame: (command: unknown, shownId: string | null) => boolean
  /** The sheet moved or was resized: the panel follows. */
  readonly moved: () => void
  /** The host put the sheet back on top: the panel goes right over it. */
  readonly restacked: () => void
  /** The sheet ends, whatever the reason: the panel goes with it. */
  readonly end: () => void
}

interface Current {
  readonly id: string
  readonly spec: ConfirmSpec
  readonly resolved: ResolvedPanel
  /** Worked out from the spec, the window's room and the height the panel wants; it follows the window and the panel. */
  bands: PanelBands
  /** The height the panel wants, in the panel's own pixels, or null until it has said: what its page asked for, or measured of what it draws. */
  wanted: number | null
  reported: PanelBox | null
  panel: OpenedPanel | null
  attempted: boolean
  /** How many questions about a device are up above the panel. */
  asking: number
  /** The last rectangle handed out, so a change restarts the guard once. */
  last: string
}

const MAX_REPORTED = 20_000
const finiteZoom = (zoom: number | undefined): zoom is number => typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_REPORTED

/** `{ type: 'frame', id, rect }` with four finite, non-negative numbers and nothing else. */
function frameOf (command: unknown): { id: string, rect: PanelBox } | undefined {
  if (typeof command !== 'object' || command === null) return undefined
  const record = command as Record<string, unknown>
  const { id, rect } = record
  if (record['type'] !== 'frame' || Object.keys(record).length !== 3 || typeof id !== 'string' || typeof rect !== 'object' || rect === null) return undefined
  if (Object.keys(rect).length !== 4) return undefined
  const { x, y, width, height } = rect as Record<string, unknown>
  return finite(x) && finite(y) && finite(width) && finite(height) ? { id, rect: { x, y, width, height } } : undefined
}

export function createPanelPlacement (deps: PanelPlacementDeps): PanelPlacement {
  const sourceOf = deps.source ?? confirmPanelSource
  let current: Current | null = null

  function end (): void {
    const finished = current
    current = null
    finished?.panel?.close()
    if (finished !== null) finished.panel = null
  }

  /** Where the panel may be now: the page's report narrowed to the room between main's bands. A change of it, a hide included, restarts the guard. */
  function place (target: Current): PanelBox | null {
    const sheet = deps.viewBounds()
    const rect = sheet === null || target.reported === null ? null : panelRectFor(sheet.bounds, target.reported, target.bands, sheet.zoom)
    const key = rect === null ? '' : `${rect.x},${rect.y},${rect.width},${rect.height}`
    if (key !== target.last) {
      target.last = key
      deps.rearm()
    }
    return rect
  }

  /**
   * The bands again, from the window's room and the height the panel wants (in the sheet's pixels, which the sheet's zoom factor turns the panel's into); when they changed the
   * page is told and the panel follows, and the guard starts over, since the sheet moved. `no-room` when the window leaves none, which `moved` answers.
   */
  function refit (target: Current): 'no-room' | 'same' | 'changed' {
    const room = deps.sheetHeight()
    if (room === null) return 'no-room'
    const zoom = deps.viewBounds()?.zoom
    // A question above the panel takes its own room of the box, so the sheet grows by it and the panel stays as tall as it asked.
    const wanted = target.wanted === null ? null : target.wanted / (finiteZoom(zoom) ? zoom : 1) + (target.asking > 0 ? STRIP_PX : 0)
    const bands = bandsOf(target.spec, room, wanted)
    if (bands.top === target.bands.top && bands.height === target.bands.height) return 'same'
    target.bands = bands
    deps.resized(target.id, bands)
    return 'changed'
  }

  /** The panel is not there and will not be: the page is told to draw the shell's body, and the guard starts over. */
  function lose (target: Current, noRoom = false): void {
    target.panel = null
    current = null
    deps.gone(noRoom)
  }

  async function open (target: Current): Promise<void> {
    target.attempted = true
    try {
      const opened = await target.resolved.open({
        parent: deps.parent,
        placement: () => place(target),
        context: target.spec.setup === true ? null : { code: target.spec.code, facts: target.spec.facts, operationId: target.spec.operationId ?? target.id },
        hooks: {
          chooseDevice: async (spec) => {
            if (current !== target) return null
            target.asking += 1
            refit(target)
            try {
              return await deps.chooseDevice(target.id, spec)
            } finally {
              target.asking -= 1
              if (current === target) refit(target)
            }
          },
          camera: (on) => { if (current === target) deps.camera(target.id, on) },
          key: () => { if (current === target) deps.rearm() },
          leave: () => { if (current === target) deps.leave() },
          reject: (reason) => {
            if (current !== target) return
            console.info(`[orivon][confirm-sheet] the Account's panel rejected operation ${target.spec.operationId ?? target.id}: ${cleanFailure(reason)}`)
            deps.reject(target.id)
          },
          // The panel follows the page's next report of its box, once the sheet has the new height (a rectangle laid on the old one would be refused).
          // A height the page asked for always restarts the guard; one the browser measured does only when it moved the sheet.
          height: (px, measured = false) => {
            if (current !== target) return
            target.wanted = px
            if (refit(target) === 'changed' || !measured) deps.rearm()
          }
        },
        onGone: () => { if (current === target) lose(target) }
      })
      if (current !== target) {
        opened.close()
        return
      }
      target.panel = opened
      opened.reposition()
    } catch (error) {
      console.error('[orivon][confirm-sheet] the Account\'s panel did not open:', error)
      if (current === target) lose(target)
    }
  }

  return {
    begin: (id, spec) => {
      end()
      const named = panelOf(spec.body)
      if (named === undefined) return { body: spec.body }
      const resolved = sourceOf()?.resolve({ origin: named.origin, path: named.path }) ?? null
      if (resolved === null) return { body: withoutPanel(spec.body) }
      const height = deps.sheetHeight()
      if (height === null) return { body: withoutPanel(spec.body), noRoom: true }
      const bands = bandsOf(spec, height)
      current = { id, spec, resolved, bands, wanted: null, reported: null, panel: null, attempted: false, asking: 0, last: '' }
      return { body: spec.body, panel: { name: cleanPanelName(resolved.name), ...bands } }
    },
    frame: (command, shownId) => {
      const reported = frameOf(command)
      if (reported === undefined) return false
      const target = current
      if (target === null || reported.id !== target.id || reported.id !== shownId) return true
      target.reported = reported.rect
      if (target.panel !== null) {
        if (!target.panel.reposition()) console.warn('[orivon][confirm-sheet] the Account\'s panel has no room and is hidden')
      } else if (!target.attempted) {
        void open(target) // orivon:floating-ok -- open catches everything it can throw
      }
      return true
    },
    moved: () => {
      if (current === null) return
      // A window that shrank under an open panel leaves no room for the sheet at its least height, which is what keeps the buttons in view: the shell's own body takes its place.
      if (refit(current) === 'no-room') { current.panel?.close(); lose(current, true); return }
      current.panel?.reposition()
    },
    restacked: () => { current?.panel?.restack() },
    end
  }
}
