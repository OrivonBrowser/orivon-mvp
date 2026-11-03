// What the Integrations page says of an installed Account in a few words: where its keys live, from its descriptors.
// A built-in states its own words (`IntegrationEntry.note`).
import type { AccountIntegration, Integration } from '../../contracts/index.js'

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
