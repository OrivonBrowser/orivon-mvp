// What the node keeps of the uploads it started: for each plan the wallet is sending, the files it stores and what each of its steps is, in the page's own storage, so a status asked
// after the page slept still names the files. The wallet keeps the rest (the signing, the sending, the state of each step) and answers it to the caller that asked and the site it works for;
// this record is read only once the wallet has answered, so it is never a way to learn another site's upload. A record ends with the wallet's: the wallet forgets a plan an hour after it
// ended, and the first status that finds it gone drops the record too. A store of nothing new (the chain already holds every file), and a plan the person did not confirm, have no plan, so their record is the whole answer.

export type StepKind = 'chunk' | 'file' | 'manifest'

export interface UploadFile {
  readonly filename: string
  readonly pointer: string
  readonly url: string
  readonly published: 'new' | 'already'
}

export interface KeptUpload {
  /** Whose upload it is: the space the browser keeps for the call that started it. */
  readonly owner: string
  readonly files: readonly UploadFile[]
  readonly steps: readonly { readonly kind: StepKind, readonly pointer: string }[]
  /** Set for a store that had nothing to send: there is no plan, and this record answers its status. */
  readonly nothingToSend?: { readonly chainId: number }
  /** Set for a plan the person did not confirm: nothing was signed or sent, there is no plan, and this record answers its status as an upload cancelled with every step skipped. */
  readonly declined?: { readonly chainId: number }
  readonly savedAt: number
}

/** The part of `Storage` this record uses. */
export interface StorageLike {
  readonly length: number
  key: (index: number) => string | null
  getItem: (key: string) => string | null
  setItem: (key: string, value: string) => void
  removeItem: (key: string) => void
}

/** The most records kept at once, and the longest one is kept whatever the wallet says of its plan. */
export const MAX_KEPT = 256
export const KEPT_MS = 24 * 60 * 60_000

const PREFIX = 'upload/'

export interface UploadKeep {
  readonly keep: (id: string, upload: Omit<KeptUpload, 'savedAt'>) => void
  /** The record of `id`, when it is `owner`'s. */
  readonly get: (owner: string, id: string) => KeptUpload | undefined
  readonly forget: (id: string) => void
}

export function createUploadKeep (storage: StorageLike, now: () => number = Date.now): UploadKeep {
  const keys = (): string[] => Array.from({ length: storage.length }, (_, at) => storage.key(at)).filter((key): key is string => key !== null && key.startsWith(PREFIX))
  const read = (key: string): KeptUpload | undefined => {
    try {
      const value = JSON.parse(storage.getItem(key) ?? 'null') as KeptUpload | null
      return value !== null && typeof value === 'object' && typeof value.owner === 'string' && typeof value.savedAt === 'number' && Array.isArray(value.files) && Array.isArray(value.steps) ? value : undefined
    } catch {
      return undefined
    }
  }
  function sweep (): void {
    const held = keys().map((key) => ({ key, upload: read(key) }))
    const time = now()
    for (const { key, upload } of held) if (upload === undefined || time - upload.savedAt > KEPT_MS) storage.removeItem(key)
    const alive = held.filter(({ upload }) => upload !== undefined && time - upload.savedAt <= KEPT_MS).sort((a, b) => (a.upload as KeptUpload).savedAt - (b.upload as KeptUpload).savedAt)
    for (const { key } of alive.slice(0, Math.max(0, alive.length - MAX_KEPT + 1))) storage.removeItem(key)
  }
  return {
    keep: (id, upload) => {
      sweep()
      try {
        storage.setItem(`${PREFIX}${id}`, JSON.stringify({ ...upload, savedAt: now() }))
      } catch {
        // A full or refused storage loses the files of a status, never the upload itself: the wallet holds that.
      }
    },
    get: (owner, id) => {
      const upload = read(`${PREFIX}${id}`)
      return upload !== undefined && upload.owner === owner ? upload : undefined
    },
    forget: (id) => { storage.removeItem(`${PREFIX}${id}`) }
  }
}

/** A storage held in memory, for a page whose own storage is not there and for a test. */
export function createMemoryStorage (): StorageLike {
  const held = new Map<string, string>()
  return {
    get length () { return held.size },
    key: (index) => [...held.keys()][index] ?? null,
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => { held.set(key, value) },
    removeItem: (key) => { held.delete(key) }
  }
}
