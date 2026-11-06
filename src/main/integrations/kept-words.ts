// What a person is told when a record this version of Orivon cannot read holds a site's integrations, and the way out of it. A record of
// grants.json can be set aside from the Health view of the Integrations page, which copies the file first; a row of installed.json cannot be,
// so no words here promise that for one.
import type { KeptSite } from './grant-store.js'
import type { KeptHold } from './integrations-service.js'

/** The summary of the report note for records this version cannot read that are kept for a site: fixed words that name no site. */
export const KEPT_RECORDS_NOTE = 'Records this version of Orivon cannot read are kept for a site and hold its integrations'

/** How a kept record holds the files of a site: it names a bundle this version reads as text, or it names one in a form it cannot read and the files pinned now are taken to be it. */
export type KeptBundleKind = 'named' | 'pinned'

/** The way out of a record of grants.json, as a clause that follows a sentence about what it holds. */
export const SET_ASIDE_WAY = 'set the record aside under Health in the Integrations page, which keeps a copy of it first'

/** The tail of the words about a record that holds the site's files. */
const BUNDLE_WAY = `If a newer version of Orivon wrote the record, that version may read it. Otherwise ${SET_ASIDE_WAY}, and the files can change.`

/** Why a record that holds the site's files keeps them as they are. */
export function keptBundleWords (origin: string, kind: KeptBundleKind): string {
  const holds = kind === 'named'
    ? `An integration of ${origin} that this version of Orivon cannot read runs another version of the site's files, so this version leaves the files as they are.`
    : `A record kept for ${origin} that this version of Orivon cannot read names the files it runs from in a form this version cannot read, so this version takes them to be the files the site is pinned to now and leaves them as they are.`
  return `${holds} ${BUNDLE_WAY}`
}

/** What a person is told before removing an integration of a site whose files a kept record holds: the files stay, and the integration is not added back while the site serves other files. */
export const KEPT_REMOVE_WARNING = 'A record this version of Orivon cannot read runs from the files of this site. Removing this integration leaves those files as they are, and adding it back is refused while the site serves other files.'

/**
 * Why a site's own integration does not run for it: a record this version cannot read holds it. `named` says the record names this integration, which
 * an install of it is refused for; a record that names the site alone leaves an install open unless it holds the site's files or a row of installed.json holds it too.
 */
export function onTheFlyHeldWords (hold: KeptHold, named: boolean): string {
  const base = 'A record this version of Orivon cannot read holds this integration, so it does not run for this site.'
  if (hold.records === 0 || hold.rows) return `${base} The record stays until a version of Orivon that can read it changes it.`
  const install = !named && !hold.bundle ? ' Adding it to the browser runs it for every site instead.' : ''
  return `${base} To run it for this site, ${SET_ASIDE_WAY}.${install}`
}

/** What the Health view tells a person about a site that records this version cannot read are kept for: what they hold, and the way out. */
export function keptSiteWords (site: KeptSite, rows: boolean): string {
  const many = site.records !== 1
  const them = many ? 'them' : 'it'
  const count = `${String(site.records)} ${many ? 'records' : 'record'}`
  const holds = `${count} that this version of Orivon cannot read ${many ? 'are' : 'is'} kept for this site. This version leaves ${them} as written and acts on nothing ${many ? 'they name' : 'it names'}: an integration of the site ${many ? 'they hold' : 'it holds'} does not run for the site${site.bundle ? ', and the files the site runs from stay as they are' : ''}.`
  const installed = rows ? ' An installed integration of this site that this version cannot read stays too, and cannot be set aside here.' : ''
  return `${holds}${installed} If a newer version of Orivon wrote ${them}, that version may read ${them}. Otherwise set ${them} aside: a copy of grants.json is kept first.`
}
