// Starts the integrations' verdicts over the running registry and the score providers, and lets a report read them.
// Electron-free: `startInternalPages` hands in the registry, the providers and what a change redraws.
import type { MixedScoreClient } from '../browsing/mixed-score-client.js'
import { setIntegrationScoreReader } from '../diagnostics/integration-score-hook.js'
import { createIntegrationVerdicts } from './integration-verdicts.js'
import type { IntegrationVerdicts } from './integration-verdicts.js'
import type { IntegrationsService } from './integrations-service.js'

export function startIntegrationVerdicts (integrations: Pick<IntegrationsService, 'entries' | 'grants'>, scores: Pick<MixedScoreClient, 'integrationFor' | 'integrationKnown' | 'integrationWarnings'>, onChange: () => void): IntegrationVerdicts {
  const verdicts = createIntegrationVerdicts({ scores, entries: () => integrations.entries(), grantOf: (principal) => integrations.grants.get(principal), onChange })
  setIntegrationScoreReader(() => verdicts.readings())
  return verdicts
}
