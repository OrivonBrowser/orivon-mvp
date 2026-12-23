// What each kind of integration can reach, and what a call of each official function lets a logic integration send out.
// The reasons are in README.md's Design notes.
import type { Integration, IntegrationType } from '../../contracts/index.js'
import { declaresSocketKind, runsPrograms } from './declared-sockets.js'
import type { Section } from '../../standards/floors.js'
import { nodeKindOf } from '../../standards/module-format.js'
import type { StandardModule } from '../../standards/module-format.js'
import { OFFICIAL_MODULE_SHA256 } from '../../standards/official/index.js'

/**
 * `logic` reaches no network of its own, `egress` is the network, `open` is data or pages that act as a site does.
 * The class gates no socket: what a socket may reach is the declaration's `capabilities` and what the person granted, for every type alike. It says
 * which codes a type may use (`reach-checks.ts`: a network type is refused the codes that reach keys, a type that holds keys is refused the codes that
 * carry data out), which declarations may sit beside an Account's panel (`account-panel.ts`), and how a call served by the integration is checked
 * (`standards/hosted-providers.ts`).
 */
export type ReachClass = 'logic' | 'egress' | 'open'

export const REACH_CLASS_BY_TYPE: Readonly<Record<IntegrationType, ReachClass>> = {
  account: 'logic',
  crypto: 'logic',
  'address-list': 'logic',
  payment: 'logic',
  'network-node': 'egress',
  tunnel: 'egress',
  'name-resolution': 'logic',
  'data-gathering': 'egress',
  'web3-score': 'open',
  extension: 'open',
  library: 'logic',
  standard: 'logic',
  catalogue: 'open',
  dashboard: 'open',
  search: 'open',
  'link-scheme': 'open',
  'ai-agent': 'logic',
  protocol: 'egress'
}

/**
 * Whether an integration may open a connection of its own: its declaration declares a socket kind or names a program to run, or its type acts as a site does (`open`).
 * One that does neither reaches a network only through the codes it uses, so whatever it sends out, a provider of those codes sends.
 */
export function opensConnection (row: { readonly type: IntegrationType, readonly declaration?: Integration }): boolean {
  return REACH_CLASS_BY_TYPE[row.type] === 'open' || (row.declaration !== undefined && (declaresSocketKind(row.declaration) || runsPrograms(row.declaration)))
}

/**
 * The types whose call carries what a website's person looked up: a name resolver is asked for the name a tunnelled website opens, a protocol for the address the person opened, a data-gathering source for the
 * record a name holds (the call carries its value, and `gather-call` names the tunnel of the load). A socket such a host opens
 * leaves by its host's route, but a call of a code it makes on its own behalf is not nested in the call it was asked, and the callee picks the route of that call from the caller's own site. So a call in a
 * tunnel is answered by the host's instance on that tunnel, whose own calls carry the tunnel, never by its own host (`hosted-providers.ts`): a name is asked in the tunnel of the walk, and a protocol's three calls
 * name the tunnel of their load (`route` of `protocol-call`), and a source's calls do the same (`route` of `gather-call`). The own host of a row that can send anything is never handed a call in a tunnel, so the channel's refusal of a request on its own behalf while a call
 * in another tunnel is answered (`channel.ts`) only backs up a wrong handing out. It is decided by the type, never by which integration it is.
 */
export const ANSWERS_ON_CALL_ROUTE: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['name-resolution', 'protocol', 'data-gathering'])

/** The logic types that hold the person's keys or addresses: they may consume nothing that carries data out. */
export const SECRET_HOLDERS: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['account', 'crypto', 'address-list'])

/**
 * The types that may use the wallet's codes beside codes that can send data out, which no other type that runs no site may (`keysBesideDataOut` in `reach-checks.ts`). The browser asks
 * the person about what an AI agent does itself, call by call: each payment and signature is confirmed on a sheet in every mode, and a read of an address the browser did not show it is
 * asked about unless the person put it in Auto (`../agent-floor/`). It is decided by the type, never by who made the agent, and the install question says it (`install-prompt.ts`).
 */
export const HOLDS_WALLET_AND_WEB: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['ai-agent'])

/**
 * The types whose pages a tab loads. A tab is a site with the network, so whatever such a type puts in a page can leave, whatever its capabilities
 * say: a declaration of one counts as carrying data out (`reach-checks.ts`) and is refused every code that reaches keys, as one that declares a network is.
 */
