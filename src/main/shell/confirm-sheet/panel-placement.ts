// An Account's panel inside the confirmation sheet, from the moment the sheet is shown until it ends. The sheet's page lays a body box out
// between fixed bands and reports it; this validates that report against what main computed (panel-layout.ts), opens the panel through the
// source the integration host registered (panel-seam.ts), and keeps it where the box is as the window moves. It decides nothing the person
// answers: the panel can reject and nothing else, and a key typed in it restarts the sheet's guard.
import type { BaseWindow } from 'electron'
import { bandsOf, panelRectFor } from './panel-layout.js'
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
  /** How tall the window lets the sheet be, worked out from the window alone; null when it has no room for the least height. */
  readonly sheetHeight: () => number | null
  /** The window changed the sheet's height under the confirmation shown under `id`: the page lays its bands out to the new height. */
  readonly resized: (id: string, height: number) => void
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
  /** Worked out from the spec once; its height follows the window. */
  bands: PanelBands
  reported: PanelBox | null
  panel: OpenedPanel | null
  attempted: boolean
  /** The last rectangle handed out, so a change restarts the guard once. */
  last: string
}

const MAX_REPORTED = 20_000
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
          chooseDevice: async (spec) => current === target ? await deps.chooseDevice(target.id, spec) : null,
          camera: (on) => { if (current === target) deps.camera(target.id, on) },
          key: () => { if (current === target) deps.rearm() },
          leave: () => { if (current === target) deps.leave() },
          reject: (reason) => {
            if (current !== target) return
            console.info(`[orivon][confirm-sheet] the Account's panel rejected operation ${target.spec.operationId ?? target.id}: ${cleanFailure(reason)}`)
            deps.reject(target.id)
          },
          height: () => { if (current === target) deps.rearm() }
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
      current = { id, spec, resolved, bands, reported: null, panel: null, attempted: false, last: '' }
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
      const height = deps.sheetHeight()
      // A window that shrank under an open panel leaves no room for the sheet at its least height, which is what keeps the buttons in view: the shell's own body takes its place.
      if (height === null) { current.panel?.close(); lose(current, true); return }
      if (height !== current.bands.height) {
        current.bands = { ...current.bands, height }
        deps.resized(current.id, height)
      }
      current.panel?.reposition()
    },
    restacked: () => { current?.panel?.restack() },
    end
  }
}
