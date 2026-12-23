// The words of every refusal an install makes, and a stable code for each so a page and a test can tell them apart.
import type { IntegrationType, StandardCode } from '../../contracts/index.js'
import type { LegRefusal } from '../../payments/declared-legs.js'
import type { ModuleKind } from '../../standards/module-format.js'
import { RECORD_TYPES } from '../../standards/record-types/index.js'
import { recordTypeName } from '../../protocols/resolution/record-type-words.js'
import { UNREAD_SERVER_WORDS } from './unread-server.js'
import { SET_ASIDE_WAY, keptBundleWords } from './kept-words.js'
import type { KeptBundleKind } from './kept-words.js'

export type RefusalCode =
  | 'private-window'
  | 'unreadable'
  | 'no-integrations'
  | 'unknown-integration'
  | 'unsafe-origin'
  | 'not-runnable'
  | 'not-a-model'
  | 'no-page'
  | 'cycle'
  | 'wrong-kind'
  | 'core-answered'
  | 'egress-keys'
  | 'unknown-reach'
  | 'sends-out'
  | 'not-orivons-code'
  | 'official-code'
  | 'bare-code'
  | 'foreign-definer'
  | 'revoked'
  | 'revoked-code'
  | 'library-source'
  | 'reserved-namespace'
  | 'browser-name'
  | 'unroutable-namespace'
  | 'reserved-scheme'
  | 'claimed-scheme'
  | 'bad-scheme'
  | 'too-many-schemes'
  | 'account-reach'
  | 'payment-route'
  | 'wallet-coin'
  | 'door-read'
  | 'signed-send'
  | 'door-code'
  | 'on-the-fly-coin'
  | 'on-the-fly-keys'
  | 'dropped-integration'
  | 'not-proven'
  | 'unreadable-entry'
  | 'update-unreadable-entry'
  | 'entry-past-cap'
  | 'too-many-rows'
  | 'update-too-many-rows'
  | 'kept-bundle'
  | 'list-unreadable'
  | 'no-package-name'
  | 'package-name-held'
  | 'package-names-unreadable'

export interface Refusal {
  readonly code: RefusalCode
  readonly words: string
}

const TYPE_WORDS: Readonly<Record<IntegrationType, string>> = {
  account: 'account',
  crypto: 'crypto',
  'address-list': 'address list',
  payment: 'payment',
  'network-node': 'network node',
  tunnel: 'tunnel',
  'name-resolution': 'name resolution',
  'data-gathering': 'data gathering',
  'web3-score': 'Web3 Score',
  extension: 'extension',
  library: 'library',
  standard: 'standard',
  catalogue: 'catalogue',
  dashboard: 'dashboard',
  search: 'search',
  'link-scheme': 'link scheme',
  'ai-agent': 'AI agent',
  protocol: 'protocol'
}

/** What a module kind is called when a code is defined for it: the kind is the type that implements the code. */
const KIND_WORDS = (kind: ModuleKind): string => kind === 'core' ? 'Orivon' : TYPE_WORDS[kind]

const refusal = (code: RefusalCode, words: string): Refusal => ({ code, words })

const article = (word: string): string => /^[aeiou]/i.test(word) ? 'An' : 'A'

const subject = (type: IntegrationType): string => `${article(TYPE_WORDS[type])} ${TYPE_WORDS[type]}`

export const typeWords = (type: IntegrationType): string => TYPE_WORDS[type]

/** What a person reads for a widget, which is a row of the dashboard type. */
export const WIDGET_WORDS = 'Widget'

export const privateWindow = (): Refusal =>
  refusal('private-window', 'Integrations cannot be added in a private window. Add them in a normal window.')

export const unreadable = (origin: string, reason: string): Refusal =>
  refusal('unreadable', `Orivon could not read what ${origin} offers: ${reason}`)

export const unreadableEntry = (name: string, setAside = false): Refusal =>
  refusal('unreadable-entry', `This version of Orivon cannot read the entry it holds for ${name}, so it leaves that entry as it is and does not add ${name} again. ${setAside ? `A version of Orivon that can read it may change it. Otherwise ${SET_ASIDE_WAY}.` : 'The entry stays until a version of Orivon that can read it changes it.'}`)

