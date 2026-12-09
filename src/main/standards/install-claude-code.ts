// Puts the person's own Claude Code into this process as a model connection: the provider and the row appear when the person connected it, the
// sessions it starts end with the browser, and the checks of the program and the login run through the program itself. Called once by
// `install-models.ts`, which shares the call record. Tied to Electron through `app`, the profile folder and the operating system's user.
import { mkdirSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { exposeClaudeCodeForTests, testProgramCandidates } from '../dev/dev-claude-code.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import { publishClaudeCode } from '../registry-claude-code.js'
import type { SubsystemContext } from '../registry.js'
import { childEnvironment } from './claude-code/child-env.js'
import { createClaudeCodeService } from './claude-code/claude-code-service.js'
import type { ClaudeCodeService } from './claude-code/claude-code-service.js'
import { createConnectionFlag } from './claude-code/connection-flag.js'
import { SWEEP_MS } from './claude-code/limits.js'
import { diskProbe } from './claude-code/managed-policy.js'
import { preflight } from './claude-code/preflight.js'
import { runProgram } from './claude-code/run-program.js'
import type { CallLedger } from './model-providers/call-ledger.js'
import { registerModelConditions } from './model-providers/model-conditions.js'
import type { Catalogue } from './model-providers/model-lists.js'
import { createModelHealth } from './model-providers/model-health.js'
import type { ModelPlaces } from './model-providers/model-service.js'
import type { StandardsService } from './standards-service.js'

const userName = (): string => {
  try {
    return userInfo().username
  } catch {
    return ''
  }
}

/**
 * Makes the Claude connection of this process and publishes it. `bind` makes its provider the one that answers for its registry row, and `catalogue` reads the
 * library's limits for the models of the Anthropic service, which bound the models the program lists. Throws when the registry has not started.
 */
export function installClaudeCode (ctx: SubsystemContext, standards: StandardsService, bind: ModelPlaces['bind'], ledger: CallLedger, catalogue: () => Promise<Catalogue>): ClaudeCodeService {
  const integrations = ctx.integrations
  if (integrations === undefined) throw new Error('the registry of integrations has not started')
  const folder = join(ctx.app.getPath('userData'), 'claude-code')
  const idle = join(folder, 'idle')
  mkdirSync(idle, { recursive: true, mode: 0o700 })
  const candidates = testProgramCandidates(process.env)
  const service = createClaudeCodeService({
    places: {
      addProvider: (provider) => { standards.providers.add(provider) },
      removeProvider: (id) => { standards.providers.remove(id) },
      bind,
      seedRows: (rows) => { integrations.seedBuiltIns(rows) },
      retireRows: (ids) => { integrations.retireBuiltIns(ids) }
    },
    ledger,
    health: createModelHealth(Date.now),
    flag: createConnectionFlag(join(ctx.app.getPath('userData'), 'claude-code-connection.json'), ctx.privateSession),
    partiesOf: (context) => standards.router.partiesOf(context),
    now: Date.now,
    check: async () => await preflight({ platform: process.platform, env: process.env, home: homedir(), user: userName(), run: runProgram, probe: diskProbe, cwd: idle, ...(candidates === undefined ? {} : { candidates }) }),
    env: () => childEnvironment(process.env),
    workDir: folder,
    catalogue
  })
  service.start()
  setInterval(() => { void service.sweep().catch((error: unknown) => { console.error('[claude-code] ending idle sessions failed:', error) }) }, SWEEP_MS).unref()
  app.once('will-quit', () => { void service.endAll().catch((error: unknown) => { console.error('[claude-code] ending sessions at quit failed:', error) }) })
  publishClaudeCode(ctx, service)
  registerModelConditions(ownConditionsOf(ctx), service)
  exposeClaudeCodeForTests(service)
  return service
}