export const TAB_PAGE_TYPES: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['protocol'])

/** The sections whose answers decide what a tab loads: a name's record, a scheme's page, the content a gatherer reads for a record. */
const TAB_SECTIONS: ReadonlySet<Section> = new Set<Section>(['name-resolution', 'protocol', 'data-gathering'])

/**
 * Whether a tab loads the answer of `group` of `module`: the group is one of `TAB_SECTIONS`, or it reads the files or blocks an address names from the node of a network
 * the person reaches through their own computer (`nodeKind` `network`). An integration that provides such a group decides what a tab shows and where it goes, so it counts as
 * carrying data out as a type of `TAB_PAGE_TYPES` does. Read from the module's own words, so a module added later is judged by what it declares and no code is named here.
 * A group that reads a chain, a price or a model is not one: its answer goes to the code that asked.
 */
export function answerReachesTab (module: StandardModule, group: string): boolean {
  const section = module.groups[group]?.section
  return section !== undefined && (TAB_SECTIONS.has(section) || (section === 'read' && nodeKindOf(module) === 'network'))
}

/**
 * `free`: the arguments stay with the provider the person ordered. `sends`: a read whose argument picks the party it
 * reaches. `writes`: a function of a group in section `write`, which puts data on a network.
 */
export type Reach = 'free' | 'sends' | 'writes'

