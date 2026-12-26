// Runtime shape checks for everything the verifier host posts to main over
// the utility process's parent port. The host runs the parsers of what
// servers send (CCIP-Read answers, DNS-over-HTTPS JSON, the files a source
// gives), so a bug in one of them must not
// let a malformed or hostile message be treated as a trusted `FromHost` --
// or a 'reply's `value` as the `SiteProvenance` its
// request's kind promises -- merely because `protocol.ts` says it is one.

import { isHeaderPairs, FETCH_PARTY, LISTED_RECORD_TYPES, MAX_ANSWERED_BY, MAX_CODE_CALL_ARGS, MAX_CODE_READ_BYTES, MAX_CONTENT_TYPE, MAX_CROSS_CHECK_DIFFERED, MAX_CROSS_CHECK_PATH, MAX_CROSS_CHECKS, MAX_GATHER_MS, MAX_GATHER_PARTITION, MAX_GATHER_PATH, MAX_GATHER_READ_BYTES, MAX_GATHER_VALUE, MAX_HELD_SERVER, MAX_LOAD_ROWS, MAX_MOUNT_ID, MAX_NAME_PROTOCOL, MAX_NAME_RECORD_VALUE, MAX_NAME_RECORDS, MAX_NAMES_CALL_MS, MAX_ON_BEHALF_OF, MAX_PROVED_NAME_CHARS, MAX_SOURCE_FAILURES, MAX_SOURCE_ID, MAX_SOURCE_MESSAGE, MAX_SOURCE_NAME, NAME_HANDLE_PATTERN, PAGE_SOURCE_RECORD_TYPES, NAMES_CODES, NAMES_RESOLVE_FN, PROTOCOL_CANONICAL_NAME, VERSION_TEXT } from '../../protocols/verifier-host/protocol.js'
import { BUNDLE_HASH_PATTERN } from '../../broker/policy/pin.js'
import type { CrossCheckReport, FromHost, HostReplies, HostRequest, ProvedName, SiteProvenance } from '../../protocols/verifier-host/protocol.js'
import { DNSLINK_VALUE_TEXT, IDENTITY_TEXT, MAX_NODE_NAME, MAX_RECORD_KEY, RECORD_TYPES, isBuiltinSourceName } from '../../protocols/resolution/records.js'
import { MAX_DNSLINK_VALUES } from '../../protocols/resolution/dnslink.js'
import type { AnsweredBy, ContentIdentity, ContentRoot, NameRecord, PointerStep, Provenance, RecordType, ResolutionFailure, SourceChecks, SourceFailure } from '../../protocols/resolution/records.js'
import type { DdocReport, Refusal, ServedFrom } from '../../protocols/resolution/providers.js'
import { MAX_FAILURE_MESSAGE } from '../../protocols/local-node/protocol.js'
import type { FromNode } from '../../protocols/local-node/protocol.js'
import { MAX_ADDRESS_NAME, isShownScheme, ADDRESSES } from '../../protocols/address.js'
import { isRowId } from '../../protocols/resolution/load-order.js'
import { isContentPointer } from './content-pointer-check.js'
import { isHeldAtClaimedPage } from './claimed-page.js'
import { isGatherPage } from './gather-origin-check.js'
import { isProtocolAsk } from './protocol-call-check.js'
import { isCallRoute, isCount, isNodeHandles, isReadonlyArray, isRecord, isShortString } from './host-message-guards.js'
import { isLoadProgress } from './load-steps-check.js'
import { isNameOutcome } from './name-outcome-check.js'
import { ethTestSeam } from './test-seam.js'

const RECORD_TYPE_SET: ReadonlySet<unknown> = new Set<RecordType>(RECORD_TYPES)
const SOURCE_CHECKS: ReadonlySet<unknown> = new Set<SourceChecks>(['verified', 'ddoc', 'unchecked', 'unprotected'])
const FAILURES: ReadonlySet<unknown> = new Set<ResolutionFailure>(['invalid-name', 'not-found', 'unsupported', 'not-synced', 'unverifiable', 'unavailable'])

function isRecordType (value: unknown): value is RecordType {
  return RECORD_TYPE_SET.has(value)
}

