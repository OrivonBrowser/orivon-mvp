// Whether Orivon has turned a row off. Every place that refuses to use a row for that reason asks here, so the install's question about
// replacing an AI agent and the Integrations page's give the same answer: the revocation list's reason, or the one a test build's hook
// marked. No Electron.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { devTurnedOffOf } from '../dev/dev-integrations.js'
import type { IntegrationsService } from './integrations-service.js'

/** Why Orivon turned `entry` off, or undefined when it did not. */
export function turnedOffReason (integrations: Pick<IntegrationsService, 'revocationOf'>, entry: IntegrationEntry): string | undefined {
  return integrations.revocationOf(entry) ?? devTurnedOffOf(entry)
}

/** Whether Orivon turned `entry` off. */
export function isTurnedOff (integrations: Pick<IntegrationsService, 'revocationOf'>, entry: IntegrationEntry): boolean {
  return turnedOffReason(integrations, entry) !== undefined
}
