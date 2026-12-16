// Starts the catalogues of this profile and publishes them as `ctx.catalogue`: the feeds the catalogue rows of the registry
// name are read once, a while after start and again when the rows change, and a need is matched against what was read. This
// is the one place that reads a catalogue's feed ahead of a need, by content identifier only; the install check reads it once
// more, through provider-checks.ts.
// Must be listed after integrationsSubsystem and standardsSubsystem.
import { entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { NAME_ROUTER } from '../../protocols/name-router.js'
import { netFetchJson } from '../browsing/score-provider-client.js'
import { askCaller, watchCaller } from '../consent/ask-caller.js'
import { missingProviderSheetFor } from '../consent/missing-provider-wiring.js'
import { publishCatalogue } from '../registry.js'
import type { Subsystem, SubsystemContext } from '../registry.js'
import { catalogueEntries, catalogueSheetDepsFor, catalogueSheetSourceFor } from './catalogue-sheet-source.js'
import { FEATURED_CATALOGUE_ID, featuredFeed } from './builtins/catalogue.js'
import { servedFeedUrl } from './catalogue-feed-url.js'
import { createCatalogueFeeds } from './catalogue-feeds.js'
import type { CatalogueRow } from './catalogue-feeds.js'
import { createCatalogueService } from './catalogue-service.js'
import type { ScoreLevel } from './catalogue-service.js'
import { installCatalogueTestHook } from './catalogue-test-hook.js'
import { createFindSourceSheet } from './find-source-sheet.js'

/** The first read waits for the first window to settle; later ones are only a retry for a feed that could not be reached. */
const FIRST_READ_MS = 10_000
const READ_AGAIN_MS = 30 * 60_000

/** The registry's catalogue rows as the feeds read them: a built-in's entries are in memory, an installed row names its feed. */
export function catalogueRows (entries: readonly IntegrationEntry[]): readonly CatalogueRow[] {
  const rows: CatalogueRow[] = []
  for (const entry of entriesOf(entries, 'catalogue', 'catalogue')) {
    const on = entry.state === 'on'
    if (entry.id === FEATURED_CATALOGUE_ID) rows.push({ id: entry.id, name: entry.name, on, source: { feed: featuredFeed() } })
    else if (entry.declaration?.type === 'catalogue') rows.push({ id: entry.id, name: entry.name, on, source: { address: entry.declaration.feed } })
  }
  return rows
}

/**
 * The origin of the name `address` when a name resolver the person has on serves it now, the one the shield would show the site at; undefined for any other address. A resolver counts
 * when it is on and asked ahead of the engine in the group the router routes the name through (the name's own top-level domain's, else the one placed for every other name); a row that is off,
 * stopped or revoked, a special-use name, an address and a table that could not be read serve nothing here.
 */
const servedOriginOf = (address: string): string | undefined => NAME_ROUTER.hasResolverFor(address) ? BUILTIN_ADDRESSES.nameOrigin(address) : undefined

/** Whether a name resolver the person has on serves the name `address` now: what the catalogue reads before it rates or offers an entry at a name. */
export const servesName = (address: string): boolean => servedOriginOf(address) !== undefined

/**
 * The origin a content address of a served scheme is shown at, as its own spelling gives it: the origin of its name when it is written as an origin holds it, else the scheme's endpoint, which
 * redirects there. A caller of a lookup must be an origin, since the lookup reads the address in that caller's own space; undefined for an address no served scheme holds.
 */
function contentOriginOf (address: string): string | undefined {
  const served = BUILTIN_ADDRESSES.servedUrl(address)
  if (served === undefined) return undefined
  const url = new URL(served)
  const scheme = BUILTIN_ADDRESSES.schemeEndpoint(url.hostname)
  const name = url.pathname.split('/')[1]
  return (scheme === undefined || name === undefined || name === '' ? undefined : BUILTIN_ADDRESSES.originFor(scheme, name)) ?? url.origin
}

/** The caller a score lookup is made as: the site itself, which is the origin the shield would show it at (the address itself when no served name or scheme holds it). */
export const callerOf = (address: string): string => servedOriginOf(address) ?? contentOriginOf(address) ?? address

export async function levelOfAddress (ctx: Pick<SubsystemContext, 'websiteScore'>, address: string): Promise<ScoreLevel | null | undefined> {
  const score = await ctx.websiteScore?.(callerOf(address), address)
  if (score === undefined || score.provider === null) return undefined
  return score.level
}

export const catalogueSubsystem: Subsystem = {
  name: 'catalogue',
  afterReady: (ctx: SubsystemContext) => {
    const { integrations } = ctx
    if (integrations === undefined) {
      console.error('[integrations] the catalogues are not available: the registry of integrations did not start')
      return
    }
    // A private window reads no feed: nothing found there could be added.
    const feeds = createCatalogueFeeds({
      userData: ctx.privateSession ? null : ctx.app.getPath('userData'),
      rows: () => ctx.privateSession ? [] : catalogueRows(integrations.entries()),
      fetchJson: async (address) => await netFetchJson(servedFeedUrl(address))
    })
    // Another instance of the sheet, over the same facts, for a card's 'Find one'.
    const findSheet = missingProviderSheetFor(ctx, [catalogueSheetSourceFor(ctx)])
    // And the sheet of a 'no source yet' row, which looks a record type up instead of a code.
    const sheetDeps = catalogueSheetDepsFor(ctx)
    const findSourceSheet = createFindSourceSheet({
      entries: async (recordType) => await catalogueEntries(sheetDeps, { recordType }, ctx.privateSession),
      ask: askCaller,
      watch: watchCaller,
      isPrivate: ctx.privateSession,
      report: (message, error) => { console.error(`[integrations] ${message}:`, error) }
    })
    const service = createCatalogueService({
      feeds,
      serves: servesName,
      levelOf: async (address) => await levelOfAddress(ctx, address),
      findOne: async (code) => { await findSheet?.open({ code }) },
      findSource: async (recordType, caller) => { await findSourceSheet.open(recordType, caller) }
    })
    publishCatalogue(ctx, service)
    installCatalogueTestHook(ctx, service)
    const refresh = (): void => { service.refresh().catch((error: unknown) => { console.error('[integrations] the catalogue feeds could not be read:', error) }) }
    setTimeout(refresh, FIRST_READ_MS).unref()
    setInterval(refresh, READ_AGAIN_MS).unref()
    integrations.onChange(refresh)
  }
}
