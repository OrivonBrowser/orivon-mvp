import type { AccountDescriptor, Integration, IntegrationType } from '../../contracts/index.js'
import { add } from '../../integrations/registry-edit.js'
import type { NewBuiltIn, NewInstalled } from '../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { ModuleKind } from '../../standards/module-format.js'
import type { AccountSummary } from '../account.js'
import type { AddressListInfo } from '../address-list.js'
import type { CryptoRequires } from '../crypto.js'
import type { AccountOffer, CryptoOffer, TriageSources } from '../triage.js'

export const ETH = 'ETH_0_1'
export const BTC = 'BTC_0_1'
export const NOSTR = 'NOSTR_0_1'

export const ECDSA = 'secp256k1-ecdsa'
export const SCHNORR = 'secp256k1-schnorr'

export const ETH_REQUIRES: CryptoRequires = { scheme: ECDSA, capabilities: ['sign'], keyList: ['m/44\'/60\'/{*}'] }
export const BTC_REQUIRES: CryptoRequires = { scheme: ECDSA, capabilities: ['sign'], keyList: ['m/84\'/{*}', 'm/86\'/{*}'] }
export const NOSTR_REQUIRES: CryptoRequires = { scheme: SCHNORR, capabilities: ['sign', 'nip44-v2'], keyList: ['m/44\'/1237\'/{*}'] }

export const descriptor = (scheme: string, keyList: readonly string[], extra: Partial<AccountDescriptor['key']> = {}, capabilities: readonly string[] = ['sign']): AccountDescriptor => ({
  algorithm: { mode: 'asymmetric', scheme, capabilities },
  key: { keyList, held: 'here', ...extra },
  context: { maxPayloadSize: 65536 }
})

export const KINDS: TriageSources['kinds'] = { NOSTR_NET_0_1: 'network-node', IPFS_0_1: 'network-node', BTC_PRICE_0_1: 'network-node', 'CUSTODY_0_1@custody.example': 'network-node', BTC_NET_0_1_READONLY: 'network-node', ETH_0_1: 'crypto', 'X_NET_0_1@x.example': 'crypto' }
export const kindOf = (code: string): ModuleKind | undefined => Object.hasOwn(KINDS, code) ? KINDS[code] : undefined

export const MNEMONIC = [descriptor(ECDSA, ['m/{*}']), descriptor(SCHNORR, ['m/{*}'], {}, ['sign', 'nip44-v2'])]
export const LEDGER = [descriptor(ECDSA, ['m/44\'/60\'/{0-*}\'/0/0'], { held: 'device' })]
export const VAULT: AccountDescriptor[] = [{ algorithm: { mode: 'symmetric', scheme: 'os-keyring', capabilities: ['password-entry'] }, key: { keyList: [], held: 'here' }, context: { maxPayloadSize: 4096 } }]

export function summary (id: string, extra: Partial<AccountSummary> = {}): AccountSummary {
  return { id, providerOrigin: 'builtin', type: 'mnemonic', label: id, createdAt: 1, backedUp: true, state: 'ready', ...extra }
}

export const builtInRow = (name: string, type: IntegrationType, key: string): NewBuiltIn => ({ builtIn: true, id: `builtin:${name}`, type, key, name, installedAt: 1 })

export function installedRow (declaration: Integration, key: string, origin = 'https://site.example'): NewInstalled {
  return { builtIn: false, origin, declaration, declarationHash: 'a'.repeat(64), key, installedAt: 2 }
}

export function registryOf (...rows: Array<NewBuiltIn | NewInstalled>): readonly IntegrationEntry[] {
  return rows.reduce<readonly IntegrationEntry[]>((entries, row) => {
    const edit = add(entries, row)
    if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
    return edit.entries
  }, [])
}

export const list = (id: string, code: string, pathTemplate: string, extra: Partial<AddressListInfo> = {}): AddressListInfo => ({ id: `builtin:${id}`, code, label: id, kind: 'derivation', pathTemplate, ...extra } as AddressListInfo)

export const METAMASK = list('eth-metamask', ETH, 'm/44\'/60\'/0\'/0/{i}')
export const LEDGER_LIVE = list('eth-ledger-live', ETH, 'm/44\'/60\'/{i}\'/0/0')
export const LEGACY = list('eth-legacy', ETH, 'm/44\'/60\'/0\'/{i}')
export const BIP84 = list('btc-bip84', BTC, 'm/84\'/0\'/0\'/0/{i}', { format: 'p2wpkh' })
export const BIP86 = list('btc-bip86', BTC, 'm/86\'/0\'/0\'/0/{i}', { format: 'p2tr' })
export const NIP06 = list('nostr-nip06', NOSTR, 'm/44\'/1237\'/{i}\'/0/0')

export function accountOffer (id: string, descriptors: readonly AccountDescriptor[], entryId = 'builtin:mnemonic', extra: Partial<AccountSummary> = {}): AccountOffer {
  return { entryId, summary: summary(id, extra), descriptors }
}

/** The registry of a fresh profile: the three Cryptos, six lists (the first of each code the default) and one mnemonic Account. */
export function freshSources (overrides: Partial<TriageSources> = {}): TriageSources {
  const rows = [
    builtInRow('mnemonic', 'account', 'account'),
    builtInRow('eth', 'crypto', ETH), builtInRow('btc', 'crypto', BTC), builtInRow('nostr', 'crypto', NOSTR),
    ...[METAMASK, LEDGER_LIVE, BIP84, BIP86, NIP06].map((info) => builtInRow(info.id.replace('builtin:', ''), 'address-list', info.code))
  ]
  const cryptos: CryptoOffer[] = [
    { id: 'builtin:eth', code: ETH, requires: ETH_REQUIRES },
    { id: 'builtin:btc', code: BTC, requires: BTC_REQUIRES },
    { id: 'builtin:nostr', code: NOSTR, requires: NOSTR_REQUIRES }
  ]
  return {
    entries: registryOf(...rows),
    cryptos,
    lists: [METAMASK, LEDGER_LIVE, BIP84, BIP86, NIP06],
    accounts: [accountOffer('main', MNEMONIC)],
    kinds: KINDS,
    ...overrides
  }
}
