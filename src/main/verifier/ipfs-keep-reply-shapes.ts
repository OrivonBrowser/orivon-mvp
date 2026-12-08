// The shape of what the host answers to the reads of a folder and the keeps of a site's content (a listing, a pin): the host is a separate process,
// so main reads each answer as untrusted and takes it only within the bounds the page's own result has.

import { MAX_FOLDER_ENTRIES, MAX_FOLDER_NAME } from '../../protocols/resolution/folder.js'
import { isCount, isRecord } from './host-message-guards.js'

/** A CID in the one spelling the host hands out: base32 CIDv1, lowercase. */
const CID_TEXT = /^b[a-z2-7]{20,120}$/

function isFolderEntry (value: unknown): boolean {
  return isRecord(value) && typeof value['name'] === 'string' && value['name'].length <= MAX_FOLDER_NAME && (value['kind'] === 'file' || value['kind'] === 'folder' || value['kind'] === 'other') && isCount(value['size'])
}

export function isFolder (reply: Record<string, unknown>): boolean {
  return (reply['kind'] === 'file' || reply['kind'] === 'folder') && typeof reply['more'] === 'boolean' && Array.isArray(reply['entries']) && reply['entries'].length <= MAX_FOLDER_ENTRIES && reply['entries'].every(isFolderEntry)
}

export function isPin (value: unknown): boolean {
  return isRecord(value) && typeof value['cid'] === 'string' && CID_TEXT.test(value['cid']) && (value['blocks'] === undefined || isCount(value['blocks'])) && (value['bytes'] === undefined || isCount(value['bytes']))
}
