// The level the person chose, as the hidden page keeps it. Its own storage is the word; before it holds one, an earlier version's choice is
// lent once (`host-offer-wire.ts`), and in a private window, whose storage starts empty, the browser lends what the profile's preference
// file holds. Whatever it settles on is told back to the browser, which keeps that file. The fetch, the storage and the pause are given.
import { OFFER_DONE, OFFER_INDEX, OFFER_NOT_READY_STATUS, OFFER_REPORT, OFFER_VALUES, notReadyOf } from '../../../integrations/host-offer-wire.js'
import { OFFER_WAITING, askUntilAnswered } from '../../../integrations/offer-wait.js'
import { DEFAULT_NYM_PRIVACY, PRIVACY_KEY, isNymPrivacy } from '../settings.js'
import type { NymPrivacy } from '../settings.js'

/** The setting an earlier version kept the level under, which the browser lends once under this name. */
export const EARLIER_SETTING = 'network.nym.privacy'

export interface PrivacyDeps {
  readonly storage: Pick<Storage, 'getItem' | 'setItem'>
  readonly fetch: (input: string, init?: { readonly method?: string, readonly body?: string }) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>
  readonly sleep: (ms: number) => Promise<void>
}

export interface Privacy {
  /** Resolves once the level is known; no tunnel starts before. */
  readonly ready: () => Promise<void>
  readonly value: () => NymPrivacy
  /** Keeps a level the person chose; true when it changed. */
  readonly choose: (next: NymPrivacy) => boolean
}

const jsonOf = async (response: Pick<Response, 'json'>): Promise<unknown> => await response.json().catch(() => undefined)

/** The earlier choice the browser lends, or undefined when it lends none. Waits while the browser has an offer it cannot fill yet. */
async function earlierChoice (deps: PrivacyDeps): Promise<{ readonly value: NymPrivacy | undefined } | undefined> {
  let found: { readonly value: NymPrivacy | undefined } | undefined
  await askUntilAnswered<typeof OFFER_WAITING | 'done'>({
    sleep: deps.sleep,
    waiting: () => {},
    ask: async () => {
      const response = await deps.fetch(OFFER_INDEX).catch(() => undefined)
      if (response === undefined || response.status === 404) return 'done'
      const body = await jsonOf(response)
      if (response.status === OFFER_NOT_READY_STATUS) return notReadyOf(body) ? OFFER_WAITING : 'done'
      const held = (body as { values?: Record<string, unknown> } | undefined)?.values?.[EARLIER_SETTING]
      if (!response.ok || typeof held !== 'string') return 'done'
      // The value is the JSON text of what the settings file holds.
      let parsed: unknown
      try { parsed = JSON.parse(held) } catch { parsed = undefined }
      found = { value: isNymPrivacy(parsed) ? parsed : undefined }
      return 'done'
    }
  })
  return found
}

async function lentLevel (deps: PrivacyDeps): Promise<NymPrivacy | undefined> {
  const response = await deps.fetch(OFFER_VALUES).catch(() => undefined)
  if (response?.ok !== true) return undefined
  const value = ((await jsonOf(response)) as { values?: Record<string, unknown> } | undefined)?.values?.[PRIVACY_KEY]
  return isNymPrivacy(value) ? value : undefined
}

export function createPrivacy (deps: PrivacyDeps): Privacy {
  const stored = (): NymPrivacy | undefined => {
    const value = deps.storage.getItem(PRIVACY_KEY)
    return isNymPrivacy(value) ? value : undefined
  }
  let level: NymPrivacy = DEFAULT_NYM_PRIVACY
  let chosen = false
  const tell = (): void => { deps.fetch(OFFER_REPORT, { method: 'POST', body: JSON.stringify({ report: { [PRIVACY_KEY]: level } }) }).catch(() => {}) }
  const load = async (): Promise<void> => {
    let found = stored()
    const earlier = await earlierChoice(deps)
    if (earlier !== undefined) {
      // A level the page already holds is the later word; the earlier one is taken only where there is none.
      if (found === undefined && earlier.value !== undefined) { found = earlier.value; deps.storage.setItem(PRIVACY_KEY, found) }
      await deps.fetch(OFFER_DONE, { method: 'POST', body: JSON.stringify({ ok: true, files: [] }) }).catch(() => {})
    }
    found ??= await lentLevel(deps)
    if (chosen) return
    level = found ?? DEFAULT_NYM_PRIVACY
    if (found !== undefined) tell()
  }
  const loading = load().catch(() => {})
  return {
    ready: async () => { await loading },
    value: () => level,
    choose: (next) => {
      chosen = true
      const changed = next !== level
      level = next
      deps.storage.setItem(PRIVACY_KEY, next)
      tell()
      return changed
    }
  }
}
