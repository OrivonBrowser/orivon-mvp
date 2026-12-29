// What passes between the browser and a host's page when the browser lends the host an offer (`../main/integration-host/host-offer.ts`): the paths the host's
// session answers under `OFFER_PATH`, the four answers to the list (the offer, "not ready yet", "failed" and none), and the shapes the page reads and says back. Pure data and
// checks, so the page and the browser read one definition.

/** The paths of the offer, which the bundle's own files never shadow: a request under it goes to the offer while there is one. */
export const OFFER_PATH = '/.orivon-offer/'
/** GET: an `Offered`. */
export const OFFER_INDEX = `${OFFER_PATH}index`
/** GET with `?path=`: the bytes of one offered file. */
export const OFFER_FILE = `${OFFER_PATH}file`
/** POST of an `Imported`: the page's word, once. */
export const OFFER_DONE = `${OFFER_PATH}done`
/**
 * GET: `{ values }`, the texts a package keeps current for its host (`OfferValues`), as they stand at the ask. Unlike the offer it is not made at a start and never ends: the page's word
 * (`OFFER_DONE`) does not close it, so a page reads a switch of the person's at any moment of its run, whatever it did with the offer.
 */
export const OFFER_VALUES = `${OFFER_PATH}values`
/** The name of the value the browser itself lends an instance on a tunnel's route, and an integration's own host that is lent values, while it leaves by a tunnel: the route, so the page can wait as long as that route needs. A host on a direct connection is lent none. */
export const ROUTE_VALUE = 'orivon-route'
/**
 * POST: `{ report }`, an object of a few short texts, numbers and switches the page tells its package about itself (`OfferReport`), at any moment of its run: what the page keeps and the browser's own
 * code reads (a setting the person made on the package's page, where the node stands). It is the way back of `OFFER_VALUES`, and like it never ends. Answered 204; a body that is not such an object is refused 400.
 */
export const OFFER_REPORT = `${OFFER_PATH}report`
/** The most keys a report holds, and the longest text of one value: long enough for the longest setting a page reports, a relay address. */
export const MAX_REPORT_KEYS = 32
export const MAX_REPORT_TEXT = 300

/**
 * The closed word of a door that has an offer it cannot fill yet: the list is answered `OFFER_NOT_READY_STATUS` with `{ state: OFFER_NOT_READY }`, and the page asks again.
 * A host with no offer answers 404, which is the only "none": a page that is told "not ready" never starts on empty storage.
 */
export const OFFER_NOT_READY = 'not-ready'
export const OFFER_NOT_READY_STATUS = 503

/** Whether the body of a `OFFER_NOT_READY_STATUS` answer is the door's word for "not ready yet", and not some other 503. */
export function notReadyOf (body: unknown): boolean {
  return ((body ?? {}) as { state?: unknown }).state === OFFER_NOT_READY
}

/**
 * The closed word of a door whose earlier node is owed and cannot be carried (the browser refused it, or could not tell): the list is answered `OFFER_FAILED_STATUS` with
 * `{ state: OFFER_FAILED, why }`, `why` a short code (`failureCode`) and never a path or a secret. The page leaves its node down, because 404 is the only "none" and a node
 * started over an earlier one that is still owed would make a key or a wallet of its own.
 */
export const OFFER_FAILED = 'failed'
export const OFFER_FAILED_STATUS = 409

const MAX_CODE_CHARS = 40

/** `why` as a code a door may carry (lowercase letters, digits and hyphens), or `refused` for anything else: a word that could hold a path or a secret never crosses the door. */
export function failureCode (why: string): string {
  return /^[a-z0-9-]+$/.test(why) && why.length <= MAX_CODE_CHARS ? why : 'refused'
}

/** The code of a `OFFER_FAILED_STATUS` answer's body, or undefined when the body is not the door's word for "failed". */
export function failedOf (body: unknown): string | undefined {
  const { state, why } = (body ?? {}) as { state?: unknown, why?: unknown }
  return state === OFFER_FAILED ? failureCode(typeof why === 'string' ? why : '') : undefined
}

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

/** What the page says it did: the files it now holds, with their sizes, or that it did not import; `apart` when it never will, because its node has files of its own and runs on them. */
export type Imported = { readonly ok: true, readonly files: readonly OfferedFile[] } | { readonly ok: false, readonly apart?: true }

function isFileList (value: unknown): value is readonly OfferedFile[] {
  return Array.isArray(value) && value.length <= MAX_OFFERED_FILES && value.every((item: unknown) => {
    const { path, size } = (item ?? {}) as { path?: unknown, size?: unknown }
    return typeof path === 'string' && path.length <= MAX_PATH_CHARS && typeof size === 'number' && Number.isSafeInteger(size) && size >= 0
  })
}

/** The page's word as `Imported`, or undefined for a body that is not one. */
export function importedOf (body: unknown): Imported | undefined {
  const { ok, files, apart } = (body ?? {}) as { ok?: unknown, files?: unknown, apart?: unknown }
  if (ok === false) return apart === true ? { ok: false, apart } : { ok: false }
  return ok === true && isFileList(files) ? { ok: true, files } : undefined
}

/** Whether `said` lists exactly the files that were offered, each with the size it was offered at. */
export function importedAll (offered: readonly OfferedFile[], said: readonly OfferedFile[]): boolean {
  if (said.length !== offered.length) return false
  const sizes = new Map(offered.map((file) => [file.path, file.size]))
  return said.every((file) => sizes.get(file.path) === file.size) && new Set(said.map((file) => file.path)).size === said.length
}
