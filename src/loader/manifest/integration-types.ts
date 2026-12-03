// The members each integration type adds to the common ones (contracts/integrations.ts), read
// and checked. `integrations.ts` owns the key lists the parity guard reads, the common members
// and the Account type; this file holds the other seventeen, each returning only its own members.

import type { IntegrationType } from '../../contracts/index.js'
import { LIBRARY_ID_PATTERN } from '../../integrations/library-ref.js'
import { LOADING_DETAIL_LIMIT, LOADING_TITLE_LIMIT, SCHEME } from '../../protocols/protocol.js'
import { recordTypeDefinition } from '../../standards/record-types/index.js'
import { validateSchemeName } from './capabilities.js'
import { address, bundlePath, checkStandardCode, compact, httpsUrl, optionalText, present, requiredText, sha256, skip, standardCode, stringList } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'
import { readNameCallContracts } from './name-call-contracts.js'

/** A dot and a label (`.sol`, `.com`), or `*`, every top-level domain no other resolver names. */
const NAMESPACE = /^(?:\.[a-z0-9-]{1,63}|\*)$/
/** The code of the account a name is paid to. It looks no name up, so a resolver lists it beside a code that does. */
const PAYMENT_CODE = 'NAMES_PAY_0_1'
/** The names codes a resolver may list: every official standard of kind `name-resolution`, which a test reads against the official modules. */
export const NAMES_CODES: readonly string[] = ['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3', PAYMENT_CODE]
const LOOKUP_CODES: readonly string[] = NAMES_CODES.filter((code) => code !== PAYMENT_CODE)
const orList = (items: readonly string[]): string => `${items.slice(0, -1).join(', ')} or ${items.at(-1) ?? ''}`
const LEG = /^[a-z][a-z0-9-]{0,31}:[A-Za-z0-9_.>-]{1,64}$/
const OUTPUT_KIND = /^[a-z][a-z0-9-]{0,31}$/
const MAX_OUTPUTS = 16

function booleanFlag (raw: Fields, path: string, key: string): boolean | undefined {
  const value = present(raw, key)
  if (value === undefined) return undefined
  if (typeof value !== 'boolean') reject(`${path}.${key} must be true or false, got ${describeValue(value)}`)
  return value
}

function codes (raw: Fields, path: string): Fields {
  return { codes: stringList(raw, path, 'codes', checkStandardCode, true) }
}

function libraryId (raw: Fields, path: string): string {
  const value = present(raw, 'library')
  if (typeof value !== 'string' || !LIBRARY_ID_PATTERN.test(value)) reject(`${path}.library must be lib.<name>@<semver>, got ${describeValue(value)}`)
  return value
}

function searchUrl (raw: Fields, path: string): string {
  const url = httpsUrl(raw, path, 'url', true) as string
  if (url.split('%s').length !== 2) reject(`${path}.url must carry the query exactly once, as %s: ${describeValue(url)}`)
  return url
}

/** A scheme becomes a label of the host `<name>.<scheme>.orivon`, so it is stricter than the RFC 3986 grammar a link scheme follows. */
function protocolScheme (scheme: string, at: string): void {
  if (!SCHEME.test(scheme)) reject(`${at} must be a lower-case letter, then lower-case letters and digits, at most 31 characters in all, got ${describeValue(scheme)}`)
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

const ORIGIN_ONLY = /^https:\/\/[^/?#]+\/?$/

/** The fence dials port 443 only, except for a server on this computer in a test build, so any other port on another host could never be reached. */
function nonDefaultPortOffComputer (endpoint: string): boolean {
  const { port, hostname } = new URL(endpoint)
  return port !== '' && hostname !== 'localhost' && hostname !== '127.0.0.1' && hostname !== '[::1]'
}

/** Readers for every type but `account`, keyed by `type`. */
export const TYPE_READERS: Readonly<Record<Exclude<IntegrationType, 'account'>, (raw: Fields, path: string) => Fields>> = {
  crypto: codes,
  'address-list': codes,
  payment: (raw, path) => ({
    legs: stringList(raw, path, 'legs', (leg, at) => { if (!LEG.test(leg)) reject(`${at} must look like atomic-swap:BTC>XMR, got ${describeValue(leg)}`) }, true)
  }),
  'network-node': (raw, path) => compact({ ...codes(raw, path), local: booleanFlag(raw, path, 'local'), runner: bundlePath(raw, path, 'runner') }),
  tunnel: (raw, path) => ({
    kinds: stringList(raw, path, 'kinds', (kind, at) => { if (kind !== 'tcp' && kind !== 'udp') skip(`${at} must be "tcp" or "udp", got ${describeValue(kind)}`) }, true)
  }),
  'name-resolution': (raw, path) => {
    const namespaces = stringList(raw, path, 'namespaces', (item, at) => { if (!NAMESPACE.test(item)) reject(`${at} must be a dot and a lower-case label such as ".sol", or "*" for every other name, got ${describeValue(item)}`) }, true)
    const codes = stringList(raw, path, 'codes', (item, at) => { if (!NAMES_CODES.includes(item)) reject(`${at} must be ${orList(NAMES_CODES)}, got ${describeValue(item)}`) })
    // The names of a namespace load through its resolver's lookup code, so a row that answers payments alone would answer nothing else for the whole group.
    if (codes?.includes(PAYMENT_CODE) === true && !codes.some((code) => LOOKUP_CODES.includes(code))) reject(`${path}.codes lists ${PAYMENT_CODE} without ${orList(LOOKUP_CODES)}: list one beside it, so the resolver answers the pages of its names as well as their payments`)
    // Only the form is read here; the install vets what a declaration claims and bears it out against the chain.
    return compact({ namespaces, codes, contracts: readNameCallContracts(raw, path) })
  },
  'data-gathering': (raw, path) => {
    const records = stringList(raw, path, 'records', (item, at) => { if (recordTypeDefinition(item) === undefined) skip(`${at} is not a record type this Orivon defines: ${describeValue(item)}`) }, true)
    const endpoint = httpsUrl(raw, path, 'endpoint')
    // An IPFS or Swarm source is asked for blocks at paths of its own, so the declaration names the server, never a page of it.
    if (endpoint !== undefined && records?.some((record) => record === 'ipfs' || record === 'bzz') && (!ORIGIN_ONLY.test(endpoint) || nonDefaultPortOffComputer(endpoint))) reject(`${path}.endpoint must be the address of a server alone on the default port, such as https://host, got ${describeValue(endpoint)}`)
    return compact({ records, endpoint })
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
  search: (raw, path) => compact({ url: searchUrl(raw, path), suggest: httpsUrl(raw, path, 'suggest') }),
  'link-scheme': (raw, path) => ({ schemes: stringList(raw, path, 'schemes', (scheme, at) => { validateSchemeName(scheme, at) }, true) }),
  // The page the person asks the agent through: every agent has one, so a manifest without it is refused rather than installed unopenable.
  'ai-agent': (raw, path) => {
    if (present(raw, 'panel') === undefined) reject(`${path}.panel is required: an AI agent the person cannot open has nothing to be asked through`)
    return { panel: bundlePath(raw, path, 'panel', true) }
  },
  protocol: (raw, path) => compact({
    schemes: stringList(raw, path, 'schemes', protocolScheme, true),
    followsNames: followsNames(raw, path),
    loadingScreen: loadingScreen(raw, path)
  })
}
