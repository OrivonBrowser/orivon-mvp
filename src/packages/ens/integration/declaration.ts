// How the ENS package declares its resolver: one `name-resolution` integration in the manifest of a site, as any site that resolves a namespace declares itself. The browser reads
// the declaration as it reads every other, and the files come from the build instead of the network. Imported by the manifest (`../manifest.ts`) and by the page (which
// provides the code the declaration lists).
import type { NameCallContract, NameResolutionIntegration } from '../../../contracts/index.js'

/** The package, as its manifest names it. */
export const ENS_PACKAGE = 'orivon.ens'
export const ENS_VERSION = '1.0.0'
export const ENS_TITLE = 'ENS'
export const ENS_SUMMARY = 'Turns .eth names into the records that say where a site is, the account a name is paid to and the one that controls it.'

export const ENS_DECLARATION_ID = 'ens'
/** What the person reads for the resolver, on its row. */
export const ENS_NAME = "Orivon's ENS resolver"
export const ENS_NAMESPACE = '.eth'
/** The one script the Worker runs: the path it is served at, and the declaration's `entry`. */
export const ENS_SCRIPT_PATH = '/host.js'
export const ENS_ENTRY = 'host.js'
export const ENS_ICON = 'icon.svg'

/** The names codes the script answers, and the one Ethereum code it reads with: the resolver only reads, so it holds no key, no signing and no broadcast. */
export const NAMES_CODES = ['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'] as const
export const ETHEREUM_CODE = 'ETH_NET_0_1_READONLY'

/** The web hosts that serve `.eth` names as web addresses. */
export const ENS_GATEWAYS = [{ host: 'eth.limo', namespace: ENS_NAMESPACE }, { host: 'eth.link', namespace: ENS_NAMESPACE }] as const

/**
 * The three ENS public resolvers a name change is signed at, each with the hash of its code (the browser compares the code at the address against it at install and at every sheet,
 * and the walk of the code proves each contains no delegation to another contract). One setter and one read are declared for each: the ones each resolver's code holds. `multicall`
 * is declared by none, which the browser refuses for any declaration. They only describe the call, so that the sheet words a change of a record made by whoever asks (the record page of
 * this package): this resolver signs and sends nothing.
 */
const PUBLIC_RESOLVERS = [
  { address: '0xf29100983e058b709f3d539b0c765937b804ac15', codeHash: '0x186d03e26f6e0224269c8f7f13a6334d625f1b83812db2045ac7de4f292e9336' },
  { address: '0x231b0ee14048e9dccd1d247744d114a4eb5e8e63', codeHash: '0x19257636fde18e27704b400659de2cbaab55488586c18cd5b6d67f6417c8c19a' },
  { address: '0x4976fb03c32e5b8cfe2b6ccb31c09ba78ebaba41', codeHash: '0x0370d116c18db61a2f90643faa12e3ae22a0b7d518ce868fe3f85e2f0d299fe5' }
] as const

export const ENS_CONTRACTS: readonly NameCallContract[] = PUBLIC_RESOLVERS.map(({ address, codeHash }) => ({
  chainId: 1,
  address,
  codeHash,
  namespace: ENS_NAMESPACE,
  functions: [{
    signature: 'setContenthash(bytes32,bytes)',
    shape: 'set-record',
    args: [{ role: 'name', as: 'namehash' }, { role: 'value', as: 'contenthash' }],
    now: { signature: 'contenthash(bytes32)', args: ['name'], returns: 'contenthash' }
  }]
}))

export const ENS_DECLARATION: NameResolutionIntegration = {
  type: 'name-resolution',
  id: ENS_DECLARATION_ID,
  name: ENS_NAME,
  hosting: 'worker',
  entry: ENS_ENTRY,
  icon: ENS_ICON,
  namespaces: [ENS_NAMESPACE],
  codes: [...NAMES_CODES],
  uses: [
    { code: ETHEREUM_CODE, why: 'Reads ENS from Ethereum, through your Ethereum nodes: the records of a name, the account it is paid to and the account that controls it.' }
  ],
  gateways: ENS_GATEWAYS,
  contracts: ENS_CONTRACTS
}