/** The same entry, for an update of the integration: it is left at the declaration the person accepted. */
export const updateUnreadableEntry = (name: string, setAside = false): Refusal =>
  refusal('update-unreadable-entry', `This version of Orivon cannot read the entry it holds for ${name}, so it leaves that entry as it is and does not update ${name}. ${setAside ? `A version of Orivon that can read it may change it. Otherwise ${SET_ASIDE_WAY}.` : 'The entry stays until a version of Orivon that can read it changes it.'}`)

/** An entry that is readable but stands past the most this version reads: it acts for nothing, and is read again once the browser holds fewer. */
export const entryPastCap = (name: string): Refusal =>
  refusal('entry-past-cap', `Orivon keeps an older entry for ${name} that is past the most this version reads, so it leaves that entry as it is and does not add or update ${name}. The entry is read again at a start after the browser holds fewer integrations.`)

/** What an id held by an entry this build does not act on is refused with: the reason the entry is not acted on, said as it is. */
export function heldEntryRefusal (held: { readonly holdsPastCapId: (id: string) => boolean, readonly keptHoldsAlone?: (id: string) => boolean }, id: string, name: string): Refusal {
  return held.holdsPastCapId(id) ? entryPastCap(name) : unreadableEntry(name, held.keptHoldsAlone?.(id) === true)
}

/** What an update is refused with when an entry this build does not act on holds the id; `entryPastCap` already says it of an add or an update. */
export function heldUpdateRefusal (held: { readonly holdsPastCapId: (id: string) => boolean, readonly keptHoldsAlone?: (id: string) => boolean }, id: string, name: string): Refusal {
  return held.holdsPastCapId(id) ? entryPastCap(name) : updateUnreadableEntry(name, held.keptHoldsAlone?.(id) === true)
}

export const tooManyRows = (name: string): Refusal =>
  refusal('too-many-rows', `This browser holds as many integrations as Orivon keeps, so it does not add ${name}.`)

/** An update that would add entries to an integration when the browser holds as many as Orivon keeps. */
export const updateTooManyRows = (name: string): Refusal =>
  refusal('update-too-many-rows', `This browser holds as many integrations as Orivon keeps, and the new version of ${name} adds entries, so it does not update ${name}.`)

export const keptBundle = (origin: string, kind: KeptBundleKind): Refusal =>
  refusal('kept-bundle', keptBundleWords(origin, kind))

/** `words` are `blockedWords`: what Orivon cannot use, what that stops and the way out. */
export const listUnreadable = (words: string): Refusal =>
  refusal('list-unreadable', words)

/** A site whose address gives no name to a package (a host label no name can hold, or more labels than a name may have) offers none, so it adds no integration. */
export const noPackageName = (origin: string): Refusal =>
  refusal('no-package-name', `${origin} cannot offer integrations: its address gives no name for the package they would make.`)

/** `holder` is the origin that added a package of this name first and holds integrations of it now: only it may add to the package or update it. */
export const packageNameHeld = (name: string, holder: string, origin: string): Refusal =>
  refusal('package-name-held', `${origin} cannot add the package ${name}: ${holder} added a package of that name to this browser first, and only it may add to it or update it. Remove that package to free the name.`)

export const packageNamesUnreadable = (): Refusal =>
  refusal('package-names-unreadable', 'Orivon cannot read the file that keeps which site holds the name of each package, so it adds no integration until that file is moved out of the profile folder and Orivon is restarted.')

export const noIntegrations = (origin: string): Refusal =>
  refusal('no-integrations', `${origin} does not offer any integrations.`)

export const unknownIntegration = (origin: string, id: string): Refusal =>
  refusal('unknown-integration', `${origin} does not offer an integration called ${id}.`)

export const unsafeOrigin = (origin: string): Refusal =>
  refusal('unsafe-origin', `${origin} cannot offer integrations: its address cannot name a publisher.`)

