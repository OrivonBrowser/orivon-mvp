// `orivon.bare`'s control methods and their payloads, checked at the trust boundary (provisional, with the whole of
// `orivon.bare`). `entry` and `args` become a process's command line, so a payload that is not exactly what an honest
// preload sends is refused `'invalid'` here and never reaches the host: a refusal names the rule, never the value.

export type BareControlMethod = 'bare.run' | 'bare.paths' | 'bare.close' | 'bare.kill' | 'bare.awaitExit'

const BARE_METHODS: ReadonlySet<string> = new Set<BareControlMethod>(['bare.run', 'bare.paths', 'bare.close', 'bare.kill', 'bare.awaitExit'])

export function isBareControlMethod (method: string): method is BareControlMethod {
  return BARE_METHODS.has(method)
}

/** Caps of `bare.run`'s payload. PROVISIONAL, with `LIMITS.bareStopGraceMs`: AI-chosen, awaiting owner confirmation. */
export const BARE_PARAM_LIMITS = {
  /** Characters of `entry`: a path inside a pack, which no honest app writes at this length. */
  entryChars: 1024,
  /** Arguments of one start. */
  args: 256,
  /** UTF-8 bytes of one argument. */
  argBytes: 32 * 1024
} as const

/** The signals `BareWorker.kill` names. */
export const BARE_SIGNALS = ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP'] as const
export type BareSignal = typeof BARE_SIGNALS[number]

export interface BareRunParams { readonly entry: string, readonly args: readonly string[] }
export interface BareHandleParams { readonly id: string }
export interface BareKillParams { readonly id: string, readonly signal?: BareSignal }

export type BareRunParse =
  | { readonly ok: true, readonly params: BareRunParams }
  | { readonly ok: false, readonly problem: string }

const encoder = new TextEncoder()

/** `{ entry: string, args?: string[] }`, with `entry` and every argument free of a NUL. */
export function parseBareRunParams (payload: unknown): BareRunParse {
  if (typeof payload !== 'object' || payload === null) return { ok: false, problem: 'the payload must be an object' }
  const { entry, args, ...rest } = payload as { entry?: unknown, args?: unknown }
  if (Object.keys(rest).length > 0) return { ok: false, problem: 'the payload holds a member it does not take' }
  if (typeof entry !== 'string' || entry.length === 0 || entry.length > BARE_PARAM_LIMITS.entryChars) {
    return { ok: false, problem: `entry must be a string of 1 to ${String(BARE_PARAM_LIMITS.entryChars)} characters` }
  }
  if (entry.includes('\0')) return { ok: false, problem: 'entry must not hold a NUL' }
  if (args === undefined) return { ok: true, params: { entry, args: [] } }
  if (!Array.isArray(args) || args.length > BARE_PARAM_LIMITS.args) {
    return { ok: false, problem: `args must be a list of at most ${String(BARE_PARAM_LIMITS.args)} strings` }
  }
  for (const arg of args as unknown[]) {
    if (typeof arg !== 'string') return { ok: false, problem: 'every argument must be a string' }
    if (arg.includes('\0')) return { ok: false, problem: 'an argument must not hold a NUL' }
    if (encoder.encode(arg).length > BARE_PARAM_LIMITS.argBytes) return { ok: false, problem: `an argument must not exceed ${String(BARE_PARAM_LIMITS.argBytes)} bytes` }
  }
  return { ok: true, params: { entry, args: args as string[] } }
}

export function isBareHandleParams (payload: unknown): payload is BareHandleParams {
  return typeof payload === 'object' && payload !== null && typeof (payload as { id?: unknown }).id === 'string'
}

export function isBareKillParams (payload: unknown): payload is BareKillParams {
  if (!isBareHandleParams(payload)) return false
  const { signal } = payload as { signal?: unknown }
  return signal === undefined || (typeof signal === 'string' && (BARE_SIGNALS as readonly string[]).includes(signal))
}

/** How long one `bare.awaitExit` may wait before it answers "not yet" and the page asks again: the shape `web.awaitClose` has. */
export const BARE_EXIT_POLL_MS = 25_000

