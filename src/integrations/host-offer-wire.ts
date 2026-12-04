// What passes between the browser and a host's page when the browser lends the host an offer (`../main/integration-host/host-offer.ts`): the three paths the host's
// session answers under `OFFER_PATH`, and the shapes the page reads and says back. Pure data and checks, so the page and the browser read one definition.

/** The paths of the offer, which the bundle's own files never shadow: a request under it goes to the offer while there is one. */
export const OFFER_PATH = '/.orivon-offer/'
/** GET: an `Offered`. */
export const OFFER_INDEX = `${OFFER_PATH}index`
/** GET with `?path=`: the bytes of one offered file. */
export const OFFER_FILE = `${OFFER_PATH}file`
/** POST of an `Imported`: the page's word, once. */
export const OFFER_DONE = `${OFFER_PATH}done`

/** The most files an offer may list or the page may report. */
export const MAX_OFFERED_FILES = 4096
const MAX_PATH_CHARS = 512

export interface OfferedFile {
  /** Relative, with `/` between its segments. */
  readonly path: string
  readonly size: number
}

/** What the page is shown: the files it may read, and texts the package sealed for the page's principal, by name. */
export interface Offered {
  readonly files: readonly OfferedFile[]
  readonly values: Readonly<Record<string, string>>
}

/** What the page says it did: the files it now holds, with their sizes, or that it did not import. */
export type Imported = { readonly ok: true, readonly files: readonly OfferedFile[] } | { readonly ok: false }

function isFileList (value: unknown): value is readonly OfferedFile[] {
  return Array.isArray(value) && value.length <= MAX_OFFERED_FILES && value.every((item: unknown) => {
    const { path, size } = (item ?? {}) as { path?: unknown, size?: unknown }
    return typeof path === 'string' && path.length <= MAX_PATH_CHARS && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0
  })
}

/** The page's word as `Imported`, or undefined for a body that is not one. */
export function importedOf (body: unknown): Imported | undefined {
  const { ok, files } = (body ?? {}) as { ok?: unknown, files?: unknown }
  if (ok === false) return { ok: false }
  return ok === true && isFileList(files) ? { ok: true, files } : undefined
}

/** Whether `said` lists exactly the files that were offered, each with the size it was offered at. */
export function importedAll (offered: readonly OfferedFile[], said: readonly OfferedFile[]): boolean {
  if (said.length !== offered.length) return false
  const sizes = new Map(offered.map((file) => [file.path, file.size]))
  return said.every((file) => sizes.get(file.path) === file.size) && new Set(said.map((file) => file.path)).size === said.length
}