/** The verdict on every function of every official module, by `CODE.function`. A function missing here reads as unclassified. */
export const OFFICIAL_FUNCTION_REACH: Readonly<Record<string, Reach>> = {
  // Browser-only: the wallet calls an Account, and no integration can use it, so these only keep the table whole.
  'ACCOUNT_0_1.accountTypes': 'free',
  'ACCOUNT_0_1.accountList': 'free',
  'ACCOUNT_0_1.accountGetKey': 'free',
  'ACCOUNT_0_1.accountOperate': 'free',
  'ACCOUNT_0_1.accountOperateMany': 'free',
  'ACCOUNT_0_1.accountCipher': 'free',
  // Browser-only: the browser's payments ask a facilitator, and no integration can use it, so these only keep the table whole.
  'FACILITATOR_0_2.quote': 'free',
  'FACILITATOR_0_2.check': 'writes',
  'FACILITATOR_0_2.prepare': 'writes',
  'FACILITATOR_0_2.status': 'free',
  'FACILITATOR_0_2.next': 'free',
  // Browser-only, like the Account's: the wallet calls an installed Crypto and an installed Address list, and no integration can use either.
  'ADDRESS_LIST_0_1.describe': 'free',
  'ADDRESS_LIST_0_1.addresses': 'free',
  // Browser-only: the browser asks an integration that serves a scheme for its pages, and no integration can use it.
  ...Object.fromEntries(['canonical', 'mount', 'read'].map((fn) => [`PROTOCOL_0_1.${fn}`, 'free' as const])),
  'LINK_PAYMENT_0_1.read': 'free',
  'BOLTZ_NET_0_1.pairs': 'free',
  'BOLTZ_NET_0_1.createSubmarine': 'writes',
  'BOLTZ_NET_0_1.swapStatus': 'free',
  // `read` and `keep` are browser-only: the browser asks the pinning service the person chose to say what it holds, to keep a published folder and to let it go. `setup` (view, connect, forget) is what the package's own page asks.
  'PINNING_0_1.name': 'free',
  'PINNING_0_1.states': 'free',
  'PINNING_0_1.keep': 'writes',
  'PINNING_0_1.release': 'writes',
  'PINNING_0_1.view': 'writes',
  'PINNING_0_1.connect': 'writes',
  'PINNING_0_1.forget': 'writes',
  'BTC_0_1.getAddresses': 'free',
  'BTC_0_1.getAddressLists': 'free',
  'BTC_0_1.buildTransaction': 'free',
  'BTC_0_1.signTransaction': 'free',
  'BTC_0_1.signMessage': 'free',
  // Browser-only: the wallet's own refund of a swap, which no integration can use.
  'BTC_0_1.legKey': 'free',
  'BTC_0_1.signLeafSpend': 'free',
  'BTC_NET_0_1.getUTXOs': 'free',
  'BTC_NET_0_1.getTransaction': 'free',
  'BTC_NET_0_1.getAddressHistory': 'free',
  'BTC_NET_0_1.estimateFees': 'free',
  'BTC_NET_0_1.getBlockHeight': 'free',
  'BTC_NET_0_1.getOutspend': 'free',
  'BTC_NET_0_1.addressActivity': 'free',
  'BTC_NET_0_1.broadcastTransaction': 'writes',
  'BTC_PRICE_0_1.price': 'free',
  'CRYPTO_ACCESS_0_1.supported': 'free',
  'CRYPTO_RULES_0_1.addressFromKey': 'free',
  'CRYPTO_RULES_0_1.prepare': 'free',
  'CRYPTO_RULES_0_1.finish': 'free',
  'CRYPTO_RULES_0_2.addressFromKey': 'free',
  'CRYPTO_RULES_0_2.prepare': 'free',
  'CRYPTO_RULES_0_2.read': 'free',
  'CRYPTO_RULES_0_2.finish': 'free',
  'CRYPTO_RULES_0_2.readMany': 'free',
  'CRYPTO_RULES_0_2.codeId': 'free',
  'CRYPTO_RULES_0_2.landed': 'free',
  'CRYPTO_RULES_0_2.page': 'free',
  'CRYPTO_RULES_0_2.recipient': 'free',
  'CRYPTO_RULES_0_2.holdings': 'free',
  'CRYPTO_RULES_0_2.cost': 'free',
  'CRYPTO_RULES_0_2.place': 'free',
  'CRYPTO_RULES_0_2.build': 'free',
  'CRYPTO_RULES_0_2.send': 'writes',
  'CRYPTO_RULES_0_2.look': 'free',
  // The gather group is the browser's alone, and the other group hands its arguments to the source the person ordered for the record type, never to a party they pick.
  ...Object.fromEntries(['mount', 'read', 'report', 'fetch'].map((fn) => [`DATA_GATHERING_0_1.${fn}`, 'free' as const])),
  'ETH_0_1.getAddresses': 'free',
  'ETH_0_1.chainId': 'free',
  'ETH_0_1.signMessage': 'free',
  'ETH_0_1.signTypedData': 'free',
  'ETH_0_1.signTransaction': 'free',
  // The series group is the browser's alone to answer: it puts a series of transactions the person confirmed on a network, and its status and cancel belong to the series they follow.
  'ETH_0_1.sendSeries': 'writes',
  'ETH_0_1.seriesStatus': 'writes',
  'ETH_0_1.seriesCancel': 'writes',
  // The plan group is the browser's to answer too: it puts a plan of storage transactions the person confirmed on a network, and its status and cancel belong to the plan they follow.
  'ETH_0_1.sendPlan': 'writes',
  'ETH_0_1.planStatus': 'writes',
  'ETH_0_1.planCancel': 'writes',
  'ETH_NET_0_1.chainId': 'free',
  'ETH_NET_0_1.blockNumber': 'free',
  'ETH_NET_0_1.getBalance': 'free',
  'ETH_NET_0_1.getTransactionCount': 'free',
  'ETH_NET_0_1.getCode': 'free',
  'ETH_NET_0_1.getStorageAt': 'free',
  'ETH_NET_0_1.call': 'free',
  'ETH_NET_0_1.estimateGas': 'free',
  'ETH_NET_0_1.gasPrice': 'free',
  'ETH_NET_0_1.maxPriorityFeePerGas': 'free',
  'ETH_NET_0_1.feeHistory': 'free',
  'ETH_NET_0_1.getBlock': 'free',
  'ETH_NET_0_1.getTransaction': 'free',
  'ETH_NET_0_1.getTransactionReceipt': 'free',
  'ETH_NET_0_1.getLogs': 'free',
  'ETH_NET_0_1.getProof': 'free',
  'ETH_NET_0_1.sendRawTransaction': 'writes',
  'ETH_PRICE_0_1.price': 'free',
  'GNOSIS_NET_0_1.chainId': 'free',
  'GNOSIS_NET_0_1.blockNumber': 'free',
  'GNOSIS_NET_0_1.getBalance': 'free',
  'GNOSIS_NET_0_1.getTransactionCount': 'free',
  'GNOSIS_NET_0_1.getCode': 'free',
  'GNOSIS_NET_0_1.call': 'free',
  'GNOSIS_NET_0_1.getLogs': 'free',
  'GNOSIS_NET_0_1.getTransactionReceipt': 'free',
  'GNOSIS_NET_0_1.sendRawTransaction': 'writes',
  // Browser-only: the wallet's and the payments' reads of a test network, and no site can call them. A node that answers them is held to what ETH_NET_0_1's functions are.
  ...Object.fromEntries(['SEPOLIA_NET_0_1', 'HOODI_NET_0_1'].flatMap((code) => [...['chainId', 'blockNumber', 'getBalance', 'getTransactionCount', 'getCode', 'getStorageAt', 'call', 'estimateGas', 'gasPrice', 'maxPriorityFeePerGas', 'feeHistory', 'getBlock', 'getTransaction', 'getTransactionReceipt', 'getLogs', 'getProof'].map((fn) => [`${code}.${fn}`, 'free' as const]), [`${code}.sendRawTransaction`, 'writes' as const]])),
  // The reads go to the Ethereum node the person ordered, as ETH_NET_0_1's do; a status and a cancel are in the write group with the uploads they follow.
  'ETHFS_0_1.fileExists': 'free',
  'ETHFS_0_1.pointerOf': 'free',
  'ETHFS_0_1.readFile': 'free',
  'ETHFS_0_1.uploadFile': 'writes',
  'ETHFS_0_1.uploadFolder': 'writes',
  'ETHFS_0_1.uploadStatus': 'writes',
  'ETHFS_0_1.uploadCancel': 'writes',
  'INTEGRATION_LIST_0_1.list': 'free',
  'IPFS_0_1.get': 'sends',
  'IPFS_0_1.stat': 'sends',
  'IPFS_0_1.add': 'writes',
  'IPFS_0_1.pin': 'writes',
  'IPFS_0_1.unpin': 'writes',
  'IPFS_0_1.pins': 'writes',
  'IPFS_0_2.get': 'sends',
  'IPFS_0_2.stat': 'sends',
  'IPFS_0_2.add': 'writes',
  'IPFS_0_2.pin': 'writes',
  'IPFS_0_2.unpin': 'writes',
  'IPFS_0_2.pins': 'writes',
  'IPFS_0_2.importBegin': 'writes',
  'IPFS_0_2.importChunk': 'writes',
  'IPFS_0_2.importEnd': 'writes',
  // A preview answers the address of a copy kept on this computer: nothing is asked of the network.
  'IPFS_0_2.previewOpen': 'free',
  // The publish and address groups put a folder and a name on the network from this computer.
  'IPFS_0_2.provide': 'writes',
  'IPFS_0_2.unprovide': 'writes',
  'IPFS_0_2.published': 'writes',
  'IPFS_0_2.keyCreate': 'writes',
  'IPFS_0_2.namePublish': 'writes',
  'IPFS_0_3.get': 'sends',
  'IPFS_0_3.stat': 'sends',
  // A name is looked up on the IPFS network, and what the name is says what the site asked for, as a content id does.
  'IPFS_0_3.nameGet': 'sends',
  'IPFS_0_3.resolve': 'sends',
  // A block, the providers of a content id and the signed record of a name are looked up on the network by what the site names, as a read of a content id is.
  'IPFS_0_3.block': 'sends',
  'IPFS_0_3.providers': 'sends',
  'IPFS_0_3.nameRecord': 'sends',
  'IPFS_0_3.add': 'writes',
  'IPFS_0_3.pin': 'writes',
  'IPFS_0_3.unpin': 'writes',
  'IPFS_0_3.pins': 'writes',
  'IPFS_0_3.importBegin': 'writes',
  'IPFS_0_3.importChunk': 'writes',
  'IPFS_0_3.importEnd': 'writes',
  // A preview answers the address of a copy kept on this computer: nothing is asked of the network.
  'IPFS_0_3.previewOpen': 'free',
  // The publish and address groups put a folder and a name on the network from this computer.
  'IPFS_0_3.provide': 'writes',
  'IPFS_0_3.unprovide': 'writes',
  'IPFS_0_3.published': 'writes',
  'IPFS_0_3.keyCreate': 'writes',
  'IPFS_0_3.namePublish': 'writes',
  // The address and publish groups are in section write, so the table calls each of their functions writes: namePut puts a record on the network, and the others only list or release what this computer keeps for the site.
  'IPFS_0_3.namePut': 'writes',
  'IPFS_0_3.nameKept': 'writes',
  'IPFS_0_3.nameUnkeep': 'writes',
  'IPFS_0_3.keys': 'writes',
  'IPFS_0_3.peerAddresses': 'writes',
  'NAMES_0_1.resolve': 'sends',
  'NAMES_0_2.resolve': 'sends',
  // Like an Account's signatures, a change of a name waits for the person's own yes in the wallet's sheet, on every call.
  'NAMES_0_2.setRecord': 'free',
  'NAMES_0_3.resolve': 'sends',
  // The name picks the party that answers: the namespace's resolver and, for a `.eth` name, a gateway the name's owner chose, as for a lookup.
  'NAMES_PAY_0_1.payTo': 'sends',
  // The name picks the party that answers, as for a lookup: the namespace's resolver and whatever it reads to say who controls the name.
  'NAMES_OWNER_0_1.owner': 'sends',
  'NOSTR_0_1.getPublicKey': 'free',
  'NOSTR_0_1.signEvent': 'free',
  'NOSTR_0_1.nip44Encrypt': 'free',
  'NOSTR_0_1.nip44Decrypt': 'free',
  // Browser-only: no integration can use it, so these only keep the table whole.
  'PASSWORD_0_1.listForSite': 'free',
  'PASSWORD_0_1.reveal': 'free',
  'PASSWORD_0_1.save': 'writes',
  'PASSWORD_0_1.remove': 'writes',
  // The browser answers it itself, through orivon.pay: no integration can provide it.
  'PAY_0_1.request': 'free',
  // The conversation reaches the model of the provider the person ordered, not a party the argument names, but it is everything the caller holds
  // and a provider is a third party: a type that holds keys is refused it and the prompt names the channel.
  'LLM_0_1.models': 'free',
  'LLM_0_1.respond': 'sends',
  'SWARM_0_1.get': 'sends',
  'SWARM_0_2.get': 'sends',
  // The publish group is the browser's alone: it uploads a kept folder and signs feed updates from this computer, and reads the person's batches.
  'SWARM_0_2.upload': 'writes',
  'SWARM_0_2.feedCreate': 'writes',
  'SWARM_0_2.feedUpdate': 'writes',
  'SWARM_0_2.batches': 'writes',
  'SWARM_0_3.get': 'sends',
  // A feed is looked up on the Swarm network, and which feed says what the site asked for, as a reference does.
  'SWARM_0_3.feedGet': 'sends',
  // The publish group is the browser's alone: it uploads a kept folder and signs feed updates from this computer, and reads the person's batches.
  'SWARM_0_3.upload': 'writes',
  'SWARM_0_3.feedCreate': 'writes',
  'SWARM_0_3.feedUpdate': 'writes',
  'SWARM_0_3.batches': 'writes',
  'SWARM_0_4.get': 'sends',
  'SWARM_0_4.feedGet': 'sends',
  // The publish group takes the files themselves, in pieces, uploads them and reports an upload's progress; a feed update is signed from this computer, and batches reads the node's batches.
  'SWARM_0_4.uploadBegin': 'writes',
  'SWARM_0_4.uploadChunk': 'writes',
  'SWARM_0_4.upload': 'writes',
  'SWARM_0_4.uploadStatus': 'writes',
  'SWARM_0_4.feedCreate': 'writes',
  'SWARM_0_4.feedUpdate': 'writes',
  'SWARM_0_4.batches': 'writes',
  // The keep group holds a Swarm reference's files on the node that publishes.
  'SWARM_0_4.pin': 'writes',
  'SWARM_0_4.unpin': 'writes',
  'SWARM_0_4.pins': 'writes',
  'THORNODE_NET_0_1.quote': 'free',
  'THORNODE_NET_0_1.inboundAddresses': 'free',
  'THORNODE_NET_0_1.depositStatus': 'free',
  'WEB3_SCORE_0_1.websiteScore': 'free',
  // The address carries whatever the caller put in it to the page's own server, and the browser answers it itself, so no provider of the person's choosing sees it.
  'WEB_FETCH_0_1.fetchText': 'sends',
  'WIDGETS_0_1.list': 'free',
  'WIDGETS_0_1.place': 'free',
  'WIDGETS_0_1.move': 'free',
  'WIDGETS_0_1.remove': 'free'
}