/** Control and format characters (bidi overrides, zero-width joiners): text the person is shown carries none. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}]/u

/** The node that answered a read, as the host names it: its id and the name the person sees. The host proves nothing, so no word of `proven: true` is believed from it, and no node may go by the name of one of Orivon's own sources. */
export function isAnsweredBy (value: unknown): value is AnsweredBy {
  return isRecord(value) && isShortString(value['id'], MAX_NODE_NAME) && !UNSHOWABLE.test(value['id']) &&
    isShortString(value['provider'], MAX_NODE_NAME) && !UNSHOWABLE.test(value['provider']) &&
    value['proven'] === false && !isBuiltinSourceName(value['provider'])
}

function isProvenance (value: unknown): value is Provenance {
  if (!isRecord(value)) return false
  switch (value.via) {
    // The host reads no chain node and runs no light client, so it has no chain record to give: one is refused, however it names the node (pins and offers kept from earlier versions are read from disk, not through here).
    case 'chain': return false
    case 'dns': return typeof value['domain'] === 'string'
    case 'address': return true
    // A test build's fixture names, under the switch that seam runs under: no other build believes a host's word of one.
    case 'fixture': return ethTestSeam() !== undefined
    // A record an installed resolver said, as proven or not as it said, and under a name that does not pass for one of Orivon's own sources.
    case 'integration': return typeof value['proven'] === 'boolean' && (value['block'] === undefined || isCount(value['block'])) && typeof value['provider'] === 'string' && isAnsweredBy({ id: value['provider'], provider: value['provider'], proven: false }) && !isBuiltinSourceName(value['provider']) && (value['provedBy'] === undefined || isNodeHandles(value['provedBy']))
    default: return false
  }
}

function isContentRoot (value: unknown): value is ContentRoot | ContentIdentity {
  if (!isRecord(value)) return false
  if ('identity' in value) return value.kind === undefined && typeof value['identity'] === 'string' && IDENTITY_TEXT.test(value['identity'])
  return value.kind === 'ddoc' && typeof value['bundleHash'] === 'string' && BUNDLE_HASH_PATTERN.test(value['bundleHash'])
}

/** The name of the installed source that said it followed a hop: absent, or a short string the person can be shown. */
/** The longest spelling of a contract's address an integration may give: the address, a colon and a chain label. */
const MAX_ADDRESS_SPELLING = 80

const isViaSource = (value: unknown): boolean => value === undefined || (isShortString(value, MAX_SOURCE_NAME) && !UNSHOWABLE.test(value))

function isPointerStep (value: unknown): value is PointerStep {
  if (!isRecord(value)) return false
  switch (value.step) {
    case 'contenthash': return typeof value['name'] === 'string' && isContentPointer(value['pointer']) && isProvenance(value['provenance']) && (value['record'] === undefined || isRecordType(value['record']))
    case 'dnslink': return typeof value['domain'] === 'string' && typeof value['target'] === 'string' && isViaSource(value['viaSource'])
    default: return false
  }
}

/** A record as a resolver hands it over: its text key, when it has one, is a short string. */
export function isNameRecord (value: unknown): value is NameRecord {
  return isRecord(value) &&
    isRecordType(value['type']) &&
    (value['key'] === undefined || isShortString(value['key'], MAX_RECORD_KEY)) &&
    isContentPointer(value['pointer']) &&
    isProvenance(value['provenance'])
}

/** What a host asks main to remember of a name it proved: records in the shapes a resolver hands over, and small as a whole. */
export function isProvedName (value: unknown): value is ProvedName {
  return isRecord(value) &&
    isShortString(value['name'], MAX_ASKED_HOST) && isShortString(value['resolver'], MAX_SOURCE_ID) &&
    (value['row'] === undefined || isShortString(value['row'], MAX_SOURCE_ID)) && isShortString(value['servedRow'], MAX_SOURCE_ID) &&
    isReadonlyArray(value['records'], isNameRecord) && isCount(value['at']) &&
    JSON.stringify(value).length <= MAX_PROVED_NAME_CHARS
}

function isRefusal (value: unknown): value is Refusal {
  return isRecord(value) && typeof value['source'] === 'string' && typeof value['resource'] === 'string'
}

