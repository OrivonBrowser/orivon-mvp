// What the Link schemes page's tests read: the snapshot main sends for the browser's own link-scheme rows and two installed integrations of
// `magnet:`, after each change the page asks for as the registry applies it. It is main's own `pageList`, so the tests read the shape main really sends.
import type { Integration } from '../../../../contracts/index.js'
import { linkSchemesSource } from '../../../../main/integrations/builtins/link-schemes.js'
import { setLinkChoice } from '../../../../main/integrations/link-scheme-rows.js'
import { pageList } from '../../../../main/integrations/page-rows.js'
import { installed, seeded } from '../../../../main/integrations/tests/support.js'
import type { LinkChoiceId } from '../link-schemes-model.js'
import type { Snapshot } from '../types.js'

export const TORRENT: Integration = { type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet'] }
export const SEEDBOX: Integration = { type: 'link-scheme', id: 'seedbox', name: 'Seedbox', schemes: ['magnet'] }
export const SEEDBOX_ROW = 'https://seedbox.example#seedbox'
/** An installed integration that opens `bitcoin:` links: the browser has no row of its own that does, so a test that reads one adds it (`also`). */
export const PAYMENTS: Integration = { type: 'link-scheme', id: 'payments', name: 'Payment sheet', schemes: ['bitcoin'] }
export const PAYMENTS_ROW = 'https://payments.example#payments'
export const PAYMENTS_INSTALL = installed(PAYMENTS, 'bitcoin', 'https://payments.example')

type Entries = ReturnType<typeof seeded>

/** A registry change a test applies, as the page's request would. */
export type Change = (entries: Entries) => Entries

/** `scheme` set to `choice`, naming the integration `id` for Open through Orivon; throws when the registry refuses. */
export const choose = (scheme: string, choice: LinkChoiceId, id?: string): Change => (entries) => {
  const done = setLinkChoice(entries, { scheme, choice, id })
  if (!done.ok) throw new Error(`refused: ${done.reason}`)
  return done.entries
}

/** What main sends for the browser's own rows and the two installed integrations, then each change in turn. `installedRows` leaves the installed ones out when false. */
export function snapshotOf (changes: readonly Change[] = [], installedRows = true, also: readonly ReturnType<typeof installed>[] = []): Snapshot {
  let entries = seeded(...linkSchemesSource({ modules: [] }), ...(installedRows ? [installed(TORRENT, 'magnet'), installed(SEEDBOX, 'magnet', 'https://seedbox.example')] : []), ...also)
  for (const change of changes) entries = change(entries)
  return pageList(entries, []) as unknown as Snapshot
}
