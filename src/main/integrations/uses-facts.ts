// What an integration uses and who answers each use for it, worked out once for the list of the Integrations page and for
// the page of one integration, so a row and its details cannot say two things. A use is a standard code; it is answered
// through the browser-wide order, or by the one integration the person named for this integration alone, and only when the
// router honours that name now. Pure over the registry's rows and the record of the grants; the browser's facts are handed in.
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { entryUses } from '../../integrations/dependency-graph.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { neededUses } from '../../integrations/needed-uses.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { onePerIntegration, servingRows } from '../../integrations/serving.js'
import type { ServingFilter } from '../../integrations/serving.js'

/** A row that can answer a use: one integration, by its id and the name the person reads. */
export interface UseOption {
  readonly id: string
  readonly name: string
}

/** What the browser knows that the registry's rows do not say, as far as the answer to a use goes. */
export interface UsesBrowser {
  /** Why Orivon turned a row off, if it did. */
  readonly revocationOf?: (entry: IntegrationEntry) => string | undefined
  /** Whether the router passes over the host of this principal now, because it keeps failing. */
  readonly skipped?: (principal: Principal) => boolean
  /** Whether the browser itself answers the group of a code, so that no row does. */
  readonly isCoreAnswered?: (code: string, group: string) => boolean
  /** Whether a row that is on can answer now (`BuiltinHealth.serves`): a node switched off by a setting, or still syncing, is on and answers nothing. Absent, every row that is on does. */
  readonly serves?: (entry: IntegrationEntry) => boolean
  /** Whether the provider that answers for a row is switched off now, by the person or by the run (`CodeProvider.switchedOff`): the router walks past it, so a path names the next row. */
  readonly switchedOff?: (entry: IntegrationEntry) => boolean
}

/** What a list of rows is told of their uses: the record of the grants of each row, and what the browser knows. */
export interface UsesSource {
  readonly grantOf: (entry: IntegrationEntry) => IntegrationGrant | undefined
  readonly browser?: UsesBrowser
}

/** Who a use is answered through: the browser-wide order, or the one integration named for this integration alone. */
export type UseVia =
  | { readonly kind: 'browser' }
  | { readonly kind: 'integration', readonly id: string, readonly name: string }

export interface UseFact {
  /** The code as the integration declares it, profile included. */
  readonly code: string
  readonly optional: boolean
  readonly via: UseVia
  /** Whether anything answers it now: a row that is on and works, or the browser itself. */
  readonly answered: boolean
  /** Nothing answers it, and the row does without: another family of its uses is answered whole (`needed-uses.ts`). */
  readonly spared: boolean
  /** The browser itself answers every group the integration was granted of the code, so no row is asked. */
  readonly byBrowser: boolean
  /** The rows the router would ask for the code, in the person's order, the integration's own left out. */
  readonly options: readonly UseOption[]
  /** The row named for this integration alone, when the router honours the name now; set exactly when `via` is an integration. */
  readonly chosen?: UseOption
  /** The row that answers it now. */
  readonly answering?: UseOption
  /** A row named for this integration alone that the router passes over now (off, failing, turned off by Orivon, or no longer an option), so the browser-wide order answers. */
  readonly notAnswering?: UseOption
}

export const BROWSER_VIA: UseVia = { kind: 'browser' }

/** The rows that serve `code`, in the person's order, one for each integration, `except` left out. */
export function optionsFor (all: readonly IntegrationEntry[], code: string, except: string, filter: ServingFilter = {}): UseOption[] {
  return onePerIntegration(servingRows(all.filter((row) => row.id !== except), code, filter)).map(({ id, name }) => ({ id, name }))
}

/** What the router passes over, as the browser's facts say it now, and a row that is on but cannot answer, which Health counts as no answer either. */
const servingFilterOf = (browser: UsesBrowser | undefined): ServingFilter => ({
  revoked: (row) => browser?.revocationOf?.(row) !== undefined,
  skipped: (row) => (row.principal !== undefined && browser?.skipped?.(row.principal) === true) || browser?.serves?.(row) === false
})

/** Whether the browser itself answers every group the integration was granted of `code`, so the router asks no row. */
function answeredByBrowser (code: string, grant: IntegrationGrant | undefined, browser: UsesBrowser | undefined): boolean {
  const groups = grant?.uses.find((granted) => granted.code === code)?.groups ?? []
  return groups.length > 0 && groups.every((group) => browser?.isCoreAnswered?.(code, group) === true)
}

/**
 * The rows that can answer a use of `code` for the integration `id`: those `optionsFor` names that the router would ask, and none
 * when the browser itself answers every group the integration was granted, because the router asks no row for those.
 */
export function optionsOfUse (all: readonly IntegrationEntry[], id: string, code: string, grant: IntegrationGrant | undefined, browser: UsesBrowser | undefined): UseOption[] {
  return answeredByBrowser(code, grant, browser) ? [] : optionsFor(all, code, id, servingFilterOf(browser))
}

/** The row named for `code` in the integration's own record, found as the router finds it: by the code, else by its module. */
function pinnedFor (grant: IntegrationGrant | undefined, code: string): string | undefined {
  const overrides = grant?.providerOverrides
  if (overrides === undefined) return undefined
  if (Object.hasOwn(overrides, code)) return overrides[code]
  const module = moduleCodeOf(code)
  return module === undefined ? undefined : Object.entries(overrides).find(([overridden]) => moduleCodeOf(overridden) === module)?.[1]
}

/** Each code `entry` uses with who answers it for the integration: its grant and the browser decide, never the words of a row. */
export function usesFactsOf (entry: IntegrationEntry, all: readonly IntegrationEntry[], grant: IntegrationGrant | undefined, browser: UsesBrowser | undefined): UseFact[] {
  const uses = entryUses(entry)
  const facts = uses.map((use): Omit<UseFact, 'spared'> => {
    const byBrowser = answeredByBrowser(use.code, grant, browser)
    const options = optionsOfUse(all, entry.id, use.code, grant, browser)
    const pinned = pinnedFor(grant, use.code)
    const chosen = pinned === undefined ? undefined : options.find((option) => option.id === pinned)
    const passedOver = pinned === undefined || chosen !== undefined || byBrowser ? undefined : all.find((row) => row.id === pinned)
    const answering = chosen ?? options[0]
    return {
      code: use.code,
      optional: use.optional === true,
      via: chosen === undefined ? BROWSER_VIA : { kind: 'integration', id: chosen.id, name: chosen.name },
      answered: byBrowser || answering !== undefined,
      byBrowser,
      options,
      ...(chosen === undefined ? {} : { chosen }),
      ...(answering === undefined ? {} : { answering }),
      ...(passedOver === undefined ? {} : { notAnswering: { id: passedOver.id, name: passedOver.name } })
    }
  })
  const { spared } = neededUses(uses, (code) => facts.some((fact) => fact.code === code && fact.answered))
  return facts.map((fact) => ({ ...fact, spared: spared.has(fact.code) }))
}
