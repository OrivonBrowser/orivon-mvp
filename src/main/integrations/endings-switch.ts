// One state for several endings of a name resolver: the switch of its own page covers every ending it serves, and a registrar's are well over a hundred, so they are one change of
// the registry, saved once. All of them change or none does.
import { MAX_NAMESPACES } from '../../loader/manifest/integration-values.js'
import { setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { inStepRefusal } from './in-step-rows.js'
import type { DomainReply } from './integrations-domain.js'
import type { IntegrationsService } from './integrations-service.js'
import { MAX_ID_LENGTH, MAX_KEY_LENGTH, isState, isText } from './request-fields.js'
import type { Request } from './request-fields.js'

const INVALID: DomainReply = { ok: false, reason: 'invalid-request' }
const TURNED_OFF: DomainReply = { ok: false, reason: 'turned-off' }

/**
 * Answers `setState` for the rows `keys` of the resolver `id`, a request from a document. `turnedOff` says whether Orivon turned a row off, which the person cannot turn on;
 * `change` makes the one change and answers as every command of the page does.
 */
export function endingsSwitched (service: Pick<IntegrationsService, 'entries' | 'inStep'>, request: Request, turnedOff: (row: IntegrationEntry) => boolean, change: (edit: (entries: readonly IntegrationEntry[]) => RegistryEdit) => DomainReply): DomainReply {
  const { id, keys, state } = request
  if (!isText(id, MAX_ID_LENGTH) || !isState(state) || !Array.isArray(keys) || keys.length === 0 || keys.length > MAX_NAMESPACES || !keys.every((key): key is string => isText(key, MAX_KEY_LENGTH))) return INVALID
  const held = service.entries()
  for (const key of keys) {
    const row = findEntry(held, { id, key })
    if (row === undefined) return { ok: false, reason: 'unknown-entry' }
    if (row.type !== 'name-resolution') return INVALID
    const follows = service.inStep.wordsOf(row)
    if (follows !== undefined) return { ok: false, reason: 'in-step', detail: inStepRefusal(follows) }
    if (state !== 'off' && turnedOff(row)) return TURNED_OFF
  }
  return change((entries) => keys.reduce<RegistryEdit>((edit, key) => edit.ok ? setState(edit.entries, { id, key }, state) : edit, { ok: true, entries }))
}
