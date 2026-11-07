// What a person is told when a record this version of Orivon cannot read holds a site's integrations, and the way out of it. A record of
// grants.json and a row of installed.json can both be set aside from the Health view of the Integrations page, which copies the file first;
// what a set-aside leaves alone (a row past the cap, one that names no site, a list this version cannot use) is not promised a way out.
import type { KeptHold } from './integrations-service.js'
import type { KeptSiteAll } from './kept-rows.js'

/** The summary of the report note for records this version cannot read that are kept for a site: fixed words that name no site. */
export const KEPT_RECORDS_NOTE = 'Records this version of Orivon cannot read are kept for a site and hold its integrations'

/**
 * How a kept record holds the files of a site: it names a bundle this version reads as text, or it names one in a form it cannot read and the files pinned now are
 * taken to be it, or it is a readable record that only stands past the most this version reads.
 */
export type KeptBundleKind = 'named' | 'pinned' | 'past-cap'

/** The way out of a record of grants.json or a row of installed.json, as a clause that follows a sentence about what it holds. */
export const SET_ASIDE_WAY = 'set the record aside under Health in the Integrations page, which keeps a copy of it first'

/** The tail of the words about a record that holds the site's files. */
const BUNDLE_WAY = `If a newer version of Orivon wrote the record, that version may read it. Otherwise ${SET_ASIDE_WAY}, and the files can change.`

/** Why a record that holds the site's files keeps them as they are. */
export function keptBundleWords (origin: string, kind: KeptBundleKind): string {
  if (kind === 'past-cap') return `An older integration of ${origin} that is past the most this version reads runs another version of the site's files, so this version leaves the files as they are. They change at a start after the browser holds fewer integrations.`
  const holds = kind === 'named'
    ? `An integration of ${origin} that this version of Orivon cannot read runs another version of the site's files, so this version leaves the files as they are.`
    : `A record kept for ${origin} that this version of Orivon cannot read names the files it runs from in a form this version cannot read, so this version takes them to be the files the site is pinned to now and leaves them as they are.`
  return `${holds} ${BUNDLE_WAY}`
}

/** What a person is told before removing an integration that runs from the files of a site whose files a kept record holds: the files stay, the integration is not added back while the site serves other files, and the way out. */
export const KEPT_REMOVE_WARNING = `A record this version of Orivon cannot read runs from the files of this site. Removing this integration leaves those files as they are, and adding it back is refused while the site serves other files. To free the files, ${SET_ASIDE_WAY}.`

/**
 * Why a site's own integration does not run for it: a record this version cannot read holds it. `named` says the record names this integration, which
 * an install of it is refused for; a record that names the site alone leaves an install open unless it holds the site's files or a row of installed.json holds it too.
 * Setting the record aside ends what the integration was given, so the site asks again.
 */
export function onTheFlyHeldWords (hold: KeptHold, named: boolean): string {
  const base = 'A record this version of Orivon cannot read holds this integration, so it does not run for this site.'
  if (hold.records === 0 || hold.stays) return `${base} The record stays until a version of Orivon that can read it changes it.`
  const install = !named && !hold.bundle ? ' Adding it to the browser runs it for every site instead.' : ''
  return `${base} To let the site offer it again, ${SET_ASIDE_WAY}.${install}`
}

const THEY = (many: boolean): string => many ? 'they' : 'it'
const THEM = (many: boolean): string => many ? 'them' : 'it'

/** The other sites a record kept for this one names, as a clause that says setting it aside takes it from their cards too; empty when it names none. */
function alsoWords (site: KeptSiteAll): string {
  if (site.alsoFor.length === 0) return ''
  const others = site.alsoFor.join(', ')
  return ` A record kept for this site also names ${others}: setting it aside takes it from ${site.alsoFor.length === 1 ? 'that site\'s card' : 'their cards'} too.`
}

/** The files the records kept for a site are in: grants.json for the records, installed.json for the rows. */
export function keptFilesOf (site: Pick<KeptSiteAll, 'records' | 'rows'>): readonly string[] {
  return [...site.records > site.rows ? ['grants.json'] : [], ...site.rows > 0 ? ['installed.json'] : []]
}

/** The files as a person reads them in a list: one, or both with 'and'. */
const FILES = (site: Pick<KeptSiteAll, 'records' | 'rows'>, joiner: string): string => keptFilesOf(site).join(joiner)

