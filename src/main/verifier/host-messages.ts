// Runtime shape checks for everything the verifier host posts to main over
// the utility process's parent port. The host runs every untrusted parser
// this app has (the light client's WebAssembly, CCIP-Read answers, IPNS
// protobuf, dag-pb, DNS-over-HTTPS JSON), so a bug in one of them must not
// let a malformed or hostile message be treated as a trusted `FromHost` --
// or a 'reply's `value` as the `SiteProvenance`/`LightClientState` its
// request's kind promises -- merely because `protocol.ts` says it is one.

import { BLOCK_ROOT_PATTERN, isHeaderPairs } from '../../protocols/verifier-host/protocol.js'
import type { FromHost, HostReplies, HostRequest, LightClientState, SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import type { ContentPointer, ContentRoot, PointerStep, Provenance, ResolutionFailure } from '../../protocols/resolution/records.js'
import { LIGHT_CLIENT_FAILURES } from '../../protocols/verifier-host/light-client/helios-errors.js'
import { SERVER_OUTCOMES, SERVER_ROLES } from '../../protocols/verifier-host/light-client/server-tally.js'
import type { ServerCounts } from '../../protocols/verifier-host/light-client/server-tally.js'
import type { DdocReport, Refusal } from '../../protocols/resolution/providers.js'
import { MAX_FAILURE_MESSAGE, MAX_SIGN_IN_REALM } from '../../protocols/local-node/protocol.js'
import type { FromNode, SignInAsk } from '../../protocols/local-node/protocol.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { DECIMAL } from './verifier-store.js'

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** A count that cannot be negative or fractional; a hostile host cannot make main hold a huge or odd number. */
function isCount (value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isDecimal (value: unknown): value is string {
  return typeof value === 'string' && DECIMAL.test(value)
}

function isReadonlyArray<T> (value: unknown, item: (v: unknown) => v is T): value is readonly T[] {
  return Array.isArray(value) && value.every(item)
}

function isContentPointer (value: unknown): value is ContentPointer {
  if (!isRecord(value)) return false
  switch (value.kind) {
    case 'ipfs': return typeof value['cid'] === 'string'
    case 'swarm': return typeof value['cid'] === 'string'
    case 'ipns-key': return typeof value['key'] === 'string'
    case 'dnslink': return typeof value['domain'] === 'string'
    case 'unsupported': return typeof value['protocol'] === 'string'
    default: return false
  }
}

function isProvenance (value: unknown): value is Provenance {
  if (!isRecord(value)) return false
  switch (value.via) {
    case 'chain': return typeof value['block'] === 'number' && typeof value['offchain'] === 'boolean'
    case 'dns': return typeof value['domain'] === 'string'
    case 'address': return true
    case 'fixture': return true
    default: return false
  }
}

function isContentRoot (value: unknown): value is ContentRoot {
  return isRecord(value) && (value.kind === 'ipfs' || value.kind === 'swarm') && typeof value['cid'] === 'string'
}

function isPointerStep (value: unknown): value is PointerStep {
  if (!isRecord(value)) return false
  switch (value.step) {
    case 'contenthash': return typeof value['name'] === 'string' && isContentPointer(value['pointer']) && isProvenance(value['provenance'])
    case 'ipns-record': return typeof value['key'] === 'string' && typeof value['sequence'] === 'bigint' && typeof value['target'] === 'string'
    case 'dnslink': return typeof value['domain'] === 'string' && typeof value['target'] === 'string'
    case 'swarm-feed': return typeof value['owner'] === 'string' && typeof value['topic'] === 'string' && typeof value['index'] === 'bigint' && typeof value['target'] === 'string'
    default: return false
  }
}

function isRefusal (value: unknown): value is Refusal {
  return isRecord(value) && typeof value['source'] === 'string' && typeof value['resource'] === 'string'
}

function isDdocReport (value: unknown): value is DdocReport {
  if (!isRecord(value) || !isReadonlyArray(value['refusals'], isRefusal)) return false
  if (value.status === 'met') return true
  if (value.status === 'failed') return typeof value['resource'] === 'string'
  return false
}

function isServedFrom (value: unknown): boolean {
  return isRecord(value) && (value.kind === 'node' || value.kind === 'gateways') && (value['reason'] === undefined || typeof value['reason'] === 'string')
}

function isSiteProvenance (value: unknown): value is SiteProvenance {
  return isRecord(value) &&
    typeof value['host'] === 'string' &&
    typeof value['resolver'] === 'string' &&
    isContentRoot(value['root']) &&
    isReadonlyArray(value['pointers'], isPointerStep) &&
    isDdocReport(value['ddoc']) &&
    typeof value['mountedAt'] === 'number' &&
    (value['servedFrom'] === undefined || isServedFrom(value['servedFrom']))
}

function isLead (value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isFinite(value))
}

const PAGE_FAILURES: Readonly<Record<ResolutionFailure, true>> = { 'invalid-name': true, 'not-found': true, unsupported: true, 'not-synced': true, unverifiable: true, unavailable: true }

function isServerCounts (value: unknown): value is ServerCounts {
  return isRecord(value) && (SERVER_ROLES as readonly unknown[]).includes(value['role']) && isCount(value['place']) &&
    SERVER_OUTCOMES.every((outcome) => isCount(value[outcome]))
}

function isLightClientState (value: unknown): value is LightClientState {
  if (!isRecord(value)) return false
  switch (value.state) {
    case 'off': return true
    case 'starting': return true
    case 'syncing': return typeof value['since'] === 'number'
    case 'synced': return typeof value['block'] === 'number' && typeof value['at'] === 'number' && (value['olderHeadMinutes'] === undefined || isCount(value['olderHeadMinutes'])) && isLead(value['clockLeadMs']) && (value['clockLeadBroad'] === undefined || value['clockLeadBroad'] === true)
    case 'failed': return typeof value['reason'] === 'string' && (value['retryAt'] === undefined || typeof value['retryAt'] === 'number') && (value['bootstrapMissing'] === undefined || value['bootstrapMissing'] === true) && (value['ownServersFailed'] === undefined || value['ownServersFailed'] === true) && (value['code'] === undefined || (LIGHT_CLIENT_FAILURES as readonly unknown[]).includes(value['code'])) && isLead(value['clockLeadMs'])
    default: return false
  }
}

/** The most the host may hand the shell in one request: its HTTP parser already bounds a request, and main does not rely on that. */
const MAX_METHOD = 32
const MAX_RELAYED_URL = 16 * 1024
/** The longest name a DNS name may be. */
const MAX_ASKED_HOST = 253

/** A top-level-domain name in the spelling `servedName` reads it as, and a scheme some built-in protocol serves. */
function isNameScheme (host: unknown, scheme: unknown): boolean {
  if (typeof host !== 'string' || typeof scheme !== 'string') return false
  const served = BUILTIN_ADDRESSES.servedName(host)
  return served !== undefined && served.namespace.startsWith('.') && served.name === host && BUILTIN_ADDRESSES.servesScheme(scheme)
}

/**
 * Whether `value` is the reply shape `kind`'s own request promises --
 * checked against the SAME kind the pending request was actually made
 * with, never merely "some known reply shape a different request expects".
 */
export function isHostReplyValue<K extends HostRequest['kind']> (kind: K, value: unknown): value is HostReplies[K] {
  switch (kind) {
    case 'provenance': return value === null || isSiteProvenance(value)
    case 'mount': return isSiteProvenance(value)
    case 'status': return isLightClientState(value)
    default: return false
  }
}

/**
 * Whether `message` is one of the shapes the verifier host may ever post.
 * A 'reply's own `value` is not this function's job: it is opaque here (the
 * host does not know what kind of request it is answering once the id
 * alone crosses back), and is checked once the supervisor looks up that
 * request's kind (`isHostReplyValue`).
 */
export function isFromHost (message: unknown): message is FromHost {
  if (!isRecord(message)) return false
  switch (message.type) {
    case 'listening': return typeof message['fingerprint'] === 'string'
    case 'failed': return (message['stage'] === 'start' || message['stage'] === 'listen') && typeof message['message'] === 'string'
    case 'status': return isLightClientState(message['status'])
    case 'eth-servers': return isReadonlyArray(message['servers'], isServerCounts)
    case 'beacon-reach': return typeof message['silent'] === 'boolean' && (message['cut'] === undefined || message['cut'] === true)
    case 'eth-page': return (message['result'] === 'opened' || message['result'] === 'name' || message['result'] === 'content') && isCount(message['ms']) && (message['failure'] === undefined || (typeof message['failure'] === 'string' && Object.hasOwn(PAGE_FAILURES, message['failure'])))
    case 'checkpoint': return typeof message['root'] === 'string' && BLOCK_ROOT_PATTERN.test(message['root']) && typeof message['timestamp'] === 'number'
    case 'checkpoint-aged': return true
    case 'ipns-sequence': return typeof message['key'] === 'string' && isDecimal(message['sequence'])
    case 'node-wanted': return typeof message['node'] === 'string'
    case 'shell-serves-applied': return isCount(message['seq'])
    case 'node-traffic': return typeof message['node'] === 'string' && isCount(message['active']) && isCount(message['bytes'])
    case 'swarm-feed-index': return typeof message['feed'] === 'string' && isDecimal(message['index'])
    case 'name-scheme': return isNameScheme(message['host'], message['scheme'])
    case 'relay-request': return isCount(message['id']) && typeof message['method'] === 'string' && message['method'].length <= MAX_METHOD && typeof message['url'] === 'string' && message['url'].length <= MAX_RELAYED_URL && isHeaderPairs(message['headers'])
    case 'address-lookup': return isCount(message['id']) && typeof message['host'] === 'string' && message['host'] !== '' && message['host'].length <= MAX_ASKED_HOST
    case 'relay-abort': return isCount(message['id'])
    case 'relay-wrote': return isCount(message['id']) && isCount(message['bytes'])
    case 'reply':
      if (typeof message['id'] !== 'number') return false
      if (message['ok'] === true) return 'value' in message
      if (message['ok'] === false) return typeof message['message'] === 'string'
      return false
    default: return false
  }
}

/** The longest host a node may ask a way for: a DNS name. */
const MAX_WAY_HOST = 253
const FAILURE_STAGES: ReadonlySet<unknown> = new Set(['artifact', 'compile', 'start', 'run', 'port'])

const isPort = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= 65_535

function isSignInAsk (value: unknown): value is SignInAsk {
  if (!isRecord(value) || !isRecord(value['proxy'])) return false
  const { scheme, host, port } = value['proxy']
  return (scheme === 'http' || scheme === 'https') && typeof host === 'string' && host.length <= MAX_WAY_HOST && isPort(port) &&
    (value['kind'] === 'basic' || value['kind'] === 'digest') && typeof value['realm'] === 'string' && value['realm'].length <= MAX_SIGN_IN_REALM &&
    (value['stronger'] === undefined || value['stronger'] === true) && (value['tried'] === undefined || isCount(value['tried']))
}

/** Whether `message` is one the Swarm node's process may ever post. */
export function isFromNode (message: unknown): message is FromNode {
  if (!isRecord(message)) return false
  switch (message.type) {
    case 'listening': return true
    case 'dns': {
      const reading = message['reading']
      return isRecord(reading) && (reading['lastAnswer'] === null || reading['lastAnswer'] === 'secure' || reading['lastAnswer'] === 'system') && ['changes', 'notPublic', 'wrongCertificate', 'restingMs'].every((key) => typeof reading[key] === 'number' && Number.isFinite(reading[key]) && (reading[key]) >= 0)
    }
    case 'peers': return Number.isInteger(message['count']) && (message['count'] as number) >= 0
    case 'ready': return Number.isInteger(message['peers']) && (message['peers'] as number) >= 0
    case 'failed': return FAILURE_STAGES.has(message['stage']) && typeof message['message'] === 'string' && message['message'].length <= MAX_FAILURE_MESSAGE
    case 'route-ask': return isCount(message['id'])
    case 'way-ask': return isCount(message['id']) && typeof message['host'] === 'string' && message['host'].length <= MAX_WAY_HOST && isPort(message['port'])
    case 'sign-in-ask': return isCount(message['id']) && isSignInAsk(message['ask'])
    case 'proxy-sign-in': return message['unsupported'] === undefined || message['unsupported'] === true
    case 'no-peer-reached': return true
    default: return false
  }
}