export const notRunnable = (type: IntegrationType): Refusal =>
  refusal('not-runnable', `This version of Orivon cannot run ${TYPE_WORDS[type]} integrations yet.`)

export const programNotForAModel = (name: string): Refusal =>
  refusal('not-a-model', `${name} asks to run a program on this computer, which only an AI model's integration may.`)

export const noPage = (name: string): Refusal =>
  refusal('no-page', `${name} names no page to run, so it cannot be added.`)

export const noAgentPanel = (name: string): Refusal =>
  refusal('no-page', `${name} names no page to ask it through, so it could not be opened and cannot be added.`)

export const agentPanelOutside = (name: string, panel: string): Refusal =>
  refusal('no-page', `${name} names ${panel} as the page to ask it through, which is not a file of its own site, so it cannot be added.`)

/** The names of the record types only a block-hashing reader checks, said as a person reads them ("IPFS or Swarm"). */
const checkedByReaderOnly = (): string => new Intl.ListFormat('en', { style: 'long', type: 'disjunction' }).format(RECORD_TYPES.filter((definition) => definition.readerChecks === true).map((definition) => recordTypeName(definition.recordType)))

export const pageHostedContentRecords = (name: string): Refusal =>
  refusal('not-runnable', `${name} gathers ${checkedByReaderOnly()} content from a page, and Orivon checks that content itself: it can add only a source that serves it from an address, or one that gathers Arweave or magnet records.`)

/** A source that names a server to read from, for a record type whose reader reads it from the node on this computer alone: no row of it would load anything. */
export const serverNotRead = (name: string): Refusal =>
  refusal('not-runnable', `${name} names a server to read from. ${UNREAD_SERVER_WORDS} It cannot add this source.`)

export const onlyDatagrams = (): Refusal =>
  refusal('not-runnable', 'This version of Orivon cannot run a tunnel integration that carries only datagrams yet: it opens TCP connections through a tunnel.')

export const noDashboardPage = (): Refusal =>
  refusal('not-runnable', 'This dashboard names no page to show, so a new tab would have nothing to open.')

export const cycle = (names: readonly string[]): Refusal =>
  refusal('cycle', `These integrations would need each other, so none of them could start: ${names.join(' needs ')}.`)

export const servedFromItsOwnName = (name: string, host: string, resolver: string): Refusal =>
  refusal('cycle', `${name} answers what ${resolver} needs to read ${host}, the name its page is served from, so it could not start before it had answered for that name.`)

export const wrongKind = (type: IntegrationType, code: StandardCode, kind: ModuleKind): Refusal =>
  refusal('wrong-kind', `${code} is defined for ${KIND_WORDS(kind)} integrations, not for ${article(TYPE_WORDS[type]).toLowerCase()} ${TYPE_WORDS[type]}.`)

export const coreAnswered = (code: StandardCode): Refusal =>
  refusal('core-answered', `Orivon answers ${code} itself. No integration can provide it.`)

export const egressKeys = (type: IntegrationType, code: StandardCode): Refusal =>
  refusal('egress-keys', `${subject(type)} cannot use your keys or payments (${code}).`)

export const unknownReach = (type: IntegrationType, code: StandardCode): Refusal =>
  refusal('unknown-reach', `${subject(type)} cannot use ${code} yet: Orivon does not know what it reaches.`)

/** `channel` is the prompt's words for the group, which begin with "Can ". */
export const sendsOut = (type: IntegrationType, code: StandardCode, channel: string): Refusal =>
  refusal('sends-out', `${subject(type)} cannot use ${code}, which can ${channel.replace(/^Can /, '')}.`)

/** A code that can send data out, used beside one that reaches the person's keys or payments: what the second shows the integration, the first could carry out. */
export const sendsOutBesideKeys = (type: IntegrationType, code: StandardCode, channel: string, keyCode: StandardCode): Refusal =>
  refusal('sends-out', `${subject(type)} cannot use ${code}, which can ${channel.replace(/^Can /, '')}, while it uses your keys or payments (${keyCode}).`)

