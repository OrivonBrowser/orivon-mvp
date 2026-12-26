// What the node keeps of the uploads it started: for each plan the wallet is sending, the files it stores and what each of its steps is, in the page's own storage, so a status asked
// after the page slept still names the files. The wallet keeps the rest (the signing, the sending, the state of each step) and answers it to the caller that asked and the site it works for;
// this record is read only once the wallet has answered, so it is never a way to learn another site's upload. A record ends with the wallet's: the wallet forgets a plan an hour after it
// ended, and the first status that finds it gone drops the record too. A space the browser retires takes its records with it. A store of nothing new (the chain already holds every file), and a plan the person did not confirm, have no plan, so their record is the whole answer.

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
  /** The browser retired these spaces (`onForget`), or with `cleared` every one: their records go. */
  readonly retired: (spaces: readonly string[], cleared: boolean) => void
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
  const ended = (upload: KeptUpload | undefined): boolean => upload === undefined || now() - upload.savedAt > KEPT_MS
  function sweep (): void {
    for (const key of keys()) if (ended(read(key))) storage.removeItem(key)
  }
  /** Room for one more record at `key`, taken from the owner that holds the most, its oldest first: one that uploads much pushes out its own. */
  function makeRoom (key: string): void {
    const held = keys().filter((each) => each !== key).map((each) => ({ key: each, upload: read(each) as KeptUpload })).sort((a, b) => a.upload.savedAt - b.upload.savedAt)
    const counts = new Map<string, number>()
    for (const { upload } of held) counts.set(upload.owner, (counts.get(upload.owner) ?? 0) + 1)
    while (held.length >= MAX_KEPT) {
      const most = Math.max(...counts.values())
      const [gone] = held.splice(held.findIndex(({ upload }) => counts.get(upload.owner) === most), 1) as [{ key: string, upload: KeptUpload }]
      counts.set(gone.upload.owner, most - 1)
      storage.removeItem(gone.key)
    }
  }
  // A storage that cannot be read holds nothing to drop, and the page still answers.
  try { sweep() } catch {}
  return {
    keep: (id, upload) => {
      sweep()
      makeRoom(`${PREFIX}${id}`)
      try {
        storage.setItem(`${PREFIX}${id}`, JSON.stringify({ ...upload, savedAt: now() }))
      } catch {
        // A full or refused storage loses the files of a status, never the upload itself: the wallet holds that.
      }
    },
    get: (owner, id) => {
      const upload = read(`${PREFIX}${id}`)
      if (upload !== undefined && ended(upload)) { storage.removeItem(`${PREFIX}${id}`); return undefined }
      return upload !== undefined && upload.owner === owner ? upload : undefined
    },
    forget: (id) => { storage.removeItem(`${PREFIX}${id}`) },
    retired: (spaces, cleared) => {
      for (const key of keys()) if (cleared || spaces.includes(read(key)?.owner ?? '')) storage.removeItem(key)
    }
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
