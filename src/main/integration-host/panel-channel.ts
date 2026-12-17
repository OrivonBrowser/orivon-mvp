// What an Account's panel may ask of the browser, answered on the panel's own web contents: the operation it is shown for (null when it
// was opened with no request), a rejection, a height it would like (or that its preload measured of its page), and the Account's own secrets (`orivonPanel.secrets`, through the door of
// the Account's principal, which the browser fixed and no message names). It can answer nothing else: Confirm is the sheet's alone. Only
// the panel's main frame at the address it was opened at is answered, and what it sends is checked here and never trusted. No Electron
// import: the web contents are given as the slice used here.
import { INTEGRATION_PANEL_CHANNEL } from '../channels.js'
import { toFailureResponse } from '../../broker/transport/response-envelope.js'
import type { PanelContext, PanelHooks } from '../shell/confirm-sheet/panel-seam.js'
import type { SecretsDoor } from './secrets-bridge.js'

/** The part of a panel's web contents this file uses. */
export interface PanelContents {
  readonly ipc: { readonly handle: (channel: string, listener: (event: { readonly senderFrame: unknown }, message: unknown) => unknown) => void }
  /** The panel's main frame now and the address it is at, or null once the document is gone. */
  readonly mainFrame: () => { readonly url: string } | null
}

/** The longest reason the browser keeps of a rejection. */
export const MAX_REASON = 200
const MAX_HEIGHT = 20_000

const recordOf = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null ? value as Record<string, unknown> : undefined

/** Registers the answers on `contents`, for the panel opened at `url`. A panel with no `secrets` door is answered no secrets. */
export function answerPanel (contents: PanelContents, url: string, context: PanelContext | null, hooks: Pick<PanelHooks, 'reject' | 'height'>, secrets?: SecretsDoor): void {
  contents.ipc.handle(INTEGRATION_PANEL_CHANNEL, (event, message) => {
    const frame = contents.mainFrame()
    if (frame === null || event.senderFrame !== frame || frame.url !== url) return undefined
    const request = recordOf(message)
    switch (request?.['type']) {
      case 'context':
        return structuredClone(context)
      case 'reject': {
        const { reason } = request
        hooks.reject(typeof reason === 'string' ? reason.slice(0, MAX_REASON) : '')
        return { ok: true }
      }
      case 'height': {
        const { px } = request
        if (typeof px !== 'number' || !Number.isInteger(px) || px < 0 || px > MAX_HEIGHT) return { ok: false }
        // Only the browser's own preload can say `measured`: a page has `setHeight`, which never does.
        if (request['measured'] === true) hooks.height(px, true)
        else hooks.height(px)
        return { ok: true }
      }
      case 'secrets': {
        // The reply is the envelope a host's `secrets` answers in: the result, or the code of the failure and nothing more.
        if (secrets === undefined) return undefined
        const { method, payload } = request
        return secrets(typeof method === 'string' ? method : '', payload).then((result) => ({ id: 'secrets', ok: true as const, result }), (error: unknown) => toFailureResponse('secrets', error))
      }
      default:
        return undefined
    }
  })
}
