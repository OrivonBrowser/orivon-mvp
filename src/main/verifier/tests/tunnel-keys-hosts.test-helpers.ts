import type { IntegrationEntry } from '../../../integrations/registry-model.js'

/** An installed tunnel's row, as far as the host's names read it. */
export const createIntegrationsEntry = (principal: string, name: string): IntegrationEntry => ({ type: 'tunnel', principal, name }) as unknown as IntegrationEntry
