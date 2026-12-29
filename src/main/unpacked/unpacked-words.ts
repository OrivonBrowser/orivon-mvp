// The words that name a folder loaded as an integration: in the install and update questions, and where a row says which site it came from, and what the
// commands of the Unpacked view answer and copy. Pure, so the questions and the page's rows draw it the same way; the folder's path is only ever shown, never read or followed here.
import type { IntegrationHealth } from '../../integrations/health.js'

/** The first line of a question about a folder: where its files are, why they are here and that nobody vouches for them. */
export const UNPACKED_SOURCE_FACT = 'Source: a folder on this computer, loaded for testing. No site publishes it.'

/** What a row says in place of a site for an integration loaded from a folder. */
export const UNPACKED_WORD = 'Unpacked'

/** The last part of a folder's path, whichever way the system writes its separator; the whole text when it has none. */
export function folderNameOf (path: string): string {
  const parts = path.split(/[\\/]+/).filter((part) => part !== '')
  return parts[parts.length - 1] ?? path
}

/** The line a question shows where it names the site: the folder's whole path, since the folder's name alone does not say which of two it is. */
export const unpackedOriginLine = (folder: string): string => `Unpacked from this computer: ${folder}`

/** How a sentence of a question names the folder: "the folder my-names", or "The folder my-names" where it starts the sentence. */
export const unpackedPlaceOf = (folder: string, startsSentence = false): string => `${startsSentence ? 'The' : 'the'} folder ${folderNameOf(folder)}`

/** Where a row draws its site for an integration from a folder: `Unpacked · my-names`, or `Unpacked` alone when the folder is no longer known. */
export const unpackedSite = (name: string | undefined): string => name === undefined || name === '' ? UNPACKED_WORD : `${UNPACKED_WORD} · ${name}`

/** What every command of the Unpacked view answers while the switch is off, and what the list says in its place. */
export const UNPACKED_OFF_WORDS = 'Unpacked integrations are off'

/** What the commands answer when the switch is on and this window holds no folders, as a private window does not. */
export const UNPACKED_NOT_HERE_WORDS = 'Unpacked integrations are not available in this window'

/** What adding a folder answers when the person closed the picker. */
export const NO_FOLDER_CHOSEN_WORDS = 'No folder was chosen'

/** What the health of a row says in the log: its status, how many times it failed, and why. */
function healthWords (health: IntegrationHealth): string {
  const strikes = health.status === 'failing' ? ` (${String(health.strikes)} ${health.strikes === 1 ? 'strike' : 'strikes'})` : ''
  const reason = 'reason' in health && health.reason !== undefined ? `: ${health.reason}` : ''
  return `${health.status}${strikes}${reason}`
}

/** What "Copy log" copies for one folder, for a developer to read or to hand to a report. */
export interface UnpackedLogFacts {
  readonly path: string
  readonly origin: string
  /** Absent for a folder whose files could not be hashed. */
  readonly bundleHash: string | undefined
  /** One for each declaration the folder loaded: its id, the id a Web3 Score provider files its verdict under, and the health of its row. */
  readonly integrations: readonly { readonly id: string, readonly providerId: string | undefined, readonly health: IntegrationHealth | undefined }[]
  readonly last: { readonly kind: string, readonly words: string, readonly detail?: string, readonly at: number } | undefined
  /** Where a report about the last refusal opens, when a note was made of it. */
  readonly report: string | undefined
}

export function unpackedLog (facts: UnpackedLogFacts): string {
  const lines = ['Unpacked integration', `Folder: ${facts.path}`, `Origin: ${facts.origin}`, ...facts.bundleHash === undefined ? [] : [`Bundle: ${facts.bundleHash}`]]
  for (const each of facts.integrations) {
    lines.push(`Integration: ${each.id}`, `  Provider id: ${each.providerId ?? 'none'}`, `  Health: ${each.health === undefined ? 'no row' : healthWords(each.health)}`)
  }
  if (facts.last !== undefined) {
    lines.push(`Last try: ${facts.last.kind} at ${new Date(facts.last.at).toISOString()}`, `  ${facts.last.words}`)
    if (facts.last.detail !== undefined) lines.push(`  ${facts.last.detail}`)
  }
  if (facts.report !== undefined) lines.push(`Report: ${facts.report}`)
  return `${lines.join('\n')}\n`
}