/** What the Health view tells a person about a site that records this version of Orivon cannot read are kept for: what they hold, and the way out. `stays` is whether something a set-aside leaves alone holds the site too. */
export function keptSiteWords (site: KeptSiteAll, stays: boolean): string {
  const many = site.records !== 1
  const count = `${String(site.records)} ${many ? 'records' : 'record'}`
  const holds = `${count} that this version of Orivon cannot read ${many ? 'are' : 'is'} kept for this site. This version leaves ${THEM(many)} as written and acts on nothing ${THEY(many)} name${many ? '' : 's'}: an integration of the site ${THEY(many)} hold${many ? '' : 's'} does not run for the site${site.bundle ? ', and the files the site runs from stay as they are' : ''}.`
  const installed = site.rows === 0 ? '' : ` ${site.rows === site.records ? (many ? 'They are installed integrations' : 'It is an installed integration') : `${String(site.rows)} of them ${site.rows === 1 ? 'is an installed integration' : 'are installed integrations'}`}, kept in installed.json.`
  const rest = stays ? ` Something else this version cannot read also holds this site, and setting ${THEM(many)} aside does not take that.` : ''
  const copy = keptFilesOf(site).length > 1 ? 'a copy of each of grants.json and installed.json' : `a copy of ${FILES(site, '')}`
  return `${holds}${installed}${rest}${alsoWords(site)} If a newer version of Orivon wrote ${THEM(many)}, that version may read ${THEM(many)}. Otherwise set ${THEM(many)} aside: ${copy} is kept first.`
}

/** What the person is told once they press 'Set aside' and before the press that does it: what it ends, and that a newer version of Orivon will not find the records either. */
export function keptSiteConfirm (site: KeptSiteAll): string {
  const many = site.records !== 1
  const copy = keptFilesOf(site).length > 1 ? 'A copy of each of grants.json and installed.json' : `A copy of ${FILES(site, '')}`
  return `Press again to set ${THEM(many)} aside. ${copy} is kept first. It ends what the integrations ${THEY(many)} held were given (their grants, their use of an Account and the choice to run them for the site), and a newer version of Orivon will no longer find ${THEM(many)} in ${FILES(site, ' or ')}.${alsoWords(site)}`
}

/** The summary of the report note for records and rows this version cannot read that name no site: fixed words. */
export const KEPT_NO_SITE_NOTE = 'Records this version of Orivon cannot read name no site, and hold every integration a site offers'

/**
 * What the Health view tells a person about the records of grants.json and the rows of installed.json that name no site, which no site's card lists: what they hold, and the way out.
 * They could stand for any integration, so none that a site offers runs while they are kept. `stays` is whether something a set-aside leaves alone also holds every site.
 */
export function keptNoSiteWords (hold: Pick<KeptSiteAll, 'records' | 'rows'>, stays: boolean): string {
  const many = hold.records !== 1
  const count = `${String(hold.records)} ${many ? 'records' : 'record'}`
  const holds = `${count} that this version of Orivon cannot read ${many ? 'are' : 'is'} kept and ${many ? 'name' : 'names'} no site. This version leaves ${THEM(many)} as written. ${many ? 'They' : 'It'} could stand for any integration, so no integration a site offers runs for the site while ${THEY(many)} ${many ? 'are' : 'is'} kept.`
  const rows = hold.rows === 0 ? '' : ` ${hold.rows === hold.records ? (many ? 'They are rows' : 'It is a row') : `${String(hold.rows)} of them ${hold.rows === 1 ? 'is a row' : 'are rows'}`} of the list of integrations you installed, kept in installed.json.`
  const rest = stays ? ` Something else this version cannot read also holds every site, and setting ${THEM(many)} aside does not take that.` : ''
  const copy = keptFilesOf(hold).length > 1 ? 'a copy of each of grants.json and installed.json' : `a copy of ${FILES(hold, '')}`
  return `${holds}${rows}${rest} If a newer version of Orivon wrote ${THEM(many)}, that version may read ${THEM(many)}. Otherwise set ${THEM(many)} aside: ${copy} is kept first.`
}

/** What the person is told once they press 'Set aside' on the card of what names no site and before the press that does it. */
export function keptNoSiteConfirm (hold: Pick<KeptSiteAll, 'records' | 'rows'>): string {
  const many = hold.records !== 1
  const copy = keptFilesOf(hold).length > 1 ? 'A copy of each of grants.json and installed.json' : `A copy of ${FILES(hold, '')}`
  return `Press again to set ${THEM(many)} aside. ${copy} is kept first. It ends what the integrations ${THEY(many)} held were given at every site (their grants, their use of an Account and the choice to run them for a site), so each site asks again, and a newer version of Orivon will no longer find ${THEM(many)} in ${FILES(hold, ' or ')}.`
}

/** The summary of a report note with a number after it, so that two sites, or two integrations, have a note each though a report names neither. */
export const numbered = (summary: string, nth: number): string => `${summary} (${String(nth)})`

/** The numbers sites or integrations are given in the order they are first noted in a run; the same key keeps its number. Beyond the bound they share the last. */
export class Ordinals {
  private readonly seen = new Map<string, number>()

  of (key: string): number {
    const earlier = this.seen.get(key)
    if (earlier !== undefined) return earlier
    const next = Math.min(this.seen.size + 1, MAX_NUMBERED)
    if (this.seen.size < MAX_NUMBERED) this.seen.set(key, next)
    return next
  }
}

const MAX_NUMBERED = 99