function isDdocReport (value: unknown): value is DdocReport {
  if (!isRecord(value) || !isReadonlyArray(value['refusals'], isRefusal)) return false
  if (value.status === 'met' || value.status === 'unchecked') return true
  if (value.status === 'failed') return typeof value['resource'] === 'string'
  return false
}

function isSourceFailure (value: unknown): value is SourceFailure {
  return isRecord(value) &&
    isShortString(value['source'], MAX_SOURCE_ID) &&
    isRecordType(value['record']) &&
    FAILURES.has(value['failure']) &&
    typeof value['sourceFault'] === 'boolean' &&
    typeof value['message'] === 'string' && value['message'].length <= MAX_SOURCE_MESSAGE
}

function isServedFrom (value: unknown): value is ServedFrom {
  if (!isRecord(value)) return false
  if (value['reason'] !== undefined && typeof value['reason'] !== 'string') return false
  if (value['source'] !== undefined && !isShortString(value['source'], MAX_SOURCE_ID)) return false
  if (value['record'] !== undefined && !isRecordType(value['record'])) return false
  if (value['checks'] !== undefined && !SOURCE_CHECKS.has(value['checks'])) return false
  if (value['via'] !== undefined && !isServedVia(value['via'])) return false
  if (value['checkedBy'] !== undefined && !isSiteSource(value['checkedBy'])) return false
  if (value['keyedBy'] !== undefined && !isSiteSource(value['keyedBy'])) return false
  const failed = value['failed']
  return failed === undefined || (Array.isArray(failed) && failed.length <= MAX_SOURCE_FAILURES && failed.every(isSourceFailure))
}

function isSiteRow (value: unknown): boolean {
  return isRecord(value) && isShortString(value['row'], MAX_SOURCE_ID) && isRecordType(value['record'])
}

/** A report of comparing a site's files with a second source: counts within the caps, and paths the person is shown that carry no control character. */
function isCrossCheckReport (value: unknown): value is CrossCheckReport {
  return isRecord(value) &&
    (value['with'] === undefined || isShortString(value['with'], MAX_SOURCE_ID)) &&
    Number.isInteger(value['compared']) && (value['compared'] as number) >= 0 && (value['compared'] as number) <= MAX_CROSS_CHECKS &&
    Array.isArray(value['differed']) && value['differed'].length <= MAX_CROSS_CHECK_DIFFERED &&
    value['differed'].every((entry) => isRecord(entry) && isShortString(entry['path'], MAX_CROSS_CHECK_PATH) && !UNSHOWABLE.test(entry['path'])) &&
    (value['failed'] === undefined || (typeof value['failed'] === 'string' && value['failed'].length <= MAX_SOURCE_MESSAGE))
}

/** The source of a mount: the row that loaded it and the name the person reads. */
function isSiteSource (value: unknown): boolean {
  return isRecord(value) && isShortString(value['id'], MAX_SOURCE_ID) &&
    isShortString(value['name'], MAX_SOURCE_NAME) && !UNSHOWABLE.test(value['name'])
}

/** The integration a row read through, and the spelling it gave the address it read, which is bounded as an address is. */
function isServedVia (value: unknown): boolean {
  return isSiteSource(value) && isRecord(value) && (value['spelling'] === undefined || isShortString(value['spelling'], MAX_ADDRESS_SPELLING))
}

/** Whether a mount or provenance reply carries a `version` that is not the printable text a followed version is carried as: the field a log line names when it drops such a reply. Never the value. */
export function refusesVersion (value: unknown): boolean {
  return isRecord(value) && value['version'] !== undefined && !(typeof value['version'] === 'string' && VERSION_TEXT.test(value['version']))
}

function isSiteProvenance (value: unknown): value is SiteProvenance {
  return isRecord(value) &&
    typeof value['host'] === 'string' &&
    typeof value['resolver'] === 'string' &&
    (value['nameRow'] === undefined || (typeof value['nameRow'] === 'string' && NAME_HANDLE_PATTERN.test(value['nameRow']))) &&
    (value['source'] === undefined || isSiteSource(value['source'])) &&
    (value['root'] === undefined || isContentRoot(value['root'])) &&
    !refusesVersion(value) &&
    isReadonlyArray(value['pointers'], isPointerStep) &&
    isDdocReport(value['ddoc']) &&
    typeof value['mountedAt'] === 'number' &&
    (value['servedFrom'] === undefined || isServedFrom(value['servedFrom'])) &&
    (value['rows'] === undefined || (Array.isArray(value['rows']) && value['rows'].length <= MAX_LOAD_ROWS && value['rows'].every(isSiteRow))) &&
    (value['recordTypes'] === undefined || (Array.isArray(value['recordTypes']) && value['recordTypes'].length <= MAX_LOAD_ROWS && value['recordTypes'].every(isRecordType))) &&
    (value['crossCheck'] === undefined || isCrossCheckReport(value['crossCheck']))
}

