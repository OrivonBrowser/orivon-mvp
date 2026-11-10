// What the Web3sites section says of exporting a site's data and importing one: what an export left out, why it or an import failed,
// and what an import brought in. Plain words over the replies main gives.
import { sizeWords } from './web3sites-model.js'
import type { ExportReply, ImportReply, ImportOutcome, SiteDataStatus } from './web3sites-model.js'

const STORAGE_LEFT_OUT: Readonly<Record<string, string>> = {
  open: 'Browser storage was left out because the site is open; close its tabs and export again to include it.',
  background: 'Browser storage was left out because the site is still running in the background; export again in a minute to include it.',
  'shared-storage': 'Browser storage was left out: this site shares the browser\'s storage.',
  'too-large': 'Browser storage was left out because it is too large to include.'
}

/** The line after an export: where it went, what is in it, and why browser storage is not when it is not. */
export function exportedWords (reply: Extract<ExportReply, { ok: true }>): string {
  if (reply.leftOut === undefined) return `Exported to ${reply.fileName}: its files, browser storage and permissions.`
  return `Exported to ${reply.fileName}: its files and permissions. ${STORAGE_LEFT_OUT[reply.leftOut] ?? 'Browser storage was left out.'}`
}

/** What an export that did not finish says, or undefined when the person cancelled and nothing is to be said. */
export function exportFailureWords (reason: string | undefined): string | undefined {
  if (reason === 'cancelled') return undefined
  if (reason === 'too-large') return 'Not exported: this site keeps more than 1 GB. Use Open folder to copy its files.'
  if (reason === 'private') return 'Not available in a private window'
  return 'Orivon could not export this site. Try again.'
}

/** Why Export cannot be pressed now, or undefined when it can. */
export function noExportWords (status: SiteDataStatus | undefined): string | undefined {
  return status?.private === true ? 'Not available in a private window' : undefined
}

/** Why Import cannot be pressed now, or undefined when it can: a private window deletes what it keeps when it closes. */
export function noImportWords (status: SiteDataStatus | undefined): string | undefined {
  return status?.private === true ? 'Not available in a private window' : undefined
}

const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`

/** "a", "a and b", "a, b and c". */
function listWords (items: readonly string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`
}

/** What came in, and what the person is left to do, after an import. */
export function importedWords (reply: Extract<ImportReply, { ok: true }>): ImportOutcome {
  if (reply.kind === 'folder') {
    return { lines: [`Imported ${plural(reply.imported.files, 'file', 'files')} (${sizeWords(reply.imported.bytes)}) from ${reply.source}. Browser storage from another app is not imported.`], offerOpen: false }
  }
  const came = ['its files', ...(reply.storage === 'imported' ? ['browser storage'] : []), ...(reply.permissions > 0 ? [plural(reply.permissions, 'permission', 'permissions')] : [])]
  const lines = [`Imported ${listWords(came)} from ${reply.source}.`]
  if (reply.storage === 'not-in-export') lines.push('Browser storage was not in this export.')
  if (reply.storage === 'busy') lines.push('Its browser storage was not imported because the site was opened meanwhile. Close its tabs and import again.')
  if (reply.storage === 'failed') lines.push('Its browser storage could not be imported. Its files were.')
  if (reply.notUnderstood > 0) lines.push(reply.notUnderstood === 1 ? '1 part of this export needs a newer Orivon and was not imported.' : `${String(reply.notUnderstood)} parts of this export need a newer Orivon and were not imported.`)
  if (reply.notes.includes('permissions-not-registered')) lines.push('Its permissions were not given back: open the site once, then import again to be asked.')
  const offerOpen = reply.notes.includes('kept-offline')
  if (offerOpen) lines.push('It was kept offline where it was exported. Open it to keep it offline here.')
  return { lines, offerOpen }
}

/** What an import that did not finish says, or undefined when the person cancelled and nothing is to be said. `domain` is the site's row. */
export function importFailureWords (reply: Extract<ImportReply, { ok: false }> | undefined, domain = ''): string | undefined {
  const detail = typeof reply?.detail === 'string' ? reply.detail : ''
  switch (reply?.reason) {
    case 'cancelled': return undefined
    case 'private': return 'Not available in a private window'
    case 'no-files': return 'This site does not keep files'
    case 'open': return 'Close this site\'s tabs first.'
    case 'background': return 'This site is still running in the background. Try again in a minute.'
    case 'copying': return 'Orivon is copying this site\'s data. Try again when it has finished.'
    case 'link': return `This folder holds a link to somewhere else (${detail}), which Orivon does not import.`
    case 'special': return `This folder holds something that is not a plain file (${detail}), which Orivon does not import.`
    case 'name': return `This folder or export holds a name this computer cannot keep (${detail}).`
    case 'too-many':
    case 'too-large': return 'This folder holds more than 50 000 files or more than 1 GB.'
    case 'quota':
      return typeof reply.detail === 'number' && typeof reply.size === 'number'
        ? `This site keeps no more than ${sizeWords(reply.detail)}; the import holds ${sizeWords(reply.size)}.`
        : 'This import holds more than this site is allowed to keep.'
    case 'other-origin': return `This export is from ${detail.replace(/^https:\/\//, '')}, not ${domain}. Import it from that site's row.`
    case 'not-export': return 'This is not an export made by Orivon.'
    case 'newer': return 'This export was made by a newer Orivon and cannot be read here.'
    case 'damaged': return `This export is damaged: ${detail === '' ? 'it cannot be read' : detail.replace(/\.$/, '')}.`
    default: return 'Orivon could not import this. Try again.'
  }
}