/** What the install prompt says of a group that can carry data out, by `CODE.group`. */
export const CHANNEL_WORDS: Readonly<Record<string, string>> = {
  'BOLTZ_NET_0_1.swap': 'Can send data out through Boltz (make a swap)',
  'BTC_NET_0_1.broadcast': 'Can send data out through Bitcoin (broadcast)',
  'ETH_NET_0_1.broadcast': 'Can send data out through Ethereum (broadcast)',
  'ETH_0_1.plan': 'Can send data out through the wallet (store data in transactions you confirm)',
  'ETH_0_1.series': 'Can send data out through Ethereum (a series of transactions you confirm)',
  'CRYPTO_RULES_0_2.send': 'Can send data out through the network of its coin (a signed payment)',
  'ETHFS_0_1.write': 'Can send data out through Ethereum (store files with EthFS)',
  'FACILITATOR_0_2.prepare': 'Can send data out through a payment facilitator (prepare a payment)',
  'GNOSIS_NET_0_1.broadcast': 'Can send data out through Gnosis (broadcast)',
  'SEPOLIA_NET_0_1.broadcast': 'Can send data out through Sepolia (broadcast)',
  'HOODI_NET_0_1.broadcast': 'Can send data out through Hoodi (broadcast)',
  'IPFS_0_1.read': 'Can send what it sees out through IPFS reads',
  'IPFS_0_1.store': 'Can send data out through IPFS (add)',
  'IPFS_0_2.read': 'Can send what it sees out through IPFS reads',
  'IPFS_0_2.store': 'Can send data out through IPFS (add, import)',
  'IPFS_0_2.publish': 'Can send data out through IPFS (announce a folder)',
  'IPFS_0_2.address': 'Can send data out through IPFS (name a folder)',
  'IPFS_0_3.read': 'Can send what it sees out through IPFS reads',
  'IPFS_0_3.store': 'Can send data out through IPFS (add, import)',
  'IPFS_0_3.publish': 'Can send data out through IPFS (announce a folder)',
  'IPFS_0_3.address': 'Can send data out through IPFS (name a folder)',
  'LLM_0_1.respond': 'Can send what it sees out through your AI model',
  'NAMES_0_1.resolve': 'Can send what it sees out through name lookups',
  'NAMES_0_2.resolve': 'Can send what it sees out through name lookups',
  'NAMES_0_3.resolve': 'Can send what it sees out through name lookups',
  'NAMES_PAY_0_1.pay-to': 'Can send what it sees out through name lookups',
  'NAMES_OWNER_0_1.owner': 'Can send what it sees out through name lookups',
  'PASSWORD_0_1.keep': 'Can send data out through saved passwords (save and forget)',
  'PINNING_0_1.keep': 'Can send data out through a pinning service (keep and let go of a folder)',
  'PINNING_0_1.setup': 'Can send data out through a pinning service (connect and forget the service)',
  'SWARM_0_1.read': 'Can send what it sees out through Swarm reads',
  'SWARM_0_2.read': 'Can send what it sees out through Swarm reads',
  'SWARM_0_2.publish': 'Can send data out through Swarm (upload a folder, update a feed)',
  'SWARM_0_3.read': 'Can send what it sees out through Swarm reads',
  'SWARM_0_3.publish': 'Can send data out through Swarm (upload a folder, update a feed)',
  'SWARM_0_4.read': 'Can send what it sees out through Swarm reads',
  'SWARM_0_4.publish': 'Can send data out through Swarm (upload files, update a feed)',
  'SWARM_0_4.keep': 'Can send data out through Swarm (keep and let go of a reference\'s files)',
  'WEB_FETCH_0_1.read': 'Can send what it sees out through the addresses of web pages it reads'
}

/** The words of every group of `moduleCode` that `CHANNEL_WORDS` lists, each once: what the code can send data out through. */
export function listedChannels (moduleCode: string, groups: ReadonlyArray<{ readonly id: string }>): readonly string[] {
  const words = groups.flatMap((group) => CHANNEL_WORDS[`${moduleCode}.${group.id}`] ?? [])
  return [...new Set(words)]
}

/**
 * The groups of `CHANNEL_WORDS` that a site's grant question states beside the group, by `CODE.group`. A site's code decides what it asks for and what it does with the
 * answer, so a group whose argument names the party that receives it is a way to send out what the site holds. The other groups of `CHANNEL_WORDS` are stated
 * to an integration's install prompt alone.
 */
export const SITE_CHANNEL_GROUPS: ReadonlySet<string> = new Set(['WEB_FETCH_0_1.read'])

/** Whether Orivon ships the module: a code with no definer that the browser pins. A third party never defines one. */
export function isOfficialModule (module: StandardModule): boolean {
  return Object.hasOwn(OFFICIAL_MODULE_SHA256, module.code)
}
