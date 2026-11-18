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
  readonly instructionsFile: string | null
  readonly instructions: string | null
}

/** One user turn the fixture read: its text as it arrived, whether it began with a slash (a command, for the real program), and the pictures it held (only when it held any). */
export interface FixtureTurn {
  readonly pid: number
  readonly text: string
  readonly command: boolean
  readonly pictures?: ReadonlyArray<{ readonly mediaType: string, readonly bytes: number }>
}

/** One start of the fixture as the program that is asked which models it offers: the flags it was given, the names of its environment, the folder it ran in. */
export interface FixtureAsk {
  readonly pid: number
  readonly args: readonly string[]
  readonly envNames: readonly string[]
  readonly cwd: string
}

/** What the program answered when it was asked which models it offers, as the real one was recorded giving them: fourteen, one of them `default`. */
export const RECORDED_MODELS: unknown[] = (JSON.parse(readFileSync(fileURLToPath(new URL('./claude-code-models-answer.json', import.meta.url)), 'utf8')) as { response: { response: { models: unknown[] } } }).response.response.models

export interface FixtureFiles {
  readonly config: string
  readonly record: string
  /** Where the fixture records each time it is asked which models it offers. */
  readonly asksFile: string
  readonly turnsFile: string
  readonly grandchild: string
  /** The environment of a launch that makes the fixture the only program the browser looks for. */
  readonly env: Record<string, string>
  /** Rewrites what the fixture is, taking effect at its next start; `more` is what else it is told (`slashCommands`, `skills`). */
  configure: (auth: Record<string, unknown>, more?: Record<string, unknown>) => void
  starts: () => FixtureStart[]
  asks: () => FixtureAsk[]
  turns: () => FixtureTurn[]
  /** Forgets the starts so far, and the program the fixture last started. */
  forget: () => void
}

/** The fixture's files in `dir`, run as `node claude-code-fixture.mjs --fixture-config <file>` whose real flags follow. */
export function fixtureFiles (dir: string): FixtureFiles {
  const config = join(dir, 'fixture.json')
  const record = join(dir, 'starts.jsonl')
  const turnsFile = join(dir, 'turns.jsonl')
  const grandchild = join(dir, 'grandchild.pid')
  const asksFile = join(dir, 'asks.jsonl')
  const write = (auth: Record<string, unknown>, more: Record<string, unknown> = {}): void => { writeFileSync(config, JSON.stringify({ auth, record, turns: turnsFile, grandchildFile: grandchild, asks: asksFile, ...more })) }
  write(MAX_PLAN)
  appendFileSync(record, '')
  appendFileSync(turnsFile, '')
  appendFileSync(asksFile, '')
  return {
    config,
    record,
    asksFile,
    turnsFile,
    grandchild,
    env: { ORIVON_TEST_CLAUDE_CODE: JSON.stringify({ program: process.execPath, args: [FIXTURE, '--fixture-config', config] }) },
    configure: write,
    starts: () => readFileSync(record, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as FixtureStart),
    asks: () => readFileSync(asksFile, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as FixtureAsk),
    turns: () => readFileSync(turnsFile, 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as FixtureTurn),
    forget: () => {
      writeFileSync(asksFile, '')
      writeFileSync(record, '')
      writeFileSync(turnsFile, '')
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
