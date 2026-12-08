// The words of every refusal an install makes after the plan: what the checks of a declaration found, and what stopped
// the run. Each has a stable code, as the plan's refusals (`./install-refusals.ts`) do.
import type { StandardCode } from '../../contracts/index.js'
import { keptBundle, tooManyRows as tooManyRowsPlanned } from './install-refusals.js'
import type { KeptBundleKind } from './kept-words.js'

export type RunRefusalCode =
  | 'not-runnable'
  | 'list-unusable'
  | 'provider-silent'
  | 'provider-malformed'
  | 'feed-unreadable'
  | 'feed-not-content-addressed'
  | 'bad-search'
  | 'bundle-unavailable'
  | 'file-missing'
  | 'module-hash'
  | 'module-invalid'
  | 'module-wrong-code'
  | 'glue-refused'
  | 'decoder-unchecked'
  | 'decoder-failed'
  | 'conformance-failed'
  | 'contract-declaration'
  | 'contract-code'
  | 'gateway-declaration'
  | 'listen-declaration'
  | 'listen-unread'
  | 'component-stream'
  | 'account-transport'
  | 'node-unchecked'
  | 'node-not-started'
  | 'node-not-stopped'
  | 'other-bundle'
  | 'files-changed'
  | 'already-added'
  | 'declared-differently'
  | 'page-hash-differs'
  | 'page-package-differs'
  | 'page-address-differs'
  | 'page-version-lower'
  | 'page-changed'
  | 'extension-not-added'
  | 'too-large'
  | 'too-many'
  | 'too-many-rows'
  | 'not-saved'

/**
 * The codes that say nothing about what a site carries: Orivon could not reach something, start something or write something at this moment, and a later try may find
 * it otherwise. A caller that tries again by itself (the pre-install at a profile's start) does not count such a refusal as a try. Every other code, and one this list
 * does not name, is lasting: it is about the files, the declarations or what this build can do, and a later try meets it again.
 */
const PASSING: ReadonlySet<RunRefusalCode> = new Set<RunRefusalCode>([
  'node-not-started',
  'node-not-stopped',
  'provider-silent',
  'feed-unreadable',
  'bundle-unavailable',
  'listen-unread',
  'not-saved'
])

/** Whether a refusal with `code` comes and goes (see `PASSING`). */
export const isPassingRefusal = (code: string): boolean => PASSING.has(code as RunRefusalCode)

export interface RunRefusal {
  readonly code: RunRefusalCode
  readonly words: string
  /** The words of the same refusal in an update, for one whose words are about adding (`inUpdate`). */
  readonly update?: string
  /** What the check found, for a developer reading a report or the log: each failed test with its reason. Never shown in the question. */
  readonly detail?: string
}

const refusal = (code: RunRefusalCode, words: string): RunRefusal => ({ code, words })

/** `detail` says what the check met (the read that failed, the time that ran out), for the report and the log; it is never shown in the question. */
export const providerSilent = (detail?: string): RunRefusal => ({
  ...refusal('provider-silent', 'This score provider did not answer.'),
  ...(detail === undefined ? {} : { detail })
})

export const providerMalformed = (subject: string): RunRefusal =>
  refusal('provider-malformed', `This score provider's ${subject} files are not in the Web3 Score format.`)

export const feedUnreadable = (): RunRefusal =>
  refusal('feed-unreadable', 'This catalogue did not answer with a feed Orivon can read.')

export const feedNotContentAddressed = (): RunRefusal =>
  refusal('feed-not-content-addressed', 'This catalogue\'s feed is not at a content address. Orivon reads a feed only by the ipfs:// identifier of its file, so what it lists cannot change after you add it.')

export const badSearch = (): RunRefusal =>
  refusal('bad-search', 'This search engine\'s address cannot be searched with: it has to be an https address, or one of a protocol Orivon opens, with %s where the search goes.')

export const bundleUnavailable = (origin: string, reason: string): RunRefusal =>
  refusal('bundle-unavailable', `Orivon could not download the files ${origin} publishes: ${reason}`)

export const fileMissing = (origin: string, path: string): RunRefusal =>
  refusal('file-missing', `${path} is not among the files ${origin} publishes.`)

export const moduleHash = (path: string): RunRefusal =>
  refusal('module-hash', `${path} is not the file its site declared: its hash is different.`)

export const moduleInvalid = (path: string, problem: string): RunRefusal =>
  refusal('module-invalid', `${path} is not a valid standard: ${problem}`)

