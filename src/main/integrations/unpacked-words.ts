// The words that name a folder loaded as an integration: in the install and update questions, and where a row says which site it came from. Pure, so the
// questions and the page's rows draw it the same way; the folder's path is only ever shown, never read or followed here.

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