/** A read a door names for pages nobody connected that is not one the browser makes for them. */
export const doorRead = (code: StandardCode, fn: string): Refusal =>
  refusal('door-read', `Orivon reads for a site you did not connect only what a network's own nodes say of the network, and ${code}.${fn} is not that.`)

/** A way for a signed transaction that is not one: the browser hands what the person signed to a function made for it, and to nothing else. */
export const notASend = (node: StandardCode, fn: string): Refusal =>
  refusal('signed-send', `Orivon sends what you sign only through a function of a network's nodes that takes a signed transaction, and ${node}.${fn} is not one.`)

/** A code a door names that no page can be given. */
export const doorCode = (code: StandardCode): Refusal =>
  refusal('door-code', `A site can be answered only through the nodes of a network a site may be given, and ${code} is not one of them.`)

export const notOrivonsCode = (type: IntegrationType, code: StandardCode): Refusal =>
  refusal('not-orivons-code', `${subject(type)} can use only the codes Orivon itself defines, and ${code} is not one of them.`)

export const officialCode = (code: StandardCode): Refusal =>
  refusal('official-code', `${code} is one of Orivon's own codes. A site cannot define it.`)

export const bareCode = (code: StandardCode, host: string): Refusal =>
  refusal('bare-code', `${code} names no definer, so only Orivon can define it. A site defines its own code as ${code}@${host}.`)

export const foreignDefiner = (code: StandardCode, definer: string, host: string): Refusal =>
  refusal('foreign-definer', `${code} can be defined only by ${definer}, and this site is ${host}.`)

/** The words of a rule of this version that refuses `code` to an integration of `type`: what an install says of an optional use it leaves off, and a start of a use it takes away from an integration given it under an older rule (its data stays). */
export const ruleOfThisVersion = (type: IntegrationType, code: StandardCode): string =>
  `A rule of this version refuses ${code} to ${article(TYPE_WORDS[type]).toLowerCase()} ${TYPE_WORDS[type]}.`

export const revoked = (reason: string): Refusal =>
  refusal('revoked', `Orivon has turned this integration off: ${reason}`)

export const revokedCode = (code: StandardCode): Refusal =>
  refusal('revoked-code', `An integration that defined ${code} is installed and turned off by Orivon, and what people granted on ${code} would carry over to a new definition. Remove that integration first, or define a new MAJOR version of the code.`)

export const libraryNeedsKeptSite = (origin: string): Refusal =>
  refusal('library-source', `${origin} can add a library only while you keep it offline, or once you have added one of its integrations.`)

export const reservedNamespace = (namespace: string): Refusal =>
  refusal('reserved-namespace', `${namespace} is a name the network, Orivon or a country's two-letter code already uses, so no name resolver can claim it.`)

export const reservedScheme = (scheme: string): Refusal =>
  refusal('reserved-scheme', `${scheme} is not an address scheme an integration can serve here: the internet or Orivon already uses it.`)

/** A link scheme that is, or starts with, a name the browser keeps for its own pages and links: no app takes its links, whatever the person would choose. */
export const reservedLinkScheme = (scheme: string): Refusal =>
  refusal('reserved-scheme', `${scheme}: Orivon keeps the links of this scheme for itself, so no app can take them.`)

/** A link scheme an integration already serves as an address: its links open in the browser, so no app can take them. */
export const claimedScheme = (scheme: string, by: string): Refusal =>
  refusal('claimed-scheme', `${scheme}: links open in the browser through ${by}, which serves ${scheme}:// addresses, so no app can take them.`)

export const badScheme = (scheme: string): Refusal =>
  refusal('bad-scheme', `${JSON.stringify(scheme)} cannot be the scheme of an address: it must be a lower-case letter, then lower-case letters and digits, at most 31 characters.`)

/** A protocol that lists more schemes than the question that asks about them can name one by one. */
export const tooManySchemes = (name: string, count: number, most: number): Refusal =>
  refusal('too-many-schemes', `${name} lists ${String(count)} address schemes, and an integration may list at most ${String(most)}, so that the question that asks about them can name each one.`)