export const moduleWrongCode = (path: string, found: string, wanted: StandardCode): RunRefusal =>
  refusal('module-wrong-code', `${path} defines ${found}, and the site declared ${wanted}.`)

export const glueRefused = (path: string, why: string): RunRefusal =>
  refusal('glue-refused', `${path} cannot run here: ${why}.`)

export const decoderUnchecked = (path: string): RunRefusal =>
  refusal('decoder-unchecked', `This version of Orivon cannot check the decoder in ${path} yet, so it does not add a standard that carries one.`)

export const decoderFailed = (path: string, why: string): RunRefusal =>
  refusal('decoder-failed', `The decoder in ${path} ${why}.`)

export const conformanceFailed = (name: string, code: string, failed: number, ran: number, detail?: string): RunRefusal => ({
  ...refusal('conformance-failed', `${name} did not pass the tests for ${code}: ${String(failed)} of ${String(ran)} failed.`),
  ...(detail === undefined ? {} : { detail })
})

/** `subject` is what was refused, as a sentence's start ("Its declaration of the contract at 0x1111...1111"), and `why` finishes it. Neither holds a word of the declaration. */
export const contractDeclarationRefused = (name: string, subject: string, why: string): RunRefusal =>
  ({ ...refusal('contract-declaration', `${name} was not added. ${subject} is refused: ${why}.`), update: `${name} was not updated, so nothing of this site was. ${subject} is refused: ${why}.` })

/** `subject` is the gateway refused ("Its gateway names.example"), and `why` finishes the sentence. The host is one the manifest reader accepted, so it holds only lower-case letters, digits, hyphens and dots. */
export const gatewayDeclarationRefused = (name: string, subject: string, why: string): RunRefusal =>
  ({ ...refusal('gateway-declaration', `${name} was not added. ${subject} is refused: ${why}.`), update: `${name} was not updated, so nothing of this site was. ${subject} is refused: ${why}.` })

/** `subject` is the listener refused ("Its listener on port 1633"), and `why` finishes the sentence. */
export const listenDeclarationRefused = (name: string, subject: string, why: string): RunRefusal =>
  ({ ...refusal('listen-declaration', `${name} was not added. ${subject} is refused: ${why}.`), update: `${name} was not updated, so nothing of this site was. ${subject} is refused: ${why}.` })

const UNREAD_WHY = 'Orivon could not read the ports the integrations it carries declare to listen on, so it cannot check the ports this one declares. Try again; if it fails again, reinstalling Orivon repairs its files.'

/**
 * The ranges the integrations this build ships declare to listen on could not be read, so a declaration that lists one cannot be checked against them: a later try reads them again, and files of this build that stay
 * unreadable are repaired by reinstalling it. The code stays among the passing ones: the only try that counts passing codes, the profile's pre-install, meets it when a read failed at that moment, never for a package the build ships.
 */
export const listenRangesUnread = (name: string): RunRefusal =>
  ({ ...refusal('listen-unread', `${name} was not added. ${UNREAD_WHY}`), update: `${name} was not updated, so nothing of this site was. ${UNREAD_WHY}` })

/** The same words for a declaration the chain does not bear out: what the person's node showed of the contract is not what the integration says. */
export const contractCodeRefused = (name: string, subject: string, why: string): RunRefusal =>
  ({ ...refusal('contract-code', `${name} was not added. ${subject} is refused: ${why}.`), update: `${name} was not updated, so nothing of this site was. ${subject} is refused: ${why}.` })

/** `fn` is the first function of `code` that streams its result, in a group the component would provide. */
export const componentStreams = (name: string, code: string, fn: string): RunRefusal =>
  refusal('component-stream', `${name} runs as a WebAssembly component, which cannot stream, and ${code} has a function that streams (${fn}), so it is not added.`)

/** The code an Account's keys are reached through is a module of this site that is not a network node. */
export const accountTransportKind = (code: string): RunRefusal =>
  refusal('account-transport', `${code}, the transport this Account reaches its keys through, is not a network code.`)

/** `why` finishes the sentence "gave a path for CODE that ...": the list is held to the coin's keys and to the lists already offered before the question. */
export const listUnusable = (name: string, code: string, why: string): RunRefusal =>
  refusal('list-unusable', `${name} gave a path for ${code} that ${why}, so it is not added.`)

