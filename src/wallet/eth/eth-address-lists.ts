// The Ethereum Address lists the browser ships. A list is a path template and nothing more; the triage fills in the
// index, the Account gives the public key and the Crypto spells the address (EIP-55).
import type { DerivationListInfo } from '../address-list.js'
import { ETH_CODE } from './eth-crypto.js'

export const ETH_METAMASK_LIST: DerivationListInfo = {
  id: 'builtin:eth-metamask', code: ETH_CODE, label: 'Ethereum (MetaMask path)', kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/0/{i}'
}

export const ETH_LEDGER_LIVE_LIST: DerivationListInfo = {
  id: 'builtin:eth-ledger-live', code: ETH_CODE, label: 'Ledger Live path', kind: 'derivation', pathTemplate: 'm/44\'/60\'/{i}\'/0/0'
}

export const ETH_LEGACY_LIST: DerivationListInfo = {
  id: 'builtin:eth-legacy', code: ETH_CODE, label: 'Legacy path', kind: 'derivation', pathTemplate: 'm/44\'/60\'/0\'/{i}'
}

/** The lists in the order the person sees them; the first is the default for a new site. */
export const ETH_ADDRESS_LISTS: readonly DerivationListInfo[] = [ETH_METAMASK_LIST, ETH_LEDGER_LIVE_LIST, ETH_LEGACY_LIST]
