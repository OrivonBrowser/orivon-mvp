// Wires the built-in agent's first-run question to the shell: the question is drawn in the window whose panel is opening. Tied to Electron.
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { StandardsRead } from '../integrations/planned-uses.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { createFirstRunGrants } from './first-run.js'
import type { FirstRun } from './first-run.js'

export interface BuiltInGrantsDeps {
  readonly integrations: Pick<IntegrationsService, 'grants'>
  readonly use: Pick<BrokerUseMethods, 'grantPrincipal' | 'forgetPrincipal'>
  readonly standards: StandardsRead
}

export function builtInGrants (deps: BuiltInGrantsDeps): { readonly ensureGrants: (window: ShellWindow) => Promise<FirstRun> } {
  const grants = createFirstRunGrants({ ...deps, now: () => Date.now(), log: (message) => { console.warn(message) } })
  return { ensureGrants: async (window) => await grants.ensure(async (spec) => await askQuestion({ window }, spec)) }
}
