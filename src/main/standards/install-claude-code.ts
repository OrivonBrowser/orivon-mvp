// Puts the person's own Claude Code into this process as a model connection: the provider and the row appear when the person connected it, the
// sessions it starts end with the browser, and the checks of the program and the login run through the program itself. It keeps the record of the calls
// made through it (`model-calls.json`), which Clear browsing data and a Delete of a site forget. Called once by `install-standards.ts`, before the registry
// is put in charge of the order. Tied to Electron through `app`, the profile folder and the operating system's user.
import { mkdirSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'
import { exposeClaudeCodeForTests, testProgramCandidates } from '../dev/dev-claude-code.js'
import { exposeModelsForTests } from '../dev/dev-models.js'
import { setModelCallsReader, setModelReader } from '../diagnostics/model-hook.js'
import { CLAUDE_CODE_KIND } from '../diagnostics/agent-model-calls.js'
import { ownConditionsOf } from '../integrations/own-conditions.js'
import { publishModelCalls } from '../registry-models.js'
import { publishClaudeCode } from '../registry-claude-code.js'
import type { SubsystemContext } from '../registry.js'
import { agentModelCalls } from './agent-calls.js'
import { libraryCatalogue } from './claude-code/model-catalogue.js'
import { childEnvironment } from './claude-code/child-env.js'
import { createClaudeCodeService } from './claude-code/claude-code-service.js'
import type { ClaudeCodeService } from './claude-code/claude-code-service.js'
import { createConnectionFlag } from './claude-code/connection-flag.js'
import { CLAUDE_CODE_ID, SWEEP_MS } from './claude-code/limits.js'
import { diskProbe } from './claude-code/managed-policy.js'
import { preflight } from './claude-code/preflight.js'
import { runProgram } from './claude-code/run-program.js'
import { createCallLedger, ledgerAgeBound } from './model-providers/call-ledger.js'
import { ledgerFile } from './model-providers/ledger-file.js'
import { registerModelConditions } from './model-providers/model-conditions.js'
import { createModelHealth } from './model-providers/model-health.js'
import type { ModelPlaces } from './model-providers/rows.js'
import { modelReadings } from './model-readings.js'
import { modelGroupOf } from './models-view.js'
import type { StandardsService } from './standards-service.js'

const userName = (): string => {
  try {
    return userInfo().username
  } catch {
    return ''
  }
}

/** How long the person's history is kept (the setting's own words) and when the choice changes: the call record is kept no longer than that. */
export interface HistoryRetention { readonly days: () => string, readonly onChange: (listener: () => void) => void }

/** Makes the Claude connection of this process and publishes it. `bind` makes its provider the one that answers for its registry row. Throws when the registry has not started. */
export function installClaudeCode (ctx: SubsystemContext, standards: StandardsService, bind: ModelPlaces['bind'], historyRetention: HistoryRetention): ClaudeCodeService {
  const integrations = ctx.integrations
  if (integrations === undefined) throw new Error('the registry of integrations has not started')
  const ledger = createCallLedger({ now: Date.now, maxAgeMs: () => ledgerAgeBound(historyRetention.days()), storage: ledgerFile(join(ctx.app.getPath('userData'), 'model-calls.json')), privateSession: ctx.privateSession })
  historyRetention.onChange(() => { ledger.retentionChanged() })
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
    catalogue: libraryCatalogue
  })
  service.start()
  setInterval(() => { void service.sweep().catch((error: unknown) => { console.error('[claude-code] ending idle sessions failed:', error) }) }, SWEEP_MS).unref()
  app.once('will-quit', () => { void service.endAll().catch((error: unknown) => { console.error('[claude-code] ending sessions at quit failed:', error) }) })
  publishClaudeCode(ctx, service)
  registerModelConditions(ownConditionsOf(ctx), service)
  publishModelCalls(ctx, { forgetCalls: (from, to) => { ledger.forgetBetween(from, to) }, forgetCallsOf: (origin) => { ledger.forgetSite(origin) }, onActivity: (listener) => ledger.onChange(listener) })
  setModelReader(() => modelReadings({ claude: service.status(), group: modelGroupOf(integrations.entries()) }))
  // The agents' model calls through it are read from the record when a report asks, by the kind of connection that answered.
  setModelCallsReader((callers) => agentModelCalls(ledger.entries(), callers, (id) => id === CLAUDE_CODE_ID ? CLAUDE_CODE_KIND : undefined))
  exposeClaudeCodeForTests(service)
  exposeModelsForTests(() => ledger.entries())
  return service
}
