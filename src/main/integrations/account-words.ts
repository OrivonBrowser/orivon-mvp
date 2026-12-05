// What the Integrations page says of an installed Account or Address list in a few words: where an Account's keys live, from its descriptors, and
// the path a list derives along, from what its install pinned. A built-in states its own words (`IntegrationEntry.note`).
import type { AccountIntegration, Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { templateOfPin } from '../../wallet/address-list.js'

const WORDS_BY_PLACE: Readonly<Record<AccountIntegration['descriptors'][number]['key']['held'], string>> = {
  here: 'Keys on this computer',
  device: 'Hardware device',
  elsewhere: 'Keys held elsewhere'
}

/** The distinct places the descriptors of an Account keep keys, in the order listed; undefined for anything else. */
export function accountKeyWords (declaration: Integration | undefined): string | undefined {
  if (declaration?.type !== 'account' || declaration.descriptors.length === 0) return undefined
  return [...new Set(declaration.descriptors.map((descriptor) => WORDS_BY_PLACE[descriptor.key.held]))].join(', ')
}

/** The path an installed Address list derives along, as its row reads it (`m/44'/60'/0'/0/{i}` is `m/44'/60'/0'/0/i`): the template its install pinned for the code of the row. Undefined for any other row, and for a list that only shows addresses. */
export function listPathWords (entry: Pick<IntegrationEntry, 'type' | 'key' | 'builtIn'>, grantOf: () => Pick<IntegrationGrant, 'listPins'> | undefined): string | undefined {
  if (entry.builtIn || entry.type !== 'address-list') return undefined
  return templateOfPin(grantOf()?.listPins?.[entry.key] ?? '')?.replaceAll('{i}', 'i')
}
