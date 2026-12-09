// The page's half of the one-time carry of the connection an earlier version kept in the browser's credential vault. The browser opens that record, seals it for this page's principal
// (`secrets.decrypt` opens it, nothing else does) and lends it under `PINNING_CARRIED_SECRET`, through the door of `host-offer-wire.ts`; the page opens it, keeps it as its own connection
// and says it holds it, and only then does the browser forget the vault's entry. A record this build cannot use is said not to be imported, so the entry stays where it was. A connection
// the person set up here in the meantime stands: what was offered is then said to be held, since it would only have been replaced.
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY_STATUS, notReadyOf } from '../../../integrations/host-offer-wire.js'
import type { Imported } from '../../../integrations/host-offer-wire.js'
import { PINNING_CARRIED_SECRET } from './declaration.js'
import type { PinningConnection, SecretsApi } from './pinning-connection.js'

/** `none`: nothing was offered. `taken`: the connection is held. `unusable`: the record could not be used and the browser keeps it. `waiting`: the browser cannot lend yet; ask again. */
export type CarriedOutcome = 'none' | 'taken' | 'unusable' | 'waiting'

export interface CarriedDeps {
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>
  readonly secrets: Pick<SecretsApi, 'decrypt'> | undefined
  readonly connection: Pick<PinningConnection, 'get' | 'adopt'>
}

const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (character) => character.charCodeAt(0))

async function say (deps: CarriedDeps, said: Imported): Promise<void> {
  await deps.fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify(said) }).catch(() => undefined)
}

/** One look at the door, and what the page did with what it found there. */
export async function takeCarried (deps: CarriedDeps): Promise<CarriedOutcome> {
  const response = await deps.fetch(OFFER_INDEX).catch(() => undefined)
  if (response === undefined || response.status === 404) return 'none'
  if (response.status === OFFER_NOT_READY_STATUS && notReadyOf(await response.json().catch((): undefined => undefined))) return 'waiting'
  if (!response.ok) return 'none'
  const { values } = (await response.json().catch((): undefined => undefined) ?? {}) as { values?: unknown }
  const sealed = typeof values === 'object' && values !== null ? (values as Record<string, unknown>)[PINNING_CARRIED_SECRET] : undefined
  if (typeof sealed !== 'string') return 'none'
  if (await deps.connection.get() !== undefined) {
    await say(deps, { ok: true, files: [] })
    return 'taken'
  }
  let held = false
  try {
    held = deps.secrets !== undefined && await deps.connection.adopt(new TextDecoder().decode(await deps.secrets.decrypt(fromBase64(sealed))))
  } catch {
    held = false
  }
  await say(deps, held ? { ok: true, files: [] } : { ok: false })
  return held ? 'taken' : 'unusable'
}
