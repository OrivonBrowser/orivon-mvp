// The package's own page asking the pinning integration to set the service up, through the standard code `PINNING_0_1` that the node's declaration uses: the page is drawn in the session of that declaration
// (`PackageInfo.guiHost`) and is given its `orivonIntegration.use`, so each call is the node's, asked of the person at install as any integration's is. The browser stores nothing the page types: the
// token is in an argument of `connect` and nowhere else, never in the page's storage, a channel of its origin or a field after the call; the integration seals it with its own secret. No DOM: a test gives it a fake `use`.
import type { PinningView } from '../pinning/pinning-connection.js'
import type { SetupField, SetupOutcome } from '../pinning/pinning-setup.js'
import { PINNING_NOT_ALLOWED, PINNING_NOT_USED, PINNING_SILENT } from './words.js'

/** The code the pinning integration answers: its name is the packet's, and the node's declaration `uses` it. */
export const PINNING_USE_CODE = 'PINNING_0_1'

/** What the page calls of the code: the functions of its `setup` group, the only group a page holds. */
export interface PinningHandle {
  readonly view: () => Promise<PinningView>
  readonly connect: (input: { readonly url: string, readonly gateway: string, readonly token: string }) => Promise<PinningAnswer>
  readonly forget: () => Promise<PinningAnswer>
}

export type PinningAnswer = { readonly ok: true, readonly outcome: SetupOutcome, readonly view: PinningView } | { readonly ok: false, readonly outcome: SetupOutcome, readonly field: SetupField, readonly reason: string }

/** What the client needs of `window.orivonIntegration`. */
export interface UseHost {
  readonly use: (code: string) => Promise<PinningHandle | null>
}

/** A connect or a forget as the page shows it: the view now, or the words and the field they are about. */
export type PinningResult = { readonly ok: true, readonly view: PinningView } | { readonly ok: false, readonly field: SetupField, readonly reason: string }

export interface PinningClient {
  /** How the connection reads, or the words of why it cannot be read. */
  readonly view: () => Promise<{ readonly view: PinningView } | { readonly problem: string }>
  readonly connect: (url: string, gateway: string, token: string) => Promise<PinningResult>
  readonly forget: () => Promise<PinningResult>
}

export function createPinningClient (host: UseHost): PinningClient {
  /** The handle, or the words of why there is none: a `use` the browser refused as `denied` is a code the package's declaration does not hold (its version does not use pinning), and a handle of `null` is a grant the person has not given. */
  let held: Promise<PinningHandle | string> | undefined
  const handle = async (): Promise<PinningHandle | string> => {
    held ??= host.use(PINNING_USE_CODE).then((found) => found ?? PINNING_NOT_ALLOWED, (error: unknown) => (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'denied') ? PINNING_NOT_USED : PINNING_NOT_ALLOWED)
    return await held
  }
  const answered = (answer: PinningAnswer): PinningResult => answer.ok ? { ok: true, view: answer.view } : { ok: false, field: answer.field, reason: answer.reason }
  return {
    view: async () => {
      const found = await handle()
      if (typeof found === 'string') return { problem: found }
      try {
        return { view: await found.view() }
      } catch {
        return { problem: PINNING_SILENT }
      }
    },
    connect: async (url, gateway, token) => {
      const found = await handle()
      if (typeof found === 'string') return { ok: false, field: 'service', reason: found }
      try {
        return answered(await found.connect({ url, gateway, token }))
      } catch {
        return { ok: false, field: 'service', reason: PINNING_SILENT }
      }
    },
    forget: async () => {
      const found = await handle()
      if (typeof found === 'string') return { ok: false, field: 'service', reason: found }
      try {
        return answered(await found.forget())
      } catch {
        return { ok: false, field: 'service', reason: PINNING_SILENT }
      }
    }
  }
}
