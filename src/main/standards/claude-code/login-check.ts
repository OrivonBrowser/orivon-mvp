// Whose login the program would use: only the person's own plan. `claude auth status --json` is asked before every session, with the same
// environment a session gets, and the answer must be a subscription login of a Pro, Max or Ultra plan with no API key behind it. It makes no
// model call. Only the few fields below are read from the answer; the account's name, email and organisation are not kept anywhere.
import { childEnvironment } from './child-env.js'
import { PREFLIGHT_TIMEOUT_MS } from './limits.js'
import type { Program } from './program-finder.js'
import type { RunProgram } from './run-program.js'

export type LoginRefusalCode = 'login-unreadable' | 'not-signed-in' | 'api-key-login' | 'other-login' | 'not-first-party' | 'organisation-plan' | 'unknown-plan'

export type LoginResult = { readonly ok: true, readonly plan: 'pro' | 'max' | 'ultra' } | { readonly ok: false, readonly code: LoginRefusalCode, readonly words: string }

export const LOGIN_WORDS: Readonly<Record<LoginRefusalCode, string>> = {
  'login-unreadable': 'Claude Code did not say who is signed in, so Orivon cannot tell whether your plan would be used.',
  'not-signed-in': 'Claude Code is not signed in. Sign in with your Claude plan in Claude Code, then connect again.',
  'api-key-login': 'Claude Code is signed in with an API key, which your plan does not pay for. Sign in with your Claude plan instead.',
  'other-login': 'Claude Code is signed in some way other than your Claude plan (a token or a cloud provider). Sign in with your Claude plan instead.',
  'not-first-party': 'Claude Code is set to reach Claude through another provider, not through your Claude plan.',
  'organisation-plan': 'Claude Code is signed in to a Team or Enterprise account. Orivon connects Pro and Max plans only.',
  'unknown-plan': 'Claude Code did not show a Pro or Max plan for this sign-in, so Orivon will not use it.'
}

const refuse = (code: LoginRefusalCode): LoginResult => ({ ok: false, code, words: LOGIN_WORDS[code] })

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
  return personal === undefined ? refuse('unknown-plan') : { ok: true, plan: personal as 'pro' | 'max' | 'ultra' }
}

export interface LoginDeps {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly run: RunProgram
  /** A folder with nothing in it, so no project settings are found. */
  readonly cwd: string
}

/** Asks the program whose login it would use. A failure to ask is a refusal, never a pass. */
export async function checkLogin (program: Program, deps: LoginDeps): Promise<LoginResult> {
  const said = await deps.run(program.path, [...program.leadingArgs, 'auth', 'status', '--json'], { env: childEnvironment(deps.env, deps.platform), timeoutMs: PREFLIGHT_TIMEOUT_MS, cwd: deps.cwd })
  if (said.timedOut) return refuse('login-unreadable')
  try {
    return judgeLogin(JSON.parse(said.stdout))
  } catch {
    return refuse('login-unreadable')
  }
}
