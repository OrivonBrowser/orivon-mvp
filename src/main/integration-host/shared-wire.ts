// What passes between main, the page that runs Workers (src/preload/integration-shared-page.ts) and a Worker (src/preload/integration-worker-boot.ts):
// the address of that page, and the two readers that take only known shapes. No Electron, so both preloads and main import it.

/** The one origin of a page that runs hosts as Workers. `.invalid` names no server, and the session of the page answers it itself. */
export const SHARED_HOST_ORIGIN = 'https://shared.integrations.invalid'
export const SHARED_HOST_URL = `${SHARED_HOST_ORIGIN}/`
/** The address of the bootstrap every Worker starts from. */
export const SHARED_WORKER_PATH = '/worker.js'
/** Under this, a member's own files: `/m/<key>/<path of its bundle>`. */
export const SHARED_MEMBER_PATH = '/m/'

/** The longest reason or line a Worker's word is passed on as. It is more than is written: main hides a private session's site in the whole text first, and cuts after (`shared-host.ts`). */
export const SHARED_TEXT_LIMIT = 2_000

/** What starts a Worker: the script it runs, what it may provide, and for a test build the value of its own package. */
export interface SharedStart {
  readonly id: number
  readonly script: string
  readonly provides: Readonly<Record<string, readonly string[]>>
  readonly packageName?: string
}

export type ConsoleLevel = 'warn' | 'error'

/** What a Worker says to its page, beside what it says to main on its own channel. */
export type WorkerSays =
  | { readonly kind: 'up' }
  | { readonly kind: 'failed', readonly reason: string }
  | { readonly kind: 'console', readonly level: ConsoleLevel, readonly message: string }

/** What the page itself answers main's word with, before anything a Worker says: the start or the end it was told of is done. */
export type PageAnswer = { readonly kind: 'started' } | { readonly kind: 'ended' }

/** What the page says of a member to main. */
export type PageSays = (WorkerSays | PageAnswer) & { readonly id: number }

const fields = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** The message of a Worker, or undefined for anything else, the page's own two words included. A Worker's code is not the browser's: nothing but these shapes is read, and text is cut. */
export function readWorkerSays (data: unknown): WorkerSays | undefined {
  const given = fields(data)
  if (given === undefined) return undefined
  if (given.kind === 'up') return { kind: 'up' }
  if (given.kind === 'failed' && typeof given.reason === 'string') return { kind: 'failed', reason: given.reason.slice(0, SHARED_TEXT_LIMIT) }
  if (given.kind === 'console' && (given.level === 'warn' || given.level === 'error') && typeof given.message === 'string') return { kind: 'console', level: given.level, message: given.message.slice(0, SHARED_TEXT_LIMIT + 3) }
  return undefined
}

export function readPageSays (data: unknown): PageSays | undefined {
  const given = fields(data)
  const id = given?.id
  const says = given?.kind === 'started' || given?.kind === 'ended' ? { kind: given.kind } as PageAnswer : readWorkerSays(data)
  return says === undefined || typeof id !== 'number' || !Number.isSafeInteger(id) ? undefined : { ...says, id }
}
