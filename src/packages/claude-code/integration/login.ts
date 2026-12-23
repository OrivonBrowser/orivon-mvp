// The two checks made before a session, each a fixed command of the declaration: the version must be one this package was made for, and the login the program
// would use must be the person's own plan, with no API key behind it. Only the few fields below are read from the login answer; the account's name, email and
// organisation are kept nowhere and logged nowhere. Neither check makes a model call.
import type { NativeConnection, OrivonNative } from '../../../contracts/index.js'
import { PROGRAM } from './declaration.js'
import { MAX_CAPTURE_CHARS, MIN_CLAUDE_CODE_VERSION, PREFLIGHT_TIMEOUT_MS } from './limits.js'

export type CheckCode =
  | 'login-unreadable' | 'not-signed-in' | 'api-key-login' | 'other-login' | 'not-first-party' | 'organisation-plan' | 'unknown-plan'
  | 'not-found' | 'not-native' | 'not-runnable' | 'not-yours' | 'writable-by-others' | 'refused-here' | 'not-granted' | 'version-unreadable' | 'too-old' | 'not-started'

export const CHECK_WORDS: Readonly<Record<CheckCode, string>> = {
  'login-unreadable': 'Claude Code did not say who is signed in, so Orivon cannot tell whether your plan would be used.',
  'not-signed-in': 'Claude Code is not signed in. Sign in with your Claude plan in Claude Code, then check again.',
  'api-key-login': 'Claude Code is signed in with an API key, which your plan does not pay for. Sign in with your Claude plan instead.',
  'other-login': 'Claude Code is signed in some way other than your Claude plan (a token or a cloud provider). Sign in with your Claude plan instead.',
  'not-first-party': 'Claude Code is set to reach Claude through another provider, not through your Claude plan.',
  'organisation-plan': 'Claude Code is signed in to a Team or Enterprise account. Only Pro and Max plans are connected.',
  'unknown-plan': 'Claude Code did not show a Pro or Max plan for this sign-in, so it is not used.',
  'not-found': 'Claude Code was not found on this computer. Install it, then check again.',
  'not-native': 'The file found is not a program of this system.',
  'not-runnable': 'The program found cannot be run.',
  'not-yours': 'The program found does not belong to you, so it is not run.',
  'writable-by-others': 'Other users of this computer can change the program found, so it is not run.',
  'refused-here': 'This computer has a managed policy for Claude Code (settings an organisation set). Claude Code is not used under a policy.',
  'not-granted': 'Running Claude Code is not allowed. Allow it for this integration to use your plan.',
  'version-unreadable': 'The program did not say which version it is.',
  'too-old': `Claude Code is older than ${MIN_CLAUDE_CODE_VERSION}. Update it, then check again.`,
  'not-started': 'Claude Code could not be started.'
}

export type Plan = 'pro' | 'max' | 'ultra'
export type LoginResult = { readonly ok: true, readonly plan: Plan } | { readonly ok: false, readonly code: CheckCode }
export type CheckResult = { readonly ok: true, readonly version: string, readonly plan: Plan } | { readonly ok: false, readonly code: CheckCode, readonly version: string }

const refuse = (code: CheckCode): LoginResult => ({ ok: false, code })
const ORGANISATION = /team|enterprise|business|education|\bedu\b/
const PERSONAL = /^(?:claude[_-]?)?(pro|max|ultra)(?:[_-].*)?$/

/** What a parsed `auth status --json` answer allows, or why not. */
export function judgeLogin (status: unknown): LoginResult {
  if (typeof status !== 'object' || status === null || Array.isArray(status)) return refuse('login-unreadable')
  const fields = status as Record<string, unknown>
  const method = fields['authMethod']
  if (typeof method !== 'string') return refuse('login-unreadable')
  if (fields['loggedIn'] !== true || method === 'none') return refuse('not-signed-in')
  if (method === 'api_key' || method === 'api_key_helper') return refuse('api-key-login')
  if (method !== 'claude.ai') return refuse('other-login')
  const keySource = fields['apiKeySource']
  if (keySource !== undefined && keySource !== null && keySource !== 'none') return refuse('api-key-login')
  const provider = fields['apiProvider']
  if (provider !== undefined && provider !== 'firstParty') return refuse('not-first-party')
  const plan = typeof fields['subscriptionType'] === 'string' ? fields['subscriptionType'].trim().toLowerCase() : ''
  if (ORGANISATION.test(plan)) return refuse('organisation-plan')
  const personal = PERSONAL.exec(plan)?.[1]
  return personal === undefined ? refuse('unknown-plan') : { ok: true, plan: personal as Plan }
}

/** The version a `--version` answer says, when it is this program's. */
export function readVersion (output: string): string {
  return /^(\d+\.\d+\.\d+) \(Claude Code\)$/.exec(output.trim())?.[1] ?? ''
}

export function atLeast (version: string, floor: string = MIN_CLAUDE_CODE_VERSION): boolean {
  const parts = version.split('.').map(Number)
  const wanted = floor.split('.').map(Number)
  for (let at = 0; at < wanted.length; at += 1) {
    const [have = 0, need = 0] = [parts[at], wanted[at]]
    if (have !== need) return have > need
  }
  return true
}

/** The code of a failure to start, as `connect` tells it. */
export function startCode (error: unknown): CheckCode {
  const held = (typeof error === 'object' && error !== null ? error : {}) as { code?: unknown, platformCode?: unknown }
  if (held.code === 'denied') return 'not-granted'
  return typeof held.platformCode === 'string' && Object.hasOwn(CHECK_WORDS, held.platformCode) ? held.platformCode as CheckCode : 'not-started'
}

/** Runs a fixed command to its end and reads what it printed, up to a bound and within a time; the program is ended either way. */
async function output (native: OrivonNative, command: 'version' | 'login', timeoutMs: number): Promise<string | undefined> {
  const connection: NativeConnection = await native.connect({ program: PROGRAM.name, command })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const read = (async (): Promise<string | undefined> => {
      const lines: string[] = []
      let size = 0
      const reader = connection.lines.getReader()
      for (;;) {
        const step = await reader.read()
        if (step.done) return lines.join('\n')
        size += step.value.length
        if (size > MAX_CAPTURE_CHARS) return undefined
        lines.push(step.value)
      }
    })()
    return await Promise.race([read, new Promise<undefined>((resolve) => { timer = setTimeout(() => { resolve(undefined) }, timeoutMs) })])
  } finally {
    clearTimeout(timer)
    await connection.close().catch(() => undefined)
  }
}

/** The version and the login, in that order. A failure to ask is a refusal, never a pass. */
export async function checkProgram (native: OrivonNative, timeoutMs: number = PREFLIGHT_TIMEOUT_MS): Promise<CheckResult> {
  let version = ''
  try {
    version = readVersion(await output(native, 'version', timeoutMs) ?? '')
    if (version === '') return { ok: false, code: 'version-unreadable', version }
    if (!atLeast(version)) return { ok: false, code: 'too-old', version }
    let login: LoginResult
    try {
      login = judgeLogin(JSON.parse(await output(native, 'login', timeoutMs) ?? ''))
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      login = refuse('login-unreadable')
    }
    return login.ok ? { ok: true, version, plan: login.plan } : { ok: false, code: login.code, version }
  } catch (error) {
    return { ok: false, code: startCode(error), version }
  }
}
