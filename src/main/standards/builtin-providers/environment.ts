// What the browser's own providers share: whom the router says a call serves, the time a call has left, the host's
// requests they ask of, and how a refusal of the host reads to a page.

import { fail } from '../../../broker/errors.js'
import { parsePrincipal, type Principal } from '../../../broker/policy/principal.js'
import { keepWordsOf } from '../../../protocols/verifier-host/keep-words.js'
import { MAX_CODE_READ_BYTES, type CodeFailure } from '../../../protocols/verifier-host/protocol.js'
import type { OrivonErrorCode } from '../../../contracts/index.js'
import type { FolderInspector, PreviewInspector, PreviewOpener } from '../../preview/preview-ports.js'
import type { VerifierRequests } from '../../verifier/verifier-requests.js'
import { failedSaying } from '../failure-words.js'
import type { CallContext } from '../../../standards/call-context.js'
import type { ProviderContext, ServedParties } from '../standard-router.js'
import type { NoteLogRead } from './log-reads.js'
import type { NoteNameLookup } from './name-lookups.js'

/** The host requests the built-in providers make: reads of Ethereum, the records of a name, the account it is paid to and the account that controls it, IPFS and Swarm, the content a record names, and the keeping of files. */
export type BuiltinVerifier = Pick<VerifierRequests, 'verifierCodePartition' | 'verifierEthRpc' | 'verifierNameRecords' | 'verifierNamePayTo' | 'verifierNameOwner' | 'verifierNameForget' | 'verifierIpfsGet' | 'verifierIpfsFolder' | 'verifierIpfsPins' | 'verifierIpfsPublish' | 'verifierSwarmGet' | 'verifierRecordFetch'>

/** What the modules say a read of IPFS or Swarm may return. */
export const MAX_READ_BYTES = MAX_CODE_READ_BYTES

export interface BuiltinEnvironment {
  readonly now: () => number
  /** The router's answer for a context it handed out, `StandardRouter.partiesOf`. */
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
  /** Whether `origin` is an installed app the person routed through a tunnel. The verifier host carries no app's route, so a read made for it would leave from this computer's own address. */
  readonly routedApp: (origin: string) => boolean
  /** Whether the light client is switched off, by the person's setting or by a run started without it: the verifier host then answers every read `unavailable`. Absent, it is on. */
  readonly lightClientOff?: () => boolean
  /** Remembers, for the person's Uses page, which source answered `caller`'s call of a group of `code`. */
  readonly noteServed?: (caller: Principal, code: string, group: string, name: string) => void
  /** Notes how a read of logs over a range of blocks ended, for the report: a count by chain and outcome, nothing a caller asked. */
  readonly noteLogRead?: NoteLogRead
  /** Whether `principal` is the principal of an AI agent, as the person's registry says. A lookup it makes follows no offchain gateway; without it no caller is one. */
  readonly isAgent?: (principal: Principal) => boolean
  /** Whether `principal` is the principal of a protocol integration, as the person's registry says. The name it looks up is the one an address wrote, so its lookup follows no offchain gateway either; without it no caller is one. */
  readonly isProtocol?: (principal: Principal) => boolean
  /** Notes how a lookup of a name ended, for the report: a count by ending, nothing a caller asked. */
  readonly noteNameLookup?: NoteNameLookup
  /** Shows a folder the caller keeps in a preview tab (`../../preview/`); without it `previewOpen` is unavailable. */
  readonly previews?: PreviewOpener
  /** Runs a folder the caller keeps in a view nobody sees and says what it showed (`../../preview/`); without it `previewInspect` is unavailable. */
  readonly inspections?: PreviewInspector
  /** Runs a folder the caller hands in as a CAR in a view nobody sees, keeping nothing of it (`../../preview/`); without it `previewInspectFolder` is unavailable. */
  readonly folderInspections?: FolderInspector
}

/** Whom the call serves; a context the router did not hand out serves no one, and the call is `unavailable`. */
export function servedBy (env: BuiltinEnvironment, context: ProviderContext): ServedParties {
  const parties = env.partiesOf(context)
  if (parties === undefined) throw fail('unavailable', 'no provider can answer this call now')
  return parties
}

/**
 * Whom the call serves, for a provider that asks the verifier host: a call that serves a routed app, as the caller or as the party of
 * the chain, is `unavailable`, since the host would answer it on the direct route, and an offchain lookup or a peer it reaches would
 * see the address the tunnel hides.
 */
