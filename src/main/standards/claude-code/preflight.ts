// Everything checked before a session starts: the program is native, new enough and unchanged by others; no managed policy stands on this
// computer; and the program's login is the person's own plan. The first refusal ends the check, in the words the person is shown, and says which
// kind of failure the router is told: a program that cannot be used is `connection`, a login that is not the plan's is `auth`, a policy is `rejected`.
import type { FailureKind } from '../model-providers/failure-kinds.js'
import { checkLogin } from './login-check.js'
import { POLICY_WORDS, hasManagedPolicy } from './managed-policy.js'
import type { PolicyProbe } from './managed-policy.js'
import { findProgram } from './program-finder.js'
import type { Program, ProgramCandidate } from './program-finder.js'
import type { RunProgram } from './run-program.js'

export interface PreflightDeps {
  readonly platform: NodeJS.Platform
  readonly env: NodeJS.ProcessEnv
  readonly home: string
  readonly user: string
  readonly run: RunProgram
  readonly probe: PolicyProbe
  /** An empty folder to run the program in. */
  readonly cwd: string
  /** Replaces the places the program is looked for in; every check still applies. */
  readonly candidates?: readonly ProgramCandidate[]
}

export type PreflightResult =
  | { readonly ok: true, readonly program: Program, readonly plan: string }
  | { readonly ok: false, readonly code: string, readonly words: string, readonly kind: FailureKind, readonly program?: Program }

export async function preflight (deps: PreflightDeps): Promise<PreflightResult> {
  const found = await findProgram({ platform: deps.platform, env: deps.env, home: deps.home, run: deps.run, ...(deps.candidates === undefined ? {} : { candidates: deps.candidates }) })
  if (!found.ok) return { ok: false, code: found.code, words: found.words, kind: 'connection' }
  const { program } = found
  if (await hasManagedPolicy({ platform: deps.platform, env: deps.env, user: deps.user, probe: deps.probe, run: deps.run })) return { ok: false, code: 'managed-policy', words: POLICY_WORDS, kind: 'rejected', program }
  const login = await checkLogin(program, { platform: deps.platform, env: deps.env, run: deps.run, cwd: deps.cwd })
  if (!login.ok) return { ok: false, code: login.code, words: login.words, kind: login.code === 'login-unreadable' ? 'connection' : 'auth', program }
  return { ok: true, program, plan: login.plan }
}
