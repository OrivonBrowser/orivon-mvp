// The Standard boundary modules Orivon ships. Each is one JSON file in this
// directory, the only home of an official module: a later change edits the
// file and re-pins its hash below, and adds a new module here, never a
// definition in TypeScript.

import type { StandardModule } from '../module-format.js'
import { createStandardRegistry, type StandardRegistry } from '../registry.js'
import account from './account-0-1.json'
import addressList from './address-list-0-1.json'
import boltzNet from './boltz-net-0-1.json'
import btc from './btc-0-1.json'
import btcNet from './btc-net-0-1.json'
import btcPrice from './btc-price-0-1.json'
import cryptoAccess from './crypto-access-0-1.json'
import cryptoRules from './crypto-rules-0-1.json'
import cryptoRules2 from './crypto-rules-0-2.json'
import dataGathering from './data-gathering-0-1.json'
import eth from './eth-0-1.json'
import ethNet from './eth-net-0-1.json'
import ethfs from './ethfs-0-1.json'
import ethPrice from './eth-price-0-1.json'
import facilitator from './facilitator-0-1.json'
import gnosisNet from './gnosis-net-0-1.json'
import hoodiNet from './hoodi-net-0-1.json'
import integrationList from './integration-list-0-1.json'
import ipfs from './ipfs-0-1.json'
import ipfs2 from './ipfs-0-2.json'
import ipfs3 from './ipfs-0-3.json'
import linkPayment from './link-payment-0-1.json'
import llm from './llm-0-1.json'
import names from './names-0-1.json'
import names2 from './names-0-2.json'
import names3 from './names-0-3.json'
import namesOwner from './names-owner-0-1.json'
import namesPay from './names-pay-0-1.json'
import nostr from './nostr-0-1.json'
import password from './password-0-1.json'
import pay from './pay-0-1.json'
import pinning from './pinning-0-1.json'
import protocol from './protocol-0-1.json'
import sepoliaNet from './sepolia-net-0-1.json'
import swarm from './swarm-0-1.json'
import swarm2 from './swarm-0-2.json'
import swarm3 from './swarm-0-3.json'
import swarm4 from './swarm-0-4.json'
import thornodeNet from './thornode-net-0-1.json'
import web3Score from './web3-score-0-1.json'
import webFetch from './web-fetch-0-1.json'
import widgets from './widgets-0-1.json'

/** The official modules as parsed JSON; the registry validates them when it takes them. */
export const OFFICIAL_MODULES: readonly StandardModule[] = [
  web3Score, ipfs, ipfs2, ipfs3, swarm, swarm2, swarm3, swarm4, ethNet, btcNet, btcPrice, ethPrice, names, names2, names3, namesPay, namesOwner, cryptoAccess, dataGathering, nostr,
  eth, btc, password, thornodeNet, boltzNet, integrationList, widgets, account, pay, cryptoRules, cryptoRules2, addressList, facilitator, gnosisNet, llm, webFetch, ethfs, protocol, sepoliaNet, hoodiNet, linkPayment, pinning
] as unknown as readonly StandardModule[]

