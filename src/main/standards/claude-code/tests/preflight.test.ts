import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { diskProbe } from '../managed-policy.js'
import type { PolicyProbe } from '../managed-policy.js'
import { preflight } from '../preflight.js'
import type { PreflightDeps } from '../preflight.js'
import { runProgram } from '../run-program.js'
import { fixtureRun } from './fixture-support.js'
import type { FixtureRun } from './fixture-support.js'

let run: FixtureRun

beforeEach(() => { run = fixtureRun() })
afterEach(() => { run.remove() })

const none: PolicyProbe = { fileExists: () => false, folderHasEntries: () => false }

/** The checks run against the fixture by the real way of running a program: a real process answers `--version` and `auth status --json`. */
const deps = (over: Partial<PreflightDeps> = {}): PreflightDeps => ({
  platform: process.platform,
  env: { HOME: run.dir, PATH: process.env['PATH'], ANTHROPIC_API_KEY: 'sk-ant-secret' },
  home: run.dir,
  user: 'person',
  run: runProgram,
  probe: none,
  cwd: run.workDir,
  candidates: [{ path: run.program.path, kind: 'test-program', leadingArgs: run.program.leadingArgs, ownersUnchecked: true }],
  ...over
})

describe('preflight, with a real process answering', () => {
  it('passes for a native program of a good version signed in with a plan, and says the plan and where the program was', async () => {
    const result = await preflight(deps())
    expect(result).toMatchObject({ ok: true, plan: 'max', program: { pathKind: 'test-program', version: '2.1.296' } })
  })

  it('refuses an API-key login as an auth failure, naming it, and still reports which program it checked', async () => {
    run.configure({ auth: { loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY', apiProvider: 'firstParty' } })
    expect(await preflight(deps())).toMatchObject({ ok: false, code: 'api-key-login', kind: 'auth', program: { version: '2.1.296' } })
  })

  it('refuses a Team account, and a computer that is not signed in', async () => {
    run.configure({ auth: { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'team' } })
    expect(await preflight(deps())).toMatchObject({ ok: false, code: 'organisation-plan', kind: 'auth' })
    run.configure({ auth: { loggedIn: false, authMethod: 'none' } })
    expect(await preflight(deps())).toMatchObject({ ok: false, code: 'not-signed-in', kind: 'auth' })
  })

  it('refuses a version below the floor as a program that cannot be used, before the login is asked', async () => {
    run.configure({ version: '2.0.1', auth: { loggedIn: false, authMethod: 'none' } })
    expect(await preflight(deps())).toMatchObject({ ok: false, code: 'too-old', kind: 'connection' })
  })

  it('refuses a managed policy before the login is asked, as rejected', async () => {
    run.configure({ auth: { loggedIn: false, authMethod: 'none' } })
    const result = await preflight(deps({ probe: { fileExists: () => true, folderHasEntries: () => false } }))
    expect(result).toMatchObject({ ok: false, code: 'managed-policy', kind: 'rejected' })
  })

  it('refuses when no program is found', async () => {
    expect(await preflight(deps({ candidates: [{ path: `${run.dir}/missing`, kind: 'on-path' }] }))).toMatchObject({ ok: false, code: 'not-found', kind: 'connection' })
  })

  it('asks the real disk about a managed policy when no probe is given: a computer without one passes', async () => {
    if (process.platform !== 'linux') return
    expect(await preflight(deps({ probe: diskProbe }))).toMatchObject({ ok: process.env['CI'] === undefined ? expect.any(Boolean) : true })
  })
})