export function servedForHost (env: BuiltinEnvironment, context: ProviderContext): ServedParties {
  const parties = servedBy(env, context)
  for (const party of [parties.caller, parties.onBehalfOf]) {
    const origin = party === undefined ? undefined : originOf(party)
    if (origin !== undefined && env.routedApp(origin)) throw fail('unavailable', 'no provider can answer this call now')
  }
  return parties
}

/** The AI agent the call serves: the caller when it is one, else the party the chain serves; none when neither is. A call that serves none is asked of no one. */
export function agentServed (env: BuiltinEnvironment, parties: ServedParties): Principal | undefined {
  if (env.isAgent === undefined) return undefined
  return [parties.caller, parties.onBehalfOf].find((party): party is Principal => party !== undefined && env.isAgent?.(party) === true)
}

/** The protocol integration the call serves, as `agentServed` finds an agent: the caller when it is one, else the party the chain serves. */
export function protocolServed (env: BuiltinEnvironment, parties: ServedParties): Principal | undefined {
  if (env.isProtocol === undefined) return undefined
  return [parties.caller, parties.onBehalfOf].find((party): party is Principal => party !== undefined && env.isProtocol?.(party) === true)
}

/** Milliseconds the call has left, at least 1: the host is given the context's own deadline, never a longer one. */
export function msLeft (env: BuiltinEnvironment, context: ProviderContext): number {
  return Math.max(1, context.deadlineAt - env.now())
}

/** The origin whose tunnel a read follows: that of a site, or of the site an integration came from; the browser's own caller has none. */
export function originOf (caller: Principal): string | undefined {
  const parsed = parsePrincipal(caller)
  return parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : undefined
}

/**
 * The origin whose route a read follows: that of the party the chain serves, and else that of the caller. A read an integration makes inside a
 * site's call is the site's, so it leaves the way the site's reads do, never the way the integration's own site does.
 */
export function routeOriginOf (parties: ServedParties): string | undefined {
  return (parties.onBehalfOf === undefined ? undefined : originOf(parties.onBehalfOf)) ?? originOf(parties.caller)
}

/**
 * The context a provider of the browser's own gives the calls it makes inside the call it serves (a call's `parent`, a channel's `serves`): the chain's caller and the principal at its root as
 * `parties` has them, so a call made inside it stays in the chain it serves. A context that dropped the root would make the caller of this call the root of the calls inside it, and the space
 * those keep in would be the caller's, not the site's whose call it is (`hostedPartitionOf`).
 */
export function chainContextOf (parties: ServedParties, onBehalfOf: string, serving: { readonly depth: number, readonly deadlineAt: number }): CallContext {
  return { caller: parties.caller, ...(parties.root === undefined ? {} : { root: parties.root }), onBehalfOf, ...(parties.sender === undefined ? {} : { sender: parties.sender }), depth: serving.depth, deadlineAt: serving.deadlineAt }
}

/** A refusal is the request's fault (`invalid`), a source that could not serve or lied is `unavailable` so the next provider may answer, and a size limit stays one. */
export function codeFailureCode (failure: CodeFailure): OrivonErrorCode {
  switch (failure) {
    case 'refused': return 'invalid'
    case 'limit': return 'limit'
    default: return 'unavailable'
  }
}

/**
 * Throws what a failed reply of the host means to a page; the reason the host gave stays out of it. `words` are one of the browser's own sentences: an `unavailable` says them to the
 * asker (`../failure-words.ts`), and for a `limit` or an `invalid` they are one of the closed set of `../page-words.ts`, which the router passes on.
 */
export function failedWith (code: OrivonErrorCode, words?: string): never {
  if (code === 'unavailable' && words !== undefined) throw failedSaying(words)
  throw fail(code, words ?? (code === 'invalid' ? 'the request was refused' : code === 'limit' ? 'the answer is over the limit' : 'no provider can answer this call now'))
}

/** `failedWith` for a request to the node that keeps files: an `unavailable` carries the host's reason when it is one of the closed words of `keep-words.ts` (the setting that is off, the space that is full), and no other reason. */
export function keepFailedWith (reply: { readonly failure: CodeFailure, readonly reason: string }): never {
  const code = codeFailureCode(reply.failure)
  return failedWith(code, code === 'unavailable' ? keepWordsOf(reply.reason) : undefined)
}
