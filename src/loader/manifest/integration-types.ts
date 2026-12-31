// The members each integration type adds to the common ones (contracts/integrations.ts), read
// and checked. `integrations.ts` owns the key lists the parity guard reads, the common members
// and the Account type; this file holds the other seventeen, each returning only its own members.

import { INTEGRATION_LIMITS, SEARCH_KEYWORD_PATTERN } from '../../contracts/index.js'
import type { IntegrationType } from '../../contracts/index.js'
import { LIBRARY_ID_PATTERN } from '../../integrations/library-ref.js'
import { MAX_TEMPLATE, parseTemplate } from '../../wallet/key-list.js'
import { ADDRESS_LIST_PATH_KEYS } from './integrations.js'
import { LOADING_DETAIL_LIMIT, LOADING_TITLE_LIMIT, SCHEME } from '../../protocols/protocol.js'
import { isFixedReservedScheme } from '../../protocols/reserved-names.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { validateSchemeName } from './capabilities.js'
import { address, bundlePath, checkStandardCode, compact, httpsUrl, optionalText, present, requiredText, sha256, skip, standardCode, stringList } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { UNSAFE_TEXT_CHARS, describeValue, extraKey, isRecord, reject } from './manifest.js'
import { readNameCallContracts } from './name-call-contracts.js'
import { readNameForms } from './name-forms.js'
import { readNameGateways, readProtocolGateways } from './name-gateways.js'
import { readLoadRows } from './load-rows.js'
import { readCoinAssets, readPageDoors, readSignedSends } from './crypto-members.js'

/** A dot and a label (`.sol`, `.com`), or `*`, every top-level domain no other resolver names. */
const NAMESPACE = /^(?:\.[a-z0-9-]{1,63}|\*)$/
/** The codes of the account a name is paid to and of the account that controls it. Neither looks a name's records up, so a resolver lists them beside a code that does. */
const COMPANION_CODES: readonly string[] = ['NAMES_PAY_0_1', 'NAMES_OWNER_0_1']
/** The names codes a resolver may list: every official standard of kind `name-resolution`, which a test reads against the official modules. */
export const NAMES_CODES: readonly string[] = ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3', ...COMPANION_CODES]
const LOOKUP_CODES: readonly string[] = NAMES_CODES.filter((code) => !COMPANION_CODES.includes(code))
const orList = (items: readonly string[]): string => `${items.slice(0, -1).join(', ')} or ${items.at(-1) ?? ''}`
const LEG = /^[a-z][a-z0-9-]{0,31}:[A-Za-z0-9_.@>-]{1,64}$/
const OUTPUT_KIND = /^[a-z][a-z0-9-]{0,31}$/
const MAX_OUTPUTS = 16

function booleanFlag (raw: Fields, path: string, key: string): boolean | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') reject(`${path}.${key} must be true or false, got ${describeValue(value)}`)
  return value
}

/** A flag whose only accepted value is `true`: absent means it was not asked for. */
function trueFlag (raw: Fields, path: string, key: string): true | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (value !== true) reject(`${path}.${key} must be true when present, got ${describeValue(value)}`)
  return true
}

function codes (raw: Fields, path: string): Fields {
  return { codes: stringList(raw, path, 'codes', checkStandardCode, true) }
}

function libraryId (raw: Fields, path: string): string {
  const value = present(raw, 'library')
  if (typeof value !== 'string' || !LIBRARY_ID_PATTERN.test(value)) reject(`${path}.library must be lib.<name>@<semver>, got ${describeValue(value)}`)
  return value
}

/** The longest address a search may go to; `isValidSearchTemplate` holds the person's own engines to the same length. */
const MAX_SEARCH_URL = 2048

/**
 * Whether the words typed would reach the address's host, port or credentials: judged on what the URL parser makes of the template, filled with two different words, since the parser reads
 * some spellings (a third slash after `https:`) otherwise than the text does. A template that does not parse is for the caller to refuse.
 */
