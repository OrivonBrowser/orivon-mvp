// What an armed Delete tells of the records of a site that this version of Orivon cannot read: which files a copy is kept of,
// what ticking the row does, and the other sites such a record names.
import { domainOf, KEPT_RECORDS_ID, keptCount } from './web3sites-model.js'
import type { SiteDataStatus, SiteRow } from './web3sites-model.js'

/** The file or files the records of the site this version cannot read are in, as the question says which a copy is kept of. */
function keptFilesWords (status: SiteDataStatus | undefined): string {
  const rows = status?.keptRows ?? 0
  const grants = keptCount(status) - rows
  return rows > 0 && grants > 0 ? 'grants.json and installed.json' : rows > 0 ? 'installed.json' : 'grants.json'
}

/** The line under the rows of an armed Delete that says what happens to the records of the site this version cannot read, or undefined when it has none. */
export function keptRecordsWords (site: Pick<SiteRow, 'display'>, status: SiteDataStatus | undefined, ticked: ReadonlySet<string> | undefined): string | undefined {
  const records = keptCount(status)
  if (records === 0) return undefined
  const them = records === 1 ? 'it' : 'them'
  if (ticked?.has(KEPT_RECORDS_ID) !== true) return `${records === 1 ? 'It stays' : 'They stay'} as written, and so do the integrations ${records === 1 ? 'it holds' : 'they hold'}, what they were given, and the libraries and files of ${domainOf(site)}.`
  return `Orivon copies ${keptFilesWords(status)} first, then sets ${them} aside and takes back what the integrations ${records === 1 ? 'it holds were' : 'they hold were'} given (their grants, their use of an Account and the choice to run them for ${domainOf(site)}).${alsoWords(status?.alsoFor ?? [])}`
}

/** The other sites a record kept for this one names, as a clause that says setting it aside takes it from them too; empty when it names none. */
function alsoWords (others: readonly string[]): string {
  if (others.length === 0) return ''
  return ` A record kept for this site also names ${others.join(', ')}: setting it aside takes it from ${others.length === 1 ? 'that site' : 'those sites'} too, and ends what the integrations it holds there were given.`
}
