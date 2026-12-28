// The newest signed IPNS record seen of each key, kept in the page's own storage beside the sequences (`sequences.ts`), so a site opened by its key opens again when nobody can be asked
// (`../library/kept-record.ts`). Like the sequences it is a list of names a person read, dropped as a whole when the person clears cached data.
import { base64 } from 'multiformats/bases/base64'
import type { RecordKeeper } from '../library/kept-record.js'

const KEY = 'ipns-records'
/** The records kept, the last ones looked up: at the largest a record may be (10 KiB) they still leave the page's storage room for the sequences, which guard against an old record and matter more. */
const MAX_RECORDS = 256

/** A keeper over `storage` (a page's `localStorage`). A record that could not be written is kept for this run only; a list that could not be dropped at a Clear is an error, as it is for the sequences. */
export function storedRecords (storage: Pick<Storage, 'getItem' | 'setItem'>): RecordKeeper {
  const records = new Map<string, string>()
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '{}')
    if (typeof parsed === 'object' && parsed !== null) for (const [key, value] of Object.entries(parsed)) if (typeof value === 'string') records.set(key, value)
  } catch {
    // Unreadable storage holds nothing: the next lookup of each key keeps its record again.
  }
  return {
    kept: (key) => {
      const text = records.get(key)
      try {
        return text === undefined ? undefined : base64.baseDecode(text)
      } catch {
        return undefined
      }
    },
    keep: ({ key, bytes }) => {
      const text = base64.baseEncode(bytes)
      if (records.get(key) === text) return
      records.delete(key)
      records.set(key, text)
      while (records.size > MAX_RECORDS) records.delete(records.keys().next().value as string)
      try {
        storage.setItem(KEY, JSON.stringify(Object.fromEntries(records)))
      } catch {
        // A full or refused storage keeps the record for this run only.
      }
    },
    clear: () => {
      records.clear()
      try {
        storage.setItem(KEY, '{}')
      } catch (error) {
        throw new Error('the IPNS records kept in storage could not be dropped', { cause: error })
      }
    }
  }
}