export const nodeUnchecked = (name: string): RunRefusal =>
  refusal('node-unchecked', `This version of Orivon cannot test ${name} yet, so it does not add it.`)

/** `reason` is why the host did not start (what the pool or the page said); it travels as the refusal's detail, never in the words. */
export const nodeNotStarted = (name: string, reason?: string): RunRefusal => ({
  ...refusal('node-not-started', `Orivon could not start ${name} to test it, so it is not added.`),
  ...(reason === undefined || reason === '' ? {} : { detail: reason })
})

export const nodeNotStopped = (name: string): RunRefusal =>
  refusal('node-not-stopped', `Orivon could not stop ${name} after testing it, so it is not added.`)

export const otherBundle = (origin: string): RunRefusal =>
  refusal('other-bundle', `Update the integrations of ${origin} first: they run another version of its files.`)

export const filesChanged = (origin: string): RunRefusal =>
  refusal('files-changed', `The files of ${origin} changed after they were read for the question about its integrations that hold keys, so nothing was updated. Try again.`)

export const keptOtherBundle = (origin: string, kind: KeptBundleKind): RunRefusal =>
  refusal('other-bundle', keptBundle(origin, kind).words)

export const alreadyAdded = (name: string): RunRefusal =>
  refusal('already-added', `${name} is added already.`)

export const declaredDifferently = (name: string, origin: string): RunRefusal =>
  refusal('declared-differently', `${name} is added already, as an older version of what ${origin} declares now.`)

/** What a page asked for is not what the address leads to: nothing is shown and nothing is added. */
export const pageHashDiffers = (): RunRefusal =>
  refusal('page-hash-differs', 'The files at that address are not the ones the page named by their hash.')

export const pagePackageDiffers = (named: string, found: string | undefined): RunRefusal =>
  refusal('page-package-differs', `The page named the package ${named}, and the files at that address make ${found === undefined ? 'none' : `the package ${found}`}.`)

export const pageAddressDiffers = (): RunRefusal =>
  refusal('page-address-differs', 'That address does not name the files themselves: it leads through a name or a feed, which can come to hold other files than the ones it holds now.')

export const pageVersionLower = (held: string, offered: string): RunRefusal =>
  refusal('page-version-lower', `The files at that address are version ${offered}, which is older than the version ${held} that is added. A page can move a package on to a later version, never back.`)

export const pageChanged = (): RunRefusal =>
  refusal('page-changed', 'What the package would do changed while the sheet was open, so nothing was added. Ask again to see it as it is now.')

/** `reason` is the extension subsystem's: a refusal of the package begins `install refused:` or `manifest refused:`; any other is already a sentence. The page puts the extension's name before these words. */
export const extensionNotAdded = (reason: string): RunRefusal => {
  const refused = /^(?:install|manifest) refused: (.*)$/s.exec(reason)
  return refusal('extension-not-added', refused === null ? reason : `The package was refused: ${refused[1]}`)
}

export const tooLarge = (name: string): RunRefusal =>
  refusal('too-large', `${name} asks for more than one question can show, so it is not added.`)

export const tooMany = (names: readonly string[]): RunRefusal =>
  refusal('too-many', `${names.join(', ')} ask for more than one question can show together. Add them in smaller groups.`)

export const notSaved = (): RunRefusal =>
  refusal('not-saved', 'Orivon could not save the change, so nothing was added.')

/**
 * The refusal of a check, in words about an update: the checks of an install and of an update are the same, and the words of the ones
 * that start a host say the integration is not added.
 */
export function inUpdate (refused: RunRefusal): RunRefusal {
  switch (refused.code) {
    case 'node-unchecked': return refusal('node-unchecked', 'This version of Orivon cannot test an integration of this site that runs as a page, so nothing of this site was updated.')
    case 'node-not-started': return { ...refusal('node-not-started', 'Orivon could not start an integration of this site to test it, so nothing of this site was updated.'), ...(refused.detail === undefined ? {} : { detail: refused.detail }) }
    case 'node-not-stopped': return refusal('node-not-stopped', 'Orivon could not stop an integration of this site after testing it, so nothing of this site was updated.')
    default: return refused.update === undefined ? refused : refusal(refused.code, refused.update)
  }
}

/** The registry filled up between the plan and the write: the words are those of the plan's refusal for the same cause. */
export const tooManyRows = (names: string): RunRefusal =>
  refusal('too-many-rows', tooManyRowsPlanned(names).words)
