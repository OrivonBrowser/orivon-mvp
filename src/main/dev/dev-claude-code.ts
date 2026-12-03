// Lets an end-to-end spec point the Claude connection at a fixture program instead of the person's own Claude Code, and connect, check and read it
// back from Node code already in the process (Playwright's `evaluate()`). Never wired to a page, an IPC channel or a preload, and compiled out of an
// ordinary build: the same flag and reasoning as ./dev-grant.ts, so an environment variable alone changes nothing in a shipped browser.
// scripts/guards/dev-grant-absent.mjs looks for `__orivonDevClaudeCode` and `ORIVON_TEST_CLAUDE_CODE`.
import type { ClaudeCodeService, ClaudeCodeStatus, ClaudeCodeView, CheckSummary, ConnectResult } from '../standards/claude-code/claude-code-service.js'
import type { ClaudeModelList } from '../standards/claude-code/model-list.js'
import type { ProgramCandidate } from '../standards/claude-code/program-finder.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevClaudeCodeHook {
  connect: () => Promise<ConnectResult>
  disconnect: () => Promise<void>
  check: () => Promise<CheckSummary>
  /** The person asking a spent plan again before the time the page names. */
  resume: () => void
  view: () => ClaudeCodeView
  /** The program's models as the service keeps them, asking the program when none are held. */
  models: () => Promise<ClaudeModelList>
  /** The person's "Detect again": drops what is held and asks the program again. */
  detectAgain: () => Promise<ClaudeModelList>
  status: () => ClaudeCodeStatus | undefined
  /** Ends every session without disconnecting: the browser closing. */
  endAll: () => Promise<void>
}

declare global {
  var __orivonDevClaudeCode: DevClaudeCodeHook | undefined
}

/**
 * The program a test build was told to use, as the only place the finder looks: `ORIVON_TEST_CLAUDE_CODE` holds `{"program": <path>, "args": [<leading
 * arguments>]}`. The program is still judged by its header bytes, its mode and its version, so a fixture is a real native program too; who owns it and the folders it is in is not, since the runtime that stands in for it is wherever the test runner's is. Undefined in any other build.
 */
export function testProgramCandidates (env: NodeJS.ProcessEnv): readonly ProgramCandidate[] | undefined {
  if (!SEAM_ENABLED) return undefined
  const raw = env['ORIVON_TEST_CLAUDE_CODE']
  if (raw === undefined || raw === '') return undefined
  try {
    const parsed = JSON.parse(raw) as { program?: unknown, args?: unknown }
    if (typeof parsed.program !== 'string' || parsed.program === '') return undefined
    const args = Array.isArray(parsed.args) ? parsed.args.filter((arg): arg is string => typeof arg === 'string') : []
    return [{ path: parsed.program, kind: 'test-program', leadingArgs: args, ownersUnchecked: true }]
  } catch {
    return undefined
  }
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeClaudeCodeForTests (service: ClaudeCodeService): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevClaudeCode = {
    connect: async () => await service.connect(),
    disconnect: async () => { await service.disconnect() },
    check: async () => await service.check(),
    resume: () => { service.resume() },
    view: () => service.view(),
    models: async () => await service.models(),
    detectAgain: async () => await service.detectAgain(),
    status: () => service.status(),
    endAll: async () => { await service.endAll() }
  }
}
