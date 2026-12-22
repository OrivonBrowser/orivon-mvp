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
import facilitator2 from './facilitator-0-2.json'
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
  eth, btc, password, thornodeNet, boltzNet, integrationList, widgets, account, pay, cryptoRules, cryptoRules2, addressList, facilitator, facilitator2, gnosisNet, llm, webFetch, ethfs, protocol, sepoliaNet, hoodiNet, linkPayment, pinning
] as unknown as readonly StandardModule[]

/** SHA-256 of each module's canonical JSON (`canonicalJson`), by code. A test recomputes them; an edit to a file re-pins its line. */
export const OFFICIAL_MODULE_SHA256: Readonly<Record<string, string>> = {
  ACCOUNT_0_1: 'b45f4f3647d4b619ba71ed2994b468ebb8d8ae01d14a2c8b93c2cb3ae61d1b7f',
  ADDRESS_LIST_0_1: 'be0f548b4c979afd12c9118fe958cd59311f2a3954dc8d2f3c1574637b308576',
  BOLTZ_NET_0_1: '7de9540dab41754d2f342c5f6f7d54e80392f7fb861e220114cbf2387531a5cc',
  BTC_0_1: '39f6712ac8ae89d691bcca1532a4c7b73e9e19153dbea438eb0cf82a0ec7ad1e',
  BTC_NET_0_1: 'bc7fab3a240cc058c643bf6e3fd8ff2d8f7a63477178c8d9ded20d8f6caf55f5',
  BTC_PRICE_0_1: '182facd0b0ee892873305618a5ff6d414cc4d4d94d29c889c3197a3f0ea05b5e',
  CRYPTO_ACCESS_0_1: 'e816705bc4253bdf8b443ead3dde5efbe1d12bc7e329bffab865eecf791336ae',
  CRYPTO_RULES_0_1: '50572a143565deae21903cc5b0dbf1b83dfad36ffc85f1e9fd533deb94198982',
  CRYPTO_RULES_0_2: '0b88ad85c68d3e49ab73d034828ac0aa74d42fcc862e357d9fd41861b9e0d14c',
  DATA_GATHERING_0_1: '5e15dd8a77a39b7dde3182a1498011da0186aa802a6c22d5cd28a61f01a5c48d',
  ETH_0_1: 'e9f260744ca702fcf445da0a63b6501378d25235b468a1a7e3dfdeb69db8bd4f',
  ETH_NET_0_1: '5d436926f9382eedbc39b22161702606018bc1bddd4fbef2b5c6bd78c32a2d12',
  ETH_PRICE_0_1: 'e7430d8e7d4fbb2697859718f3942bf422166ee45727af92dcbc6e4aa3c55c01',
  ETHFS_0_1: '2cc36f66a3b7227d8b38a1c54e78dc60da82fc6df1cdd01d19b27c86ff217d04',
  FACILITATOR_0_1: '76241ec10abb08e438e0cd58b977175b87ede446eb20a65a7da45f2ae3870809',
  FACILITATOR_0_2: 'd146e72897bc05d36ce1737527f8e92d988e2439a795edceff44decffdd8169f',
  GNOSIS_NET_0_1: '3beeca6945aa35732dc6604139b0cb21d7b0593ed8ae665f2b004a3c1bc03d73',
  HOODI_NET_0_1: 'b88636819423c30482a4b7ad0a33912c0dd724ff33148fa396f071862d18c7bc',
  INTEGRATION_LIST_0_1: 'e32ac8fdd86aa2006595e50e65c84e9f162245c51c429d58b77c69898fb2d036',
  IPFS_0_1: '5d3b447ce23339129229ef522ad71d2366f749ca1bbd115a8c0116b9e6b39855',
  IPFS_0_2: '630489ced15ec06e79fade0ea33127ac6dddfc1561aa7097e7c5f0ce8a75ec9d',
  IPFS_0_3: '2612bc441d5afd441de76c7c73b9a232a316d454da446bcfdcb86bfd2b963b29',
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
  SWARM_0_2: 'adb8cfc7d4d16217025d7d34f5bfc2d2245d10132d5b25e5db7f82b17ae97ef6',
  SWARM_0_3: '15728a7a7f4364a91d79d9d6361b1715eb99b5e28fbbea82e9e6c19b26f681e9',
  SWARM_0_4: '335cccbe13fdd4fcbc2bbd64e1a3e659972c0d1d3bdc9294effe5e0c2271cdfe',
  THORNODE_NET_0_1: '72b04456cdac211d8e2de54e43ca7598afb5e97280b5f4f44d7153fe9c46306c',
  WEB3_SCORE_0_1: 'c03a756772eaaf1b0894bb95a6bc2b63e3de4be91f3c6264005e3e25b8260f9f',
  WEB_FETCH_0_1: '7d9c91cf384dec906a33a0d2c88c99ba1b82398f4500cb541a9b7c7c88fe3dfd',
  WIDGETS_0_1: '134267e2123e879cd71798d5ec79b5bb5f658a86155d52152ac240a7fa325aed'
}

/** A registry holding the official modules; throws when one does not validate. */
export function createOfficialRegistry (): StandardRegistry {
  return createStandardRegistry(OFFICIAL_MODULES)
}