/** Whether a `provenance` or `mount` reply credits a record to an installed resolver that is not in `known`: the host says who answered, and main alone knows who was asked. */
export function creditsUnknownResolver (kind: HostRequest['kind'], value: unknown, known: ReadonlySet<string>): boolean {
  if ((kind !== 'provenance' && kind !== 'mount') || !isRecord(value) || !Array.isArray(value['pointers'])) return false
  return value['pointers'].some((step) => isRecord(step) && isRecord(step['provenance']) && step['provenance']['via'] === 'integration' && !known.has(step['provenance']['provider'] as string))
}

const CODE_FAILURES: ReadonlySet<unknown> = new Set(['refused', 'unavailable', 'unverifiable', 'not-found', 'limit'])

/** Whether `value` is a reply to a read for a principal's code: a failure of a known kind, or a success `shaped` accepts. */
function isCodeReply (value: unknown, shaped: (reply: Record<string, unknown>) => boolean): boolean {
  if (!isRecord(value)) return false
  if (value['ok'] === false) return CODE_FAILURES.has(value['failure']) && typeof value['reason'] === 'string' && value['reason'].length <= MAX_SOURCE_MESSAGE
  return value['ok'] === true && shaped(value)
}

/** A name's record as a page may read it: a protocol or record type, and the address written as a person reads it. */
function isNameValue (value: unknown, types: (type: unknown) => boolean): boolean {
  return isRecord(value) && types(value['type']) && isShortString(value['value'], MAX_NAME_RECORD_VALUE)
}

const isProtocolName = (type: unknown): boolean => isShortString(type, MAX_NAME_PROTOCOL) && !UNSHOWABLE.test(type)
const isListedType = (type: unknown): boolean => (LISTED_RECORD_TYPES as readonly unknown[]).includes(type)

/** A name's records within the bounds `NAMES_0_1` declares, with a source the person can be told of. */
function isNameRecordsAnswer (reply: Record<string, unknown>): boolean {
  const { ownerDefault, records, provenance } = reply
  return (ownerDefault === null || isNameValue(ownerDefault, isProtocolName)) &&
    Array.isArray(records) && records.length <= MAX_NAME_RECORDS && records.every((record) => isNameValue(record, isListedType)) &&
    isRecord(provenance) && isShortString(provenance['by'], MAX_ANSWERED_BY) && !UNSHOWABLE.test(provenance['by']) &&
    typeof provenance['proven'] === 'boolean' && (provenance['block'] === undefined || isCount(provenance['block']))
}


/** A domain's DNSLink values: few, and each in the form of a value, so a lying host cannot hand the shell more than DNS could. */
function isDnslinkValuesAnswer (reply: Record<string, unknown>): boolean {
  const { values } = reply
  return Array.isArray(values) && values.length <= MAX_DNSLINK_VALUES && values.every((value) => typeof value === 'string' && DNSLINK_VALUE_TEXT.test(value))
}

/** A spelling an integration gave, in the form a host label of its origin is made from, or the words it refused with: a host that lies is believed no more than the shapes allow. */
function isCanonicalAnswer (value: unknown): boolean {
  if (!isRecord(value)) return false
  if (value['ok'] === true) return typeof value['name'] === 'string' && PROTOCOL_CANONICAL_NAME.test(value['name'])
  return value['ok'] === false && typeof value['reason'] === 'string' && value['reason'].length <= MAX_SOURCE_MESSAGE && (value['refusal'] === undefined || (typeof value['refusal'] === 'string' && value['refusal'].length <= MAX_SOURCE_MESSAGE))
}