/** SHA-256 of each module's canonical JSON (`canonicalJson`), by code. A test recomputes them; an edit to a file re-pins its line. */
export const OFFICIAL_MODULE_SHA256: Readonly<Record<string, string>> = {
  ACCOUNT_0_1: 'b45f4f3647d4b619ba71ed2994b468ebb8d8ae01d14a2c8b93c2cb3ae61d1b7f',
  ADDRESS_LIST_0_1: 'be0f548b4c979afd12c9118fe958cd59311f2a3954dc8d2f3c1574637b308576',
  BOLTZ_NET_0_1: '49f9259fb690696e255c55e19ad5540bebc443c233fa21b628079f14ff644b2f',
  BTC_0_1: '6db4e2dcf1ac77a09c1249a85b85648deb4ea967b571fdeba8631c0484f125ac',
  BTC_NET_0_1: 'bc7fab3a240cc058c643bf6e3fd8ff2d8f7a63477178c8d9ded20d8f6caf55f5',
  BTC_PRICE_0_1: '182facd0b0ee892873305618a5ff6d414cc4d4d94d29c889c3197a3f0ea05b5e',
  CRYPTO_ACCESS_0_1: 'e816705bc4253bdf8b443ead3dde5efbe1d12bc7e329bffab865eecf791336ae',
  CRYPTO_RULES_0_1: '50572a143565deae21903cc5b0dbf1b83dfad36ffc85f1e9fd533deb94198982',
  CRYPTO_RULES_0_2: '0b88ad85c68d3e49ab73d034828ac0aa74d42fcc862e357d9fd41861b9e0d14c',
  DATA_GATHERING_0_1: '5e15dd8a77a39b7dde3182a1498011da0186aa802a6c22d5cd28a61f01a5c48d',
  ETH_0_1: 'c77b372c6e50381edf893612dcf9837ea1f597a4f2efc18abf5bdd743d454ac0',
  ETH_NET_0_1: '5d436926f9382eedbc39b22161702606018bc1bddd4fbef2b5c6bd78c32a2d12',
  ETH_PRICE_0_1: 'e7430d8e7d4fbb2697859718f3942bf422166ee45727af92dcbc6e4aa3c55c01',
  ETHFS_0_1: '1da28d8f340b2907babd193e37efb96ff729ee478748fa8e6e9dee6adbcff059',
  FACILITATOR_0_1: '76241ec10abb08e438e0cd58b977175b87ede446eb20a65a7da45f2ae3870809',
  GNOSIS_NET_0_1: '3beeca6945aa35732dc6604139b0cb21d7b0593ed8ae665f2b004a3c1bc03d73',
  HOODI_NET_0_1: 'b88636819423c30482a4b7ad0a33912c0dd724ff33148fa396f071862d18c7bc',
  INTEGRATION_LIST_0_1: 'e32ac8fdd86aa2006595e50e65c84e9f162245c51c429d58b77c69898fb2d036',
  IPFS_0_1: '5d3b447ce23339129229ef522ad71d2366f749ca1bbd115a8c0116b9e6b39855',
  IPFS_0_2: '1c5c5a71aed12286ae76b9d7e67b5e8f45ab54f5070566884ff6a6e255a5aaad',
  IPFS_0_3: '61d870fbb8582eb04b543b9ba772219d5224a62713b489f160e60ecd162e7d41',
  LINK_PAYMENT_0_1: 'e2e14a4d06e8f6e8e998f909095f10d4215ce91627154ecae0a0deb03616fe11',
  LLM_0_1: '96429512803b21e70962b910f652891f227c7b53f83d5b24078858c65ade2eb1',
  NAMES_0_1: 'b8831a83eebad06cef5fa828ef504c31009e8d9a9b3055f0387d25085a3e1d31',
  NAMES_0_2: '3a8444ef4ead0d22243dc3a93b83e486a01dd15af4a0c613ac6ad05df828f3f6',
  NAMES_0_3: 'a395340ed5f49546b223e48448cba3c3523ef8cf8ef9a975d20c8670bc207ed4',
  NAMES_OWNER_0_1: 'ae57600a0755cfc95e94c9917264650d827b4c34adbe9e8537c43d6360c26242',
  NAMES_PAY_0_1: 'd3fd51898599f00232b2a00fc3bc88110dffcd47b81e9e7c359c4f616e0e2f2d',
  NOSTR_0_1: '8490e2f8d7eb683506dc30f6113caecb9554a5f791decd0deaaae8cd5914c7d8',
  PASSWORD_0_1: '2de0df5c482f296db77192b800c81a30808bcf34b9389f8d95ec2f4675488272',
  PAY_0_1: '52b59003f7961d490c9454843db0e54b38f897408c65efd263622e89ec820f5f',
  PINNING_0_1: '549496fe880bb6805984b1dd68d085e83ef7c1106787a0621421fedc1d4c3b8b',
  PROTOCOL_0_1: '8bc48e86b819a1cb01ffe592711bf0fee713ac236b70f1b1693c91e0d9d9d61d',
  SEPOLIA_NET_0_1: 'e8a2723088d08a3ec921a835e254c1802ca5d87c594b7414e20d7a9ed636f8e6',
  SWARM_0_1: '4810f8b8db176c0928cc59eae398c7df98aa1234404f1986a1227eb9380cb99b',
  SWARM_0_2: 'a2c879193918838c2f3285a6b8704aec4f93e1864c80454194b88bf6c393d5dd',
  SWARM_0_3: '098329931dcc8e1a4562cccef3c38315003e285c96d6f6333c1ed8c53b3937cd',
  SWARM_0_4: '0d0c749300b6934c076e2016b53421e65a8c668ecc901b5b62e516b2ab233292',
  THORNODE_NET_0_1: '8c4957542acb0fbf980c94ca192298e0e12126635e548cfeecfcaff526cf08fa',
  WEB3_SCORE_0_1: 'c03a756772eaaf1b0894bb95a6bc2b63e3de4be91f3c6264005e3e25b8260f9f',
  WEB_FETCH_0_1: '7d9c91cf384dec906a33a0d2c88c99ba1b82398f4500cb541a9b7c7c88fe3dfd',
  WIDGETS_0_1: '134267e2123e879cd71798d5ec79b5bb5f658a86155d52152ac240a7fa325aed'
}

/** A registry holding the official modules; throws when one does not validate. */
export function createOfficialRegistry (): StandardRegistry {
  return createStandardRegistry(OFFICIAL_MODULES)
}
