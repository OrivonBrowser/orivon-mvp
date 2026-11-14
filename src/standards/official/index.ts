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
import dataGathering from './data-gathering-0-1.json'
import eth from './eth-0-1.json'
import ethNet from './eth-net-0-1.json'
import ethfs from './ethfs-0-1.json'
import ethPrice from './eth-price-0-1.json'
import facilitator from './facilitator-0-1.json'
import gnosisNet from './gnosis-net-0-1.json'
import integrationList from './integration-list-0-1.json'
import ipfs from './ipfs-0-1.json'
import ipfs2 from './ipfs-0-2.json'
import llm from './llm-0-1.json'
import names from './names-0-1.json'
import names2 from './names-0-2.json'
import names3 from './names-0-3.json'
import namesPay from './names-pay-0-1.json'
import nostr from './nostr-0-1.json'
import password from './password-0-1.json'
import pay from './pay-0-1.json'
import protocol from './protocol-0-1.json'
import swarm from './swarm-0-1.json'
import swarm2 from './swarm-0-2.json'
import thornodeNet from './thornode-net-0-1.json'
import web3Score from './web3-score-0-1.json'
import webFetch from './web-fetch-0-1.json'
import widgets from './widgets-0-1.json'

/** The official modules as parsed JSON; the registry validates them when it takes them. */
export const OFFICIAL_MODULES: readonly StandardModule[] = [
  web3Score, ipfs, ipfs2, swarm, swarm2, ethNet, btcNet, btcPrice, ethPrice, names, names2, names3, namesPay, cryptoAccess, dataGathering, nostr,
  eth, btc, password, thornodeNet, boltzNet, integrationList, widgets, account, pay, cryptoRules, addressList, facilitator, gnosisNet, llm, webFetch, ethfs, protocol
] as unknown as readonly StandardModule[]

/** SHA-256 of each module's canonical JSON (`canonicalJson`), by code. A test recomputes them; an edit to a file re-pins its line. */
export const OFFICIAL_MODULE_SHA256: Readonly<Record<string, string>> = {
  ACCOUNT_0_1: '6311556a2643413df835ce51d887758b5e04e4117f43c5853c3a91cd19b8e2d7',
  ADDRESS_LIST_0_1: 'be0f548b4c979afd12c9118fe958cd59311f2a3954dc8d2f3c1574637b308576',
  BOLTZ_NET_0_1: '9ef51d55fb04110c2885bc3fa1bc040d8f5f4669783b6b50fbd0bc23d280f457',
  BTC_0_1: 'fe2248fe462cbce5b05d442f438ffc09a66ba445ee38a9a2cc54ef8759ee79b9',
  BTC_NET_0_1: '22c0c6e2a4a03f7a2f2b8f04fe66ae6cf1fdadff75dd1e95e82d661b415290f7',
  BTC_PRICE_0_1: '96722ff59a2982ed90590e3a6c3815c4a392b05d3fa45ab1fda4b4b9de5f740b',
  CRYPTO_ACCESS_0_1: 'e816705bc4253bdf8b443ead3dde5efbe1d12bc7e329bffab865eecf791336ae',
  CRYPTO_RULES_0_1: '50572a143565deae21903cc5b0dbf1b83dfad36ffc85f1e9fd533deb94198982',
  DATA_GATHERING_0_1: '5e15dd8a77a39b7dde3182a1498011da0186aa802a6c22d5cd28a61f01a5c48d',
  ETH_0_1: '72ed84f656bafe18e357f43b9e30e842b008a5c8d79a7c7b77fedc3dbbe9b9da',
  ETH_NET_0_1: '69c0f8a770463460fc76eb1cc2cc6d40b4c938d08556108b2292e09d716d64ec',
  ETH_PRICE_0_1: '5156c857229af237b8a91fa124420c47fc01cc1219f9e8a970f777265586614d',
  ETHFS_0_1: '6609b3b041366137a0b800431745ef1180acb5977eb9408c8446a8b88c17c457',
  FACILITATOR_0_1: '76241ec10abb08e438e0cd58b977175b87ede446eb20a65a7da45f2ae3870809',
  GNOSIS_NET_0_1: '1f5c9d3550113b608471991c7df3ffeb34f7b74183409bf5fd71eb8523e949bb',
  INTEGRATION_LIST_0_1: 'e32ac8fdd86aa2006595e50e65c84e9f162245c51c429d58b77c69898fb2d036',
  IPFS_0_1: '1d59aa7bb074f406e3419157e58db5be6fa5d9181fe8bd7703554ab1b5ca12d5',
  IPFS_0_2: '2bd545094d66aae35ce5147ef5a0156ff3d4f831e63328f206401e2562bab3f0',
  LLM_0_1: '923c53cbeafd104812b435ef2f610d7fb48ddacec319357c79d7ff7fb2b52ad9',
  NAMES_0_1: 'b8831a83eebad06cef5fa828ef504c31009e8d9a9b3055f0387d25085a3e1d31',
  NAMES_0_2: '63274c7e9e8641ffcecab85042e3b644e7c2b7f3475b5f3b233153cc1303fdaf',
  NAMES_0_3: 'a395340ed5f49546b223e48448cba3c3523ef8cf8ef9a975d20c8670bc207ed4',
  NAMES_PAY_0_1: '56f8db6a9626cd531a82a6aece2718f39f34fe5c7e62f5f16e68e73cae1ad4d3',
  NOSTR_0_1: '3e6959a1ffd665b0e63ce96455b0ab3bd864bce7b8fd281a6a629fd87da77eb9',
  PASSWORD_0_1: '2de0df5c482f296db77192b800c81a30808bcf34b9389f8d95ec2f4675488272',
  PAY_0_1: '52b59003f7961d490c9454843db0e54b38f897408c65efd263622e89ec820f5f',
  PROTOCOL_0_1: '10951f9edc3afb38cd750ac500198ec2cfe7af16ceece3a0f9ac331d597dcdf6',
  SWARM_0_1: '9d188c5d16d02cf360ab14f36eda4a1a95bd807e4e81af65bb5801ef1078de20',
  SWARM_0_2: '381953e78ec1772aeaf25cdffa662efa4f7d084efdd214093704c998f45d158e',
  THORNODE_NET_0_1: '8cca86dc2b50f2d89831c87f617e355c2f5d8ea3a019955dffba20337c28dce5',
  WEB3_SCORE_0_1: 'c03a756772eaaf1b0894bb95a6bc2b63e3de4be91f3c6264005e3e25b8260f9f',
  WEB_FETCH_0_1: '7d9c91cf384dec906a33a0d2c88c99ba1b82398f4500cb541a9b7c7c88fe3dfd',
  WIDGETS_0_1: '134267e2123e879cd71798d5ec79b5bb5f658a86155d52152ac240a7fa325aed'
}

/** A registry holding the official modules; throws when one does not validate. */
export function createOfficialRegistry (): StandardRegistry {
  return createStandardRegistry(OFFICIAL_MODULES)
}