const isFileBytes = (reply: Record<string, unknown>): boolean => reply['bytes'] instanceof Uint8Array && reply['bytes'].length <= MAX_CODE_READ_BYTES

/** A file of the content a page's fetch named: its bytes, the content type when the source gave one a page may be told, the identity the page supplied, the name of the row that served (for the person's Uses page, never the page's), and the row whose word checked the bytes when its word is the only check (what the reader is rated at decides whether main tells the page they were checked). */
const isFetched = (reply: Record<string, unknown>): boolean => isFileBytes(reply) &&
  (reply['contentType'] === undefined || (isShortString(reply['contentType'], MAX_CONTENT_TYPE) && /^[\x20-\x7e]+$/.test(reply['contentType']))) &&
  typeof reply['identity'] === 'string' && IDENTITY_TEXT.test(reply['identity']) &&
  (reply['servedBy'] === undefined || (isShortString(reply['servedBy'], MAX_SOURCE_NAME) && !UNSHOWABLE.test(reply['servedBy']))) &&
  (reply['checkedBy'] === undefined || isShortString(reply['checkedBy'], MAX_SOURCE_ID))

/** "load of <name>": the only party a wait of the host serves, and the name is a host in its punycode spelling. */
export function isOnBehalfOfLoad (value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_ON_BEHALF_OF && /^load of [a-z0-9.-]{1,253}$/.test(value)
}

/** Whom a call to a source is made for: a load of a name, or a page's fetch (`fetch for <host>`, the host in its punycode spelling). */
function isGatherParty (value: unknown): value is string {
  return isOnBehalfOfLoad(value) || (typeof value === 'string' && value.length <= MAX_ON_BEHALF_OF && FETCH_PARTY.test(value))
}

const MOUNT_ID = /^[\x21-\x7e]+$/
const PARTITION_KEY = /^[A-Za-z0-9_-]+$/

/** One call to a source that runs as a page, in the shapes of the gather group of `DATA_GATHERING_0_1`. */
function isGatherCall (value: unknown): boolean {
  if (!isRecord(value)) return false
  const mountId = (): boolean => isShortString(value['mountId'], MAX_MOUNT_ID) && MOUNT_ID.test(value['mountId'])
  switch (value.fn) {
    case 'mount': return (PAGE_SOURCE_RECORD_TYPES as readonly unknown[]).includes(value['recordType']) && isShortString(value['value'], MAX_GATHER_VALUE) &&
      isShortString(value['partition'], MAX_GATHER_PARTITION) && PARTITION_KEY.test(value['partition'])
    case 'read': return mountId() && isShortString(value['value'], MAX_GATHER_VALUE) && isShortString(value['path'], MAX_GATHER_PATH) && value['path'].startsWith('/') && isCount(value['offset']) &&
      isCount(value['length']) && value['length'] >= 1 && value['length'] <= MAX_GATHER_READ_BYTES
    case 'report': return mountId()
    default: return false
  }
}

/** Whether the host asks for the lines of the provider that answers a call: `true` or not said, never another value. */
const isProgressAsk = (value: unknown): boolean => value === undefined || value === true

/** A call the host makes to a source: a row of the load order, a load it serves, the space it is for, a time to answer in, and one call. */
function isGatherAsk (message: Record<string, unknown>): boolean {
  if (!isCount(message['id']) || !isRowId(message['row']) || !isGatherParty(message['onBehalfOf'])) return false
  if (!isShortString(message['partition'], MAX_GATHER_PARTITION) || !PARTITION_KEY.test(message['partition'])) return false
  if (!isCount(message['deadlineMs']) || message['deadlineMs'] < 1 || message['deadlineMs'] > MAX_GATHER_MS || !isGatherCall(message['call'])) return false
  const call = message['call'] as { readonly fn: string, readonly partition?: string }
  // The tunnel the load is made in is on every call, in one of the forms a website can have.
  if (!isCallRoute(message['route'])) return false
  // The origin a stamp is made from is a website's own, and only a mount's call carries it (the tunnel was checked above, on every call).
  if (!isGatherPage(call.fn, message['origin'], message['unspaced'])) return false
  // A mount names the space in its own arguments too, and the two are the one key.
  return isProgressAsk(message['progress']) && (call.fn !== 'mount' || call.partition === message['partition'])
}