/** An integration or a package whose declared name reads as the browser's own: the name is drawn in the browser's own sheets, where it would stand for Orivon. */
export const namedAsBrowser = (name: string): Refusal =>
  refusal('browser-name', `${JSON.stringify(name)} reads as the name of Orivon itself, so no integration or package can be called that. Choose another name for it.`)

export const unroutableNamespace = (namespace: string): Refusal =>
  refusal('unroutable-namespace', `${namespace} is not a name Orivon can route. It starts with a letter, holds only letters, digits and hyphens, and does not end in a hyphen.`)

/** `shipped` are the codes the build runs an installed integration of the type for, `codes` the ones the declaration lists that are not among them. */
export const walletCoin = (type: 'crypto' | 'address-list', shipped: readonly string[], codes: readonly string[]): Refusal =>
  refusal('wallet-coin', `This version of Orivon can run ${subject(type).toLowerCase()} only for ${shipped.join(' and ')}, not for ${codes.join(', ')}.`)

/** A coin of Orivon's own named by a crypto its site runs for itself: an installed crypto answers those, and a site's own answers a coin the site defines. */
export const ownCoinOnTheFly = (codes: readonly string[]): Refusal =>
  refusal('on-the-fly-coin', `A crypto a site runs for itself can answer only a coin that site defines, not ${codes.join(', ')}.`)

/** An integration of a type that can reach a network, among those a site runs for itself, that asks to use the person's Account. */
export const accountOnTheFly = (type: IntegrationType): Refusal =>
  refusal('account-reach', `${subject(type)} a site runs for itself cannot use your account. Only a crypto, which reaches no network, can.`)

/** A type that holds the person's keys itself, offered by a site to run for that site alone: the keys are the person's, never one site's to carry. */
export const keysOnTheFly = (type: IntegrationType): Refusal =>
  refusal('on-the-fly-keys', `${subject(type)} holds your keys, so it cannot run only for the site that offers it. Add it to the browser first.`)

export const accountKept = (): Refusal =>
  refusal('account-reach', 'An Account that keeps its keys on this computer or on a device reaches no network and uses no code.')

export const accountMixed = (): Refusal =>
  refusal('account-reach', 'An Account keeps all its keys in one place: here, on a device, or elsewhere through one transport.')

export const accountDeviceReach = (): Refusal =>
  refusal('account-reach', 'An Account that uses USB devices keeps every key on the device and reaches no network.')

export const accountCameraReach = (): Refusal =>
  refusal('account-reach', 'An Account that uses the camera keeps its keys on this computer or on a device and reaches no network.')

/** `codes` are the transports the Account's keys name, or the one a use went past. */
export const accountReach = (codes: readonly StandardCode[]): Refusal =>
  refusal('account-reach', `An Account may reach only the one transport its keys need (${codes.join(', ')}).`)

export const accountTransportUnknown = (code: StandardCode): Refusal =>
  refusal('account-reach', `${code}, the transport this Account reaches its keys through, is not a network code this browser knows.`)

export const paymentNoLegs = (): Refusal =>
  refusal('payment-route', 'A payment integration names no route, so it has nothing to offer.')

const LEG_WORDS: Readonly<Record<LegRefusal, (text: string) => string>> = {
  form: (text) => `The route ${text} is not written as mechanism:FROM>TO, for example swap:ETH>USDC.`,
  mechanism: (text) => `This version of Orivon can carry out swaps, atomic swaps, bridges and invoice payments for a third party, so it cannot offer ${text}.`,
  asset: (text) => `This version of Orivon can pay from a coin or token it knows, into one of those or an invoice, so it cannot offer ${text}.`,
  same: (text) => `The route ${text} starts and ends in the same asset.`
}

export const paymentLeg = (text: string, reason: LegRefusal): Refusal =>
  refusal('payment-route', LEG_WORDS[reason](text))
export const nameNotProven = (words: string): Refusal => refusal('not-proven', words)

export const droppedIntegration = (name: string): Refusal =>
  refusal('dropped-integration', `The site no longer declares ${name}, which runs from the site's files, so the files are not moved under it. Remove ${name} first.`)