export function queryChoosesServer (template: string): boolean {
  const authority = template.slice(template.indexOf('://') + 3).split(/[/?#]/, 1)[0] ?? ''
  if (authority.includes('%s')) return true
  try {
    const [one, other] = ['qq', 'zz'].map((words) => new URL(template.split('%s').join(words)))
    return one?.hostname !== other?.hostname || one?.port !== other?.port || one?.username !== other?.username || one?.password !== other?.password
  } catch {
    return false
  }
}

/**
 * Why `value` is not an address a search can be made with, or null when it is (the rule `SearchIntegration.url` states): the
 * query where `%s` stands exactly once and never in the authority, no credentials, nothing a person cannot see, and a scheme of
 * `https` or of the address grammar that the browser does not keep for itself.
 */
export function searchUrlRejection (value: string): string | null {
  if (value.length === 0 || value.length > MAX_SEARCH_URL) return `must be 1 to ${String(MAX_SEARCH_URL)} characters`
  if (UNSAFE_TEXT_CHARS.test(value) || /\s/.test(value)) return 'must not contain whitespace or an unsafe character (a control code, bidi override or zero-width character)'
  const schemeEnd = value.indexOf('://')
  const scheme = schemeEnd === -1 ? '' : value.slice(0, schemeEnd)
  if (scheme !== 'https' && (!SCHEME.test(scheme) || isFixedReservedScheme(scheme))) return 'must start with https:// or with the lower-case scheme of an address Orivon opens, which is not one the browser keeps for itself'
  if (value.split('%s').length !== 2) return 'must carry the query exactly once, as %s'
  const authority = value.slice(schemeEnd + 3).split(/[/?#]/, 1)[0] ?? ''
  if (queryChoosesServer(value)) return 'must not carry the query in the host: a typed search must never choose which server is contacted'
  if (authority.includes('@')) return 'must not carry a user name or password'
  try {
    if (new URL(value.replace('%s', 'x')).hostname === '') return 'must name a host'
  } catch {
    return 'is not an absolute URL'
  }
  return null
}

function searchUrl (raw: Fields, path: string): string {
  const value = present(raw, 'url')
  if (value === undefined) reject(`${path}.url is required`)
  if (typeof value !== 'string') reject(`${path}.url must be a string, got ${describeValue(value)}`)
  const problem = searchUrlRejection(value)
  if (problem !== null) reject(`${path}.url ${problem}: ${describeValue(value)}`)
  return value
}

/** The word typed before a query, or undefined when absent. One outside the grammar is a member this build does not read, so its entry is skipped. */
function searchKeyword (raw: Fields, path: string): string | undefined {
  const value = present(raw, 'keyword')
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length === 0 || value.length > INTEGRATION_LIMITS.keywordLength || !SEARCH_KEYWORD_PATTERN.test(value)) {
    skip(`${path}.keyword must be 1-${String(INTEGRATION_LIMITS.keywordLength)} letters, digits, dots, underscores or hyphens, got ${describeValue(value)}`)
  }
  return value
}

/** The address-bar mode, or undefined when absent (the engine serves `web2`). A mode this build does not have skips the entry. */
function searchMode (raw: Fields, path: string): 'web2' | 'web3' | undefined {
  const value = present(raw, 'mode')
  if (value === undefined) return undefined
  if (value !== 'web2' && value !== 'web3') skip(`${path}.mode must be "web2" or "web3", got ${describeValue(value)}`)
  return value
}

/** A scheme becomes a label of the host `<name>.<scheme>.orivon`, so it is stricter than the RFC 3986 grammar a link scheme follows. */
function protocolScheme (scheme: string, at: string): void {
  if (!SCHEME.test(scheme)) reject(`${at} must be a lower-case letter, then lower-case letters and digits, at most 31 characters in all, got ${describeValue(scheme)}`)
}

/** What a link scheme's links are opened for besides an app: only a payment, which needs the page that reads them. */
function linkOpens (raw: Fields, path: string): 'payment' | undefined {
  const opens = present(raw, 'opens')
  if (opens === undefined) return undefined
  if (opens !== 'payment') reject(`${path}.opens must be "payment" when present, got ${describeValue(opens)}`)
  if (present(raw, 'entry') === undefined) reject(`${path}.entry is required when opens is "payment": it is the page that reads the links`)
  return 'payment'
}

function followsNames (raw: Fields, path: string): true | undefined {
  const value = present(raw, 'followsNames')
  if (value === undefined) return undefined
  if (value !== true) reject(`${path}.followsNames must be true when present, got ${describeValue(value)}`)
  return true
}

function loadingScreen (raw: Fields, path: string): Fields | undefined {
  const value = present(raw, 'loadingScreen')
  if (value === undefined) return undefined
  const at = `${path}.loadingScreen`
  if (!isRecord(value)) return reject(`${at} must be an object, got ${describeValue(value)}`)
  const extra = extraKey(value, ['title', 'detail'])
  if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
  return compact({ title: requiredText(value, at, 'title', LOADING_TITLE_LIMIT), detail: optionalText(value, at, 'detail', LOADING_DETAIL_LIMIT) })
}

/** A record type this Orivon defines that is not a web server's, as a protocol's `identity` and `readsEndpoints` name it. */
function recordTypeName (value: string, at: string): void {
  if (recordTypeDefinition(value) === undefined || value === 'https' || value === 'http') reject(`${at} must be a record type this Orivon defines that is not a web server's, got ${describeValue(value)}`)
}

function protocolMembers (raw: Fields, path: string): Fields {
  const rows = readLoadRows(raw, path)
  const identity = present(raw, 'identity')
  if (identity !== undefined && (typeof identity !== 'string' || recordTypeDefinition(identity) === undefined)) reject(`${path}.identity must be a record type this Orivon defines, got ${describeValue(identity)}`)
  const readsEndpoints = stringList(raw, path, 'readsEndpoints', recordTypeName)
  // A server another integration names is read only for the record types the protocol's own rows load.
  for (const type of readsEndpoints ?? []) {
    if (!(rows ?? []).some((row) => row['record'] === type)) reject(`${path}.readsEndpoints lists ${type}, which none of its loadRows loads`)
  }
  const schemes = stringList(raw, path, 'schemes', protocolScheme, true)
  return compact({
    schemes,
    followsNames: followsNames(raw, path),
    loadingScreen: loadingScreen(raw, path),
    loadRows: rows,
    identity,
    readsEndpoints,
    gateways: readProtocolGateways(raw, path, schemes ?? [])
  })
}

const ORIGIN_ONLY = /^https:\/\/[^/?#]+\/?$/

/** The fence dials port 443 only, except for a server on this computer in a test build, so any other port on another host could never be reached. */
function nonDefaultPortOffComputer (endpoint: string): boolean {
  const { port, hostname } = new URL(endpoint)
  return port !== '' && hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]'
}

/** Readers for every type but `account`, keyed by `type`. */
export const TYPE_READERS: Readonly<Record<Exclude<IntegrationType, 'account'>, (raw: Fields, path: string) => Fields>> = {
  crypto: (raw, path) => {
    const own = codes(raw, path)
    const listed = own.codes as readonly string[] | undefined ?? []
    const assets = readCoinAssets(raw, path)
    return compact({ ...own, page: readPageDoors(raw, path, listed), assets, sends: readSignedSends(raw, path, listed, assets ?? []) })
  },
  'address-list': (raw, path) => {
    const own = codes(raw, path)
    return compact({ ...own, paths: readListPaths(raw, path, own.codes as readonly string[] | undefined ?? []) })
  },
  payment: (raw, path) => ({
    legs: stringList(raw, path, 'legs', (leg, at) => { if (!LEG.test(leg)) reject(`${at} must look like atomic-swap:BTC>XMR, got ${describeValue(leg)}`) }, true)
  }),
  'network-node': (raw, path) => compact({ ...codes(raw, path), local: booleanFlag(raw, path, 'local'), runner: bundlePath(raw, path, 'runner'), tunnelOnly: trueFlag(raw, path, 'tunnelOnly') }),
  tunnel: (raw, path) => ({
    kinds: stringList(raw, path, 'kinds', (kind, at) => { if (kind !== 'tcp' && kind !== 'udp') skip(`${at} must be "tcp" or "udp", got ${describeValue(kind)}`) }, true)
  }),
  'name-resolution': (raw, path) => {
    const namespaces = stringList(raw, path, 'namespaces', (item, at) => { if (!NAMESPACE.test(item)) reject(`${at} must be a dot and a lower-case label such as ".sol", or "*" for every other name, got ${describeValue(item)}`) }, true)
    const codes = stringList(raw, path, 'codes', (item, at) => { if (!NAMES_CODES.includes(item)) reject(`${at} must be ${orList(NAMES_CODES)}, got ${describeValue(item)}`) })
    // The names of a namespace load through its resolver's lookup code, so a row that answers payments or owners alone would answer nothing else for the whole group.
    const companion = codes?.find((code) => COMPANION_CODES.includes(code))
    if (companion !== undefined && !codes?.some((code) => LOOKUP_CODES.includes(code))) reject(`${path}.codes lists ${companion} without ${orList(LOOKUP_CODES)}: list one beside it, so the resolver answers the pages of its names as well as ${companion === 'NAMES_PAY_0_1' ? 'their payments' : 'who controls them'}`)
    // Only the form is read here; the install vets what a declaration claims and bears it out against the chain.
    return compact({ namespaces, codes, contracts: readNameCallContracts(raw, path), gateways: readNameGateways(raw, path, namespaces ?? []), writtenAs: readNameForms(raw, path, namespaces ?? []) })
  },
  'data-gathering': (raw, path) => {
    const records = stringList(raw, path, 'records', (item, at) => { if (recordTypeDefinition(item) === undefined) skip(`${at} is not a record type this Orivon defines: ${describeValue(item)}`) }, true)
    const endpoint = httpsUrl(raw, path, 'endpoint')
    // A source of records only a block-hashing reader checks (`readerChecks` in the record types' data) is asked for blocks at paths of its own, so the declaration names the server, never a page of it.
    if (endpoint !== undefined && records?.some((record) => recordTypeDefinition(record)?.readerChecks === true) && (!ORIGIN_ONLY.test(endpoint) || nonDefaultPortOffComputer(endpoint))) reject(`${path}.endpoint must be the address of a server alone on the default port, such as https://host, got ${describeValue(endpoint)}`)
    return compact({ records, endpoint, loadRows: readLoadRows(raw, path, records) })
  },
  'web3-score': (raw, path) => compact({
    address: address(raw, path, 'address'),
    outputs: stringList(raw, path, 'outputs', (item, at) => { if (!OUTPUT_KIND.test(item)) reject(`${at} must be a lower-case word, got ${describeValue(item)}`) }, false, MAX_OUTPUTS)
  }),
  extension: (raw, path) => ({ crx: bundlePath(raw, path, 'crx', true), hash: sha256(raw, path, 'hash', true) }),
  library: (raw, path) => ({ library: libraryId(raw, path), module: bundlePath(raw, path, 'module', true), hash: sha256(raw, path, 'hash', true) }),
  standard: (raw, path) => ({ code: standardCode(raw, path, 'code', true), module: bundlePath(raw, path, 'module', true), hash: sha256(raw, path, 'hash', true) }),
  catalogue: (raw, path) => ({ feed: address(raw, path, 'feed') }),
  dashboard: () => ({}),
  search: (raw, path) => compact({ url: searchUrl(raw, path), suggest: httpsUrl(raw, path, 'suggest'), keyword: searchKeyword(raw, path), mode: searchMode(raw, path) }),
  'link-scheme': (raw, path) => compact({ schemes: stringList(raw, path, 'schemes', (scheme, at) => { validateSchemeName(scheme, at) }, true), opens: linkOpens(raw, path) }),
  // The page the person asks the agent through: every agent has one, so a manifest without it is refused rather than installed unopenable.
  'ai-agent': (raw, path) => {
    if (present(raw, 'panel') === undefined) reject(`${path}.panel is required: an AI agent the person cannot open has nothing to be asked through`)
    return { panel: bundlePath(raw, path, 'panel', true) }
  },
  protocol: (raw, path) => protocolMembers(raw, path)
}

/** The paths of an Address list hosted as `data`, held to what an answer of a hosted list is held to. Whether a coin's keys allow a path, or has the named spelling, is the install's. */
function readListPaths (raw: Fields, path: string, codes: readonly string[]): readonly Fields[] | undefined {
  const value = present(raw, 'paths')
  if (value === undefined) return undefined
  if (!Array.isArray(value)) reject(`${path}.paths must be an array, got ${describeValue(value)}`)
  if (value.length === 0) reject(`${path}.paths must not be empty when present -- omit the field instead`)
  if (value.length > codes.length) reject(`${path}.paths has ${String(value.length)} entries, more than the list has codes`)
  const seen = new Set<string>()
  return value.map((entry: unknown, index) => {
    const at = `${path}.paths[${String(index)}]`
    if (!isRecord(entry)) return reject(`${at} must be an object, got ${describeValue(entry)}`)
    const extra = extraKey(entry, ADDRESS_LIST_PATH_KEYS)
    if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
    const code = requiredText(entry, at, 'code')
    if (!codes.includes(code)) reject(`${at}.code is not one of the list's codes: ${describeValue(code)}`)
    if (seen.has(code)) reject(`${at}.code repeats an earlier path: ${describeValue(code)}`)
    seen.add(code)
    const pathTemplate = present(entry, 'pathTemplate')
    if (typeof pathTemplate !== 'string' || pathTemplate.length > MAX_TEMPLATE || parseTemplate(pathTemplate) === null) reject(`${at}.pathTemplate must be a derivation path with exactly one {i}, got ${describeValue(pathTemplate)}`)
    return compact({ code, pathTemplate, format: optionalText(entry, at, 'format', 64) })
  })
}