/** The most the host may hand the shell in one request: its HTTP parser already bounds a request, and main does not rely on that. */
const MAX_METHOD = 32
const MAX_RELAYED_URL = 16 * 1024
/** The longest name a DNS name may be. */
const MAX_ASKED_HOST = 253
/** A host with its scheme and port. */
const MAX_ASKED_ORIGIN = MAX_ASKED_HOST + 'https://:65535'.length

/** A top-level-domain name in the spelling `servedName` reads it as. */
function isServedName (host: unknown): host is string {
  if (typeof host !== 'string') return false
  const served = ADDRESSES.servedName(host)
  return served !== undefined && served.namespace.startsWith('.') && served.name === host
}

/** A top-level-domain name in the spelling `servedName` reads it as, and what it is to be shown under: the scheme of the source its records were tried on (any word a scheme can be), `PLAIN_ORIGIN`, or none to forget it. */
function isNameScheme (host: unknown, scheme: unknown): boolean {
  return isServedName(host) && typeof scheme === 'string' && (scheme === '' || isShownScheme(scheme))
}

/** A web server as the person is told it: a short host and port with nothing in it that cannot be shown. */
function isHeldServer (value: unknown): boolean {
  return isShortString(value, MAX_HELD_SERVER) && !UNSHOWABLE.test(value)
}

/** The row of a load that was held and the name it was for: a row spelled as the table's are (a built-in id, or the id an installed integration brings; the table is not asked whether it holds it) with nothing in it that cannot be shown, since main writes it into lines its report keeps, and a name the host serves, or the integration of a claimed scheme and its page. */
function isSourceHeld (message: Record<string, unknown>): boolean {
  return (isHeldAtClaimedPage(message) ?? (isServedName(message['host']) && isRowId(message['row']) && !UNSHOWABLE.test(message['row']))) &&
    (message['server'] === undefined || isHeldServer(message['server'])) &&
    (message['node'] === undefined || (isShortString(message['node'], MAX_NODE_NAME) && !UNSHOWABLE.test(message['node']))) &&
    (message['resolver'] === undefined || (message['resolver'] === true && message['node'] !== undefined)) &&
    (message['resolverRow'] === undefined || (message['resolver'] === true && typeof message['resolverRow'] === 'string' && NAME_HANDLE_PATTERN.test(message['resolverRow']))) &&
    (message['readThrough'] === undefined || (message['resolver'] === true && isNodeHandles(message['readThrough']))) &&
    typeof message['navigation'] === 'boolean'
}

const MAX_CALL_VALUE_NODES = 1_000
const MAX_CALL_VALUE_DEPTH = 6
const MAX_CALL_TEXT = 4_096
const MAX_CALL_BYTES = 128 * 1024

/** An argument of a call to a node: plain JSON or bytes, small. The module's own shape check is the router's; this only bounds what main will look at. */
function isCallValue (value: unknown, budget: { nodes: number }, depth = 0): boolean {
  if (++budget.nodes > MAX_CALL_VALUE_NODES || depth > MAX_CALL_VALUE_DEPTH) return false
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'string') return value.length <= MAX_CALL_TEXT
  if (typeof value === 'number') return Number.isFinite(value)
  if (value instanceof Uint8Array) return value.length <= MAX_CALL_BYTES
  if (Array.isArray(value)) return value.every((item) => isCallValue(item, budget, depth + 1))
  return isRecord(value) && Object.getPrototypeOf(value) === Object.prototype && Object.values(value).every((item) => isCallValue(item, budget, depth + 1))
}

/** A call's lane is the one the protocol names, or none. */
const isCallLane = (value: unknown): boolean => value === undefined || value === 'page'

/** Whether a call is for a read made for no tab: the flag is a boolean when it is there. */
const isCallBackground = (value: unknown): boolean => value === undefined || typeof value === 'boolean'

/** The name a call to an installed resolver asks about: in its punycode spelling, and the one argument of `NAMES_0_1.resolve`. */
const isResolvedName = (value: unknown): boolean => typeof value === 'string' && /^[a-z0-9.-]{1,253}$/.test(value)

