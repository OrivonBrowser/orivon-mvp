// The feeds, names and database reads the Swarm reader's feed-floor units share.
import { request } from '../kept-chunks.js'

export const OWNER = 'a'.repeat(40)
export const TOPIC = 'b'.repeat(64)
export const topicOf = (n: number): string => n.toString(16).padStart(64, '0')

let made = 0
/** A database name no other test of the file used. */
export const freshName = (): string => `swarm-floors-test-${String(++made)}`

/** The rows of the database `name`, the one written longest ago first. */
export async function rowsIn (name: string): Promise<Array<{ readonly space: string, readonly feeds: Record<string, string> }>> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(name)
    opening.onsuccess = () => { resolve(opening.result) }
    opening.onerror = () => { reject(opening.error ?? new Error('no database')) }
  })
  const store = database.transaction('spaces', 'readonly').objectStore('spaces')
  const keys = await request(store.getAllKeys())
  const values = await request(store.getAll()) as Array<{ feeds: Record<string, string>, at: number }>
  database.close()
  return keys.map((key, at) => ({ space: String(key), feeds: values[at]!.feeds, at: values[at]!.at })).sort((a, b) => a.at - b.at).map(({ space, feeds }) => ({ space, feeds }))
}
export const spacesIn = async (name: string): Promise<string[]> => (await rowsIn(name)).map((row) => row.space)
