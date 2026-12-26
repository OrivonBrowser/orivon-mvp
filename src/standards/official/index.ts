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
import cryptoRules2 from './crypto-rules-0-2.json'
import dataGathering from './data-gathering-0-1.json'
import eth from './eth-0-1.json'
import ethNet from './eth-net-0-1.json'
import ethfs from './ethfs-0-1.json'
import ethPrice from './eth-price-0-1.json'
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
  eth, btc, password, thornodeNet, boltzNet, integrationList, widgets, account, pay, cryptoRules2, addressList, facilitator2, gnosisNet, llm, webFetch, ethfs, protocol, sepoliaNet, hoodiNet, linkPayment, pinning
] as unknown as readonly StandardModule[]

/** SHA-256 of each module's canonical JSON (`canonicalJson`), by code. A test recomputes them; an edit to a file re-pins its line. */
export const OFFICIAL_MODULE_SHA256: Readonly<Record<string, string>> = {
  ACCOUNT_0_1: 'b45f4f3647d4b619ba71ed2994b468ebb8d8ae01d14a2c8b93c2cb3ae61d1b7f',
  ADDRESS_LIST_0_1: 'be0f548b4c979afd12c9118fe958cd59311f2a3954dc8d2f3c1574637b308576',
  BOLTZ_NET_0_1: '7de9540dab41754d2f342c5f6f7d54e80392f7fb861e220114cbf2387531a5cc',
  BTC_0_1: 'db15c30c53b3cce335772a680f0827a1cac7f21156bf63f73f0cc78306496cfc',
  BTC_NET_0_1: 'bc7fab3a240cc058c643bf6e3fd8ff2d8f7a63477178c8d9ded20d8f6caf55f5',
  BTC_PRICE_0_1: '182facd0b0ee892873305618a5ff6d414cc4d4d94d29c889c3197a3f0ea05b5e',
  CRYPTO_ACCESS_0_1: 'e816705bc4253bdf8b443ead3dde5efbe1d12bc7e329bffab865eecf791336ae',
  CRYPTO_RULES_0_2: 'b435b94178f031f3115994febd672cdf7fc086a6c718278b372937a3d904df8d',
  DATA_GATHERING_0_1: 'f531e163ce5f6efccfff43f5e201103b3b7df6650b903fcf77180e2d73d7d0d4',
  ETH_0_1: 'db95bbbb874ea66d8d558a18781bb4312840862452f64bfad5e9ccda1bb0ec9f',
  ETH_NET_0_1: '0538bb4cd5458e467660d40a69e2e49aabe1c6d4a32d83fafe7f9b4bade2fbb4',
  ETH_PRICE_0_1: 'e7430d8e7d4fbb2697859718f3942bf422166ee45727af92dcbc6e4aa3c55c01',
  ETHFS_0_1: '2cc36f66a3b7227d8b38a1c54e78dc60da82fc6df1cdd01d19b27c86ff217d04',
  FACILITATOR_0_2: '76e663761ae47c6adf109d407ac0aac7958cdc5be49b0d77ef0364dfd6af135d',
  GNOSIS_NET_0_1: '350f3c67559b5019be7e3465a8885d4ffb91fa01b207f976ca558756fcfbe6d3',
  HOODI_NET_0_1: 'd51dd21d1a2b3ac930e7d90e261aca7740e2d03e7bc4956f48cba564c218524d',
  INTEGRATION_LIST_0_1: 'e32ac8fdd86aa2006595e50e65c84e9f162245c51c429d58b77c69898fb2d036',
  IPFS_0_1: '654b129cca35075f99773a6c57494657f86ec8f965ae796adb355c66ed631a5a',
  IPFS_0_2: '14ab47b19ccdf2503ed14f14ec5cc8fe07022c57381c46fc9f15aebaf2c41830',
  IPFS_0_3: '8e657a2c7870be4b6d6738a95316651cb21bbe020a529d5e3717b7548da39114',
  LINK_PAYMENT_0_1: 'e2e14a4d06e8f6e8e998f909095f10d4215ce91627154ecae0a0deb03616fe11',
  LLM_0_1: '145f7b160093a3cd5b0843ef1572a7f5597870beb9d28686c7d28c5998b042e9',
  NAMES_0_1: 'cb45e715154860721d2b4fccb5e6cf695d4fb0c02572797b036ccf969923afe1',
  NAMES_0_2: '3259c47c1a5b65c737d0af88f399adda0c6c20595adb779ff5e17a82841973ea',
  NAMES_0_3: '502b74fb4e3d09ec25b24b960031b1223a42f67936adee93cd88e66594a6d508',
  NAMES_OWNER_0_1: '0c077b0fed7e154c62c321366595cb55339f083fb3d0068aff0e06689180dad4',
  NAMES_PAY_0_1: '3ffc3a70d220ca12c86665e2d8196335975594c9444440676f13c4da2c0d6870',
  NOSTR_0_1: '31786b9706a3ef823e26b7ad01676ef6a5635ba71ace3012f919338b7fd7e2d0',
  PASSWORD_0_1: '2de0df5c482f296db77192b800c81a30808bcf34b9389f8d95ec2f4675488272',
  PAY_0_1: '52b59003f7961d490c9454843db0e54b38f897408c65efd263622e89ec820f5f',
  PINNING_0_1: '549496fe880bb6805984b1dd68d085e83ef7c1106787a0621421fedc1d4c3b8b',
  PROTOCOL_0_1: '8bc48e86b819a1cb01ffe592711bf0fee713ac236b70f1b1693c91e0d9d9d61d',
  SEPOLIA_NET_0_1: '770ac7b7d618424b2eeeeeab81c51a8e51a976415af903f2d0124fb9d798bbb0',
  SWARM_0_1: '13529b0f511edc097d1d27e37cf343958ed1d490be29402614e3cfd86f320832',
  SWARM_0_2: '39e5ade95c22106d6f283dcfac28c1069cdf55755e133b7e51e80795694758ca',
  SWARM_0_3: 'e3bdeeb8f0c7c2e4c4172d32ea237018466248a6a7a88cc6442cb9b9488f7f3d',
  SWARM_0_4: '9a7f49406b6f2f5adc0630d92e45ed3c66be819ab5e9e1968817633d379dcf2b',
  THORNODE_NET_0_1: '72b04456cdac211d8e2de54e43ca7598afb5e97280b5f4f44d7153fe9c46306c',
  WEB3_SCORE_0_1: 'c03a756772eaaf1b0894bb95a6bc2b63e3de4be91f3c6264005e3e25b8260f9f',
  WEB_FETCH_0_1: '87e427056ab9633c090560836886ce6bad8915c633779e2d80e456acffae6c86',
  WIDGETS_0_1: '134267e2123e879cd71798d5ec79b5bb5f658a86155d52152ac240a7fa325aed'
}

/** A registry holding the official modules; throws when one does not validate. */
export function createOfficialRegistry (): StandardRegistry {
  return createStandardRegistry(OFFICIAL_MODULES)
}
