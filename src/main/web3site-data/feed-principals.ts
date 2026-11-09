// Whose Swarm feed keys a Delete of a site drops. A feed key is the only way to update a feed, so an integration the person leaves installed keeps its own;
// what the person ticked is the site's own keys and the keys of the integrations they ticked. No Electron: every dependency comes in.

import { feedKeysStep } from './delete-site-data.js'
import type { DeleteChoice, DeleteStep } from './delete-site-data.js'

/** An integration installed from the site, as far as feed keys are concerned: its id, and the principal it runs as (a widget runs as its site and has none). */
export interface InstalledRow {
  readonly id: string
  readonly principal?: string | undefined
}

const principalsOf = (rows: readonly InstalledRow[]): string[] => rows.flatMap(({ principal }) => principal === undefined ? [] : [principal])

/** Who may hold a feed key of the site: its own principals (the site, and the ones that kept files) and the integrations installed from it, each principal once. */
export function feedOwners (origin: string, keeping: readonly string[], installed: readonly string[]): { readonly own: readonly string[], readonly integrations: readonly string[] } {
  const integrations = [...new Set(installed)]
  return { own: [...new Set([origin, ...keeping])].filter((principal) => !integrations.includes(principal)), integrations }
}

export interface FeedKeyPrincipals {
  readonly origin: string
  /** The principals of the site whose code kept files in the node. */
  readonly keeping: readonly string[]
  /** The principals of the integrations the person ticked. */
  readonly ticked: readonly string[]
  /** The principals of the integrations installed from the site now: one that stays, or whose removal was refused, keeps its keys. */
  readonly installed: readonly string[]
}

/** The principals whose feed keys go: the site's own and the integrations ticked, never one that is still installed. */
export function feedKeyPrincipals ({ origin, keeping, ticked, installed }: FeedKeyPrincipals): string[] {
  const stays = new Set(installed)
  return [...new Set([origin, ...keeping, ...ticked])].filter((principal) => !stays.has(principal))
}

export interface FeedKeysWiring {
  /** The integrations installed from the site now, read when the step is built and again when it runs. */
  readonly installed: () => readonly InstalledRow[]
  readonly keeping: (origin: string) => readonly string[]
  readonly drop: (principal: string) => Promise<unknown>
  readonly choice: Pick<DeleteChoice, 'integrations' | 'feedKeys'>
}

/**
 * The step that drops the keys of the Swarm feeds, for a Delete that ticked them. The integrations ticked are read when the step is built, before any is removed;
 * which ones are still installed is read when it runs, so an integration whose removal was refused keeps its keys. It runs after the removals.
 */
export function feedKeysFor (wiring: FeedKeysWiring, origin: string): DeleteStep {
  const ticked = principalsOf(wiring.installed().filter((row) => wiring.choice.integrations.includes(row.id)))
  return feedKeysStep({
    principalsOf: (each) => feedKeyPrincipals({ origin: each, keeping: wiring.keeping(each), ticked, installed: principalsOf(wiring.installed()) }),
    drop: wiring.drop,
    chosen: wiring.choice.feedKeys === true
  })
}