/**
 * A call to an installed name resolver (`resolve` of one name over a names code, within a deadline of its own bound), by the handle main gave it and for a load,
 * with a deadline the host may not stretch. A call over any other code is none the host may make.
 */
function isCodeCall (message: Record<string, unknown>): boolean {
  const { args, deadlineMs, code } = message
  return isCount(message['id']) && (NAMES_CODES as readonly unknown[]).includes(code) && typeof message['fn'] === 'string' && /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(message['fn']) &&
    Array.isArray(args) && args.length <= MAX_CODE_CALL_ARGS && args.every((arg) => isCallValue(arg, { nodes: 0 })) &&
    message['fn'] === NAMES_RESOLVE_FN && args.length === 1 && isResolvedName(args[0]) && isCallRoute(message['route']) &&
    typeof deadlineMs === 'number' && Number.isInteger(deadlineMs) && deadlineMs > 0 && deadlineMs <= MAX_NAMES_CALL_MS &&
    isOnBehalfOfLoad(message['onBehalfOf']) && typeof message['provider'] === 'string' && NAME_HANDLE_PATTERN.test(message['provider']) &&
    isProgressAsk(message['progress']) && isCallLane(message['lane']) && isCallBackground(message['background']) &&
    // A call for a page the person asked to open is never one made for no tab: the pair would give a lookup a page's room and keep it out of the report's count.
    !(message['lane'] === 'page' && message['background'] === true)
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
    case 'record-fetch': return isCodeReply(value, isFetched)
    case 'name-forget': return isRecord(value) && isCount(value['forgotten'])
    case 'name-records': return isCodeReply(value, isNameRecordsAnswer)
    case 'name-outcome': return isNameOutcome(value)
    case 'dnslink-values': return isCodeReply(value, isDnslinkValuesAnswer)
    case 'canonical': return isCanonicalAnswer(value)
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
    case 'shell-serves-applied': return isCount(message['seq'])
    case 'name-proved': return isServedName(message['host']) && (message['proved'] === null || isProvedName(message['proved']))
    case 'name-scheme': return isNameScheme(message['host'], message['scheme'])
    case 'source-held': return isSourceHeld(message)
    case 'load-progress': return isLoadProgress(message)
    case 'code-wait': return isCount(message['id']) && (NAMES_CODES as readonly unknown[]).includes(message['code']) && isOnBehalfOfLoad(message['onBehalfOf']) && (message['state'] === 'start' || message['state'] === 'end')
    case 'code-call': return isCodeCall(message)
    case 'code-cancel': return isCount(message['id'])
    case 'gather-call': return isGatherAsk(message)
    case 'gather-cancel': return isCount(message['id']) && (message['overdue'] === undefined || message['overdue'] === true)
    case 'protocol-call': return isProtocolAsk(message)
    case 'protocol-cancel': return isCount(message['id'])
    case 'relay-request': return isCount(message['id']) && typeof message['method'] === 'string' && message['method'].length <= MAX_METHOD && typeof message['url'] === 'string' && message['url'].length <= MAX_RELAYED_URL && isHeaderPairs(message['headers'])
    case 'proxy-lookup': return isCount(message['id']) && typeof message['origin'] === 'string' && /^https?:\/\//.test(message['origin']) && message['origin'].length <= MAX_ASKED_ORIGIN
    case 'address-lookup': return isCount(message['id']) && typeof message['host'] === 'string' && message['host'] !== '' && message['host'].length <= MAX_ASKED_HOST
    case 'reader-word': return isCount(message['id']) && isShortString(message['row'], MAX_SOURCE_ID)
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

const FAILURE_STAGES: ReadonlySet<unknown> = new Set(['artifact', 'compile', 'start', 'run', 'port'])
/** The longest function name, and the most arguments, a node may ask the chain for: the standard's own functions are shorter and take fewer. */
const MAX_CHAIN_FUNCTION_LENGTH = 40
const MAX_CHAIN_ARGS = 4

/** Whether `message` is one a local node's process may ever post. */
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
    case 'chain-call': return isCount(message['id']) && typeof message['fn'] === 'string' && message['fn'].length <= MAX_CHAIN_FUNCTION_LENGTH && Array.isArray(message['args']) && message['args'].length <= MAX_CHAIN_ARGS
    default: return false
  }
}
