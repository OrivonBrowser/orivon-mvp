// What a host's channel allows an integration to ask: of the chain's `call`, and on its own behalf while it answers a call in a tunnel. No Electron.
import { NAMES_CODES } from '../../protocols/verifier-host/name-resolver-protocol.js'

/** The official codes whose `call` takes `options.ccipRead`; a test holds this to their modules. */
export const CCIP_CALL_CODES: ReadonlySet<string> = new Set(['ETH_NET_0_1', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1'])

/**
 * What an integration may ask of the `call` of a chain in `CCIP_CALL_CODES`: never to follow an off-chain lookup. Reading the chain is free for any
 * consumer only while the node reaches nothing but the chain, and a lookup is an address the contract chose. A name resolver that is
 * answering a call is the one kind that may ask for it (`followsLookups`): following a name's lookup is how a name whose records sit
 * off the chain is read, and the router still hands `ccipRead: false` to a chain an AI agent or a protocol integration roots. A resolver asks
 * for it by naming `ccipRead: true`; one that names nothing is handed false.
 */
export function withoutCcipRead (module: string | undefined, fn: string, args: readonly unknown[], followsLookups = false): readonly unknown[] {
  if (module === undefined || !CCIP_CALL_CODES.has(module) || fn !== 'call' || args.length === 0 || args.length > 3) return args
  const options = args[2]
  if (options !== undefined && (typeof options !== 'object' || options === null || Array.isArray(options))) return args
  const asked = followsLookups && (options as { ccipRead?: unknown } | undefined)?.ccipRead === true
  return [args[0], args[1] ?? 'latest', { ...(options as object | undefined), ccipRead: asked }]
}

/** Whether a host that provides these codes is a name resolver: it provides a code a name is looked up through. */
export const resolvesNames = (provides: readonly string[]): boolean => provides.some((code) => (NAMES_CODES as readonly string[]).includes(code))

/**
 * The tunnel of a call a name resolver's host is answering that the host is not an instance on (`leaves`: its `route`, none for the own host), or undefined: a request on the integration's own behalf
 * made meanwhile would leave from this computer, carrying the name the website asked.
 */
export function tunnelNotLeftBy (served: readonly { readonly tunnel?: string }[], leaves: string | undefined): string | undefined {
  return served.find((context) => context.tunnel !== undefined && context.tunnel !== leaves)?.tunnel
}
