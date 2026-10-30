// The Standard boundary modules Orivon ships. Each is one JSON file in this
// directory, the only home of an official module: a later change edits the
// file and re-pins its hash below, and adds a new module here, never a
// definition in TypeScript.

import type { StandardModule } from '../module-format.js'
import { createStandardRegistry, type StandardRegistry } from '../registry.js'
import btcNet from './btc-net-0-1.json'
import btcPrice from './btc-price-0-1.json'
import cryptoAccess from './crypto-access-0-1.json'
import dataGathering from './data-gathering-0-1.json'
import eth from './eth-0-1.json'
import ethNet from './eth-net-0-1.json'
import ethPrice from './eth-price-0-1.json'
import integrationList from './integration-list-0-1.json'
import ipfs from './ipfs-0-1.json'
import names from './names-0-1.json'
import nostr from './nostr-0-1.json'
import swarm from './swarm-0-1.json'
import web3Score from './web3-score-0-1.json'

/** The official modules as parsed JSON; the registry validates them when it takes them. */
export const OFFICIAL_MODULES: readonly StandardModule[] = [
  web3Score, ipfs, swarm, ethNet, btcNet, btcPrice, ethPrice, names, cryptoAccess, dataGathering, nostr,
  eth, integrationList
] as unknown as readonly StandardModule[]

/** SHA-256 of each module's canonical JSON (`canonicalJson`), by code. A test recomputes them; an edit to a file re-pins its line. */
export const OFFICIAL_MODULE_SHA256: Readonly<Record<string, string>> = {
  BTC_NET_0_1: '7860496002d5ace4c48aef623f5d1089d3109d0844b5e09c00166f731bb8cdf4',
  BTC_PRICE_0_1: '97fbea72a3835f900fd7f8eb03c616af8d0bca840743b0c40f2015cd252f0682',
  CRYPTO_ACCESS_0_1: 'e816705bc4253bdf8b443ead3dde5efbe1d12bc7e329bffab865eecf791336ae',
  DATA_GATHERING_0_1: '72e1f263fd22a6ad4e6eac0e3536bcd8df11022183f8b44a5ef25ed07a10dd26',
  ETH_0_1: '0d7dc2e26f6d30efb01ef4a2549da6901fe6d2dcc0a329967637b748a97f3bc4',
  ETH_NET_0_1: '12e95343454a5e6a1752d1b31dc4cc33f13611819f607bcf8b19335afd928322',
  ETH_PRICE_0_1: '9287ede28ebae3abb6a0f65961ab76c48b6b6bceb92bc89c94a4b8b226edeb76',
  INTEGRATION_LIST_0_1: 'e32ac8fdd86aa2006595e50e65c84e9f162245c51c429d58b77c69898fb2d036',
  IPFS_0_1: '1d59aa7bb074f406e3419157e58db5be6fa5d9181fe8bd7703554ab1b5ca12d5',
  NAMES_0_1: 'af1cf7e2a5ef9fe03bb61eadff3a25d396cd58ef91ad83df76704fe69d514d05',
  NOSTR_0_1: '3e6959a1ffd665b0e63ce96455b0ab3bd864bce7b8fd281a6a629fd87da77eb9',
  SWARM_0_1: '9d188c5d16d02cf360ab14f36eda4a1a95bd807e4e81af65bb5801ef1078de20',
  WEB3_SCORE_0_1: 'c03a756772eaaf1b0894bb95a6bc2b63e3de4be91f3c6264005e3e25b8260f9f'
}

/** A registry holding the official modules; throws when one does not validate. */
export function createOfficialRegistry (): StandardRegistry {
  return createStandardRegistry(OFFICIAL_MODULES)
}
