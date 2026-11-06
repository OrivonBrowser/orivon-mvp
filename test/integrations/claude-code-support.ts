// What the spec of the Claude connection shares: the fixture program that stands in for the person's Claude Code (never the real one), the environment
// that points a test build at it, the file the fixture reports each start to, and the test build's hook for connecting, checking and reading the connection.
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import type { DevClaudeCodeHook } from '../../src/main/dev/dev-claude-code.js'
import { waitFor } from '../support/smoke-helpers.mjs'

const FIXTURE = fileURLToPath(new URL('./claude-code-fixture.mjs', import.meta.url))

/** What `auth status --json` prints for a person signed in with a Max plan. */
export const MAX_PLAN = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'person@example.test', orgId: 'org-1', orgName: 'Org', subscriptionType: 'max' }
/** What it prints for a person whose Claude Code is signed in with an API key: refused. */
export const API_KEY_LOGIN = { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }

/** One start of the fixture as it wrote it: what it was given and what it could see. */
export interface FixtureStart {
  readonly pid: number
  readonly args: readonly string[]
  readonly envNames: readonly string[]
  readonly cwd: string
  readonly configMode: number
}

export interface FixtureFiles {
  readonly config: string
  readonly record: string
  readonly grandchild: string
  /** The environment of a launch that makes the fixture the only program the browser looks for. */
  readonly env: Record<string, string>
  /** Rewrites what the fixture is, taking effect at its next start. */
  configure: (auth: Record<string, unknown>) => void
  starts: () => FixtureStart[]
  /** Forgets the starts so far, and the program the fixture last started. */
  forget: () => void
}

/** The fixture's files in `dir`, run as `node claude-code-fixture.mjs --fixture-config <file>` whose real flags follow. */
export function fixtureFiles (dir: string): FixtureFiles {
  const config = join(dir, 'fixture.json')
  const record = join(dir, 'starts.jsonl')
  const grandchild = join(dir, 'grandchild.pid')
  const write = (auth: Record<string, unknown>): void => { writeFileSync(config, JSON.stringify({ auth, record, grandchildFile: grandchild })) }
  write(MAX_PLAN)
  appendFileSync(record, '')
  return {
    config,
    record,
    grandchild,
    env: { ORIVON_TEST_CLAUDE_CODE: JSON.stringify({ program: process.execPath, args: [FIXTURE, '--fixture-config', config] }) },
    configure: write,
    starts: () => readFileSync(record, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as FixtureStart),
    forget: () => {
      writeFileSync(record, '')
      rmSync(grandchild, { force: true })
    }
  }
}

export async function claudeHook<T> (app: ElectronApplication, method: keyof DevClaudeCodeHook, ...args: unknown[]): Promise<T> {
  return await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevClaudeCode?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevClaudeCode
    if (found === undefined) throw new Error('the Claude hook is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as T
}

/** Whether a process of this computer is still there. */
export function alive (pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Waits until the process is gone, and says whether it went. */
export async function gone (pid: number, timeoutMs = 15_000): Promise<boolean> {
  return await waitFor(() => !alive(pid), timeoutMs)
}

export const pidOf = (file: string): number => existsSync(file) ? Number(readFileSync(file, 'utf8')) : 0
