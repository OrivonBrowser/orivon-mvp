// The switch of an installed extension's row, as the Integrations request that switches a row asks it: the extension's own switch is the truth, and the row follows it through the extension's
// entries. Durable: it reaches the extension only through the function the domain is given.
import type { EntryState } from '../../integrations/registry-model.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'

/** Switches the extension `id` for the person: refused while no extension can be switched here (no function, a private window), and for an asking row, which an extension has none of. */
export async function switchExtension (service: Pick<IntegrationsService, 'privateSession'>, extensions: { readonly setEnabled: (id: string, on: boolean) => Promise<void> } | undefined, id: string, state: EntryState): Promise<DomainReply> {
  if (state === 'ask') return { ok: false, reason: 'wrong-state' }
  if (service.privateSession) return { ok: false, reason: 'private-session' }
  if (extensions === undefined) return { ok: false, reason: 'unavailable' }
  try {
    await extensions.setEnabled(id, state === 'on')
  } catch (error) {
    console.warn(`[integrations] the extension ${id} could not be switched: ${String(error)}`)
    return { ok: false, reason: 'not-saved' }
  }
  return { ok: true }
}
