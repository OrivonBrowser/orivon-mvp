// `Manifest.integrations` (contracts/integrations.ts carries the meaning; docs/architecture/integrations.md
// the rules). Declaring an integration grants nothing, so the checks are about shape: every
// path stays inside the bundle, every code parses, every hash is 64 hexadecimal digits. A
// malformed entry of a known type rejects the manifest, as a malformed capability does; what
// is skipped and listed instead is an entry of a type this build does not know, an entry whose
// `id` or `name` is past its bound, and the whole field when it carries too many entries.

import { createHash } from 'node:crypto'
import { INTEGRATION_LIMITS, INTEGRATION_TYPES } from '../../contracts/index.js'
import type { Integration, IntegrationHosting, IntegrationType } from '../../contracts/index.js'
import { canonicalJson } from '../../standards/canonical-json.js'
import { MAX_NET_NEEDS, MAX_NET_SERVER, MAX_NET_WHY, parseNetServer } from '../../standards/net-need.js'
import { readDevices } from './devices.js'
import { readIntegrationCapabilities } from './integration-capabilities.js'
import { checkId, checkStandardCode, compact, bundlePath, present, rejectionReason, requiredText, sha256, skip, skipReason, stringList } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { TYPE_READERS } from './integration-types.js'
import { describeValue, extraKey, isRecord, reject } from './manifest.js'

/** The parity guard (scripts/guards/manifest-parity.mjs) reads these lists against `contracts/integrations.ts`, `account-descriptors.ts` and `integration-protocols.ts`. */
const INTEGRATION_BASE_KEYS = ['id', 'name', 'hosting', 'entry', 'module', 'hash', 'export', 'onTheFly', 'background', 'uses', 'capabilities', 'panel', 'icon']
const INTEGRATION_USE_KEYS = ['code', 'optional', 'why']
const INTEGRATION_NET_KEYS = ['server', 'optional', 'why']
const ACCOUNT_ALGORITHM_KEYS = ['mode', 'scheme', 'capabilities']
const ACCOUNT_KEY_KEYS = ['keyList', 'held', 'transport']
const ACCOUNT_CONTEXT_KEYS = ['chain', 'network', 'maxPayloadSize']
const ACCOUNT_DESCRIPTOR_KEYS = ['algorithm', 'key', 'context']
const ACCOUNT_INTEGRATION_KEYS = ['type', 'descriptors', 'hid', 'camera']
const CRYPTO_INTEGRATION_KEYS = ['type', 'codes']
const ADDRESS_LIST_INTEGRATION_KEYS = ['type', 'codes']
const PAYMENT_INTEGRATION_KEYS = ['type', 'legs']
const NETWORK_NODE_INTEGRATION_KEYS = ['type', 'codes', 'local', 'runner', 'net']
const TUNNEL_INTEGRATION_KEYS = ['type', 'kinds', 'net']
const NAME_RESOLUTION_INTEGRATION_KEYS = ['type', 'namespaces', 'codes', 'contracts', 'gateways']
const DATA_GATHERING_INTEGRATION_KEYS = ['type', 'records', 'endpoint', 'net', 'loadRows']
const WEB3_SCORE_INTEGRATION_KEYS = ['type', 'address', 'outputs']
const EXTENSION_INTEGRATION_KEYS = ['type', 'crx', 'hash']
const LIBRARY_INTEGRATION_KEYS = ['type', 'library', 'module', 'hash']
const STANDARD_INTEGRATION_KEYS = ['type', 'code', 'module', 'hash']
const CATALOGUE_INTEGRATION_KEYS = ['type', 'feed']
const DASHBOARD_INTEGRATION_KEYS = ['type']
const SEARCH_INTEGRATION_KEYS = ['type', 'url', 'suggest', 'keyword', 'mode']
const LINK_SCHEME_INTEGRATION_KEYS = ['type', 'schemes']
const AI_AGENT_INTEGRATION_KEYS = ['type']
const PROTOCOL_INTEGRATION_KEYS = ['type', 'schemes', 'followsNames', 'loadingScreen', 'net', 'loadRows', 'identity', 'readsEndpoints']

/** The types that open connections of their own, and so may name the servers they reach in `net`. */
const NET_TYPES: ReadonlySet<IntegrationType> = new Set<IntegrationType>(['network-node', 'tunnel', 'data-gathering', 'protocol'])

const TYPE_KEYS: Readonly<Record<IntegrationType, readonly string[]>> = {
  account: ACCOUNT_INTEGRATION_KEYS,
  crypto: CRYPTO_INTEGRATION_KEYS,
  'address-list': ADDRESS_LIST_INTEGRATION_KEYS,
  payment: PAYMENT_INTEGRATION_KEYS,
  'network-node': NETWORK_NODE_INTEGRATION_KEYS,
  tunnel: TUNNEL_INTEGRATION_KEYS,
  'name-resolution': NAME_RESOLUTION_INTEGRATION_KEYS,
  'data-gathering': DATA_GATHERING_INTEGRATION_KEYS,
  'web3-score': WEB3_SCORE_INTEGRATION_KEYS,
  extension: EXTENSION_INTEGRATION_KEYS,
  library: LIBRARY_INTEGRATION_KEYS,
  standard: STANDARD_INTEGRATION_KEYS,
  catalogue: CATALOGUE_INTEGRATION_KEYS,
  dashboard: DASHBOARD_INTEGRATION_KEYS,
  search: SEARCH_INTEGRATION_KEYS,
  'link-scheme': LINK_SCHEME_INTEGRATION_KEYS,
  'ai-agent': AI_AGENT_INTEGRATION_KEYS,
  protocol: PROTOCOL_INTEGRATION_KEYS
}

const HOSTINGS = ['page', 'component', 'data']
const HELD = ['here', 'device', 'elsewhere']
const WORD = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const INTERFACE_NAME = /^[a-z][a-z0-9:/@._-]{0,127}$/
const KEY_PATH = /^[A-Za-z0-9'/{}*_.-]{1,128}$/
/** AI-chosen bounds, provisional until a real account integration needs more. */
const MAX_DESCRIPTORS = 16
const MAX_USES = 16
const MAX_WHY = 160
const MAX_PAYLOAD = 2 ** 30

/** The start of the id of the row Orivon makes for an app a person chose to take a scheme's links. A manifest's `link-scheme` entry may not use it. */
export const CHOICE_ROW_ID_PREFIX = 'links-'

/** What a manifest's `integrations` read to: the entries that load and a note for each thing skipped. */
export interface IntegrationsRead {
  readonly integrations: readonly Integration[] | undefined
  readonly ignored: readonly string[]
}

/** SHA-256 of the declaration's canonical JSON, 64 lower-case hexadecimal digits: key order and whitespace do not change it. */
export function declarationHashOf (declaration: Integration): string {
  return createHash('sha256').update(canonicalJson(JSON.parse(JSON.stringify(declaration)))).digest('hex')
}

/** How the integration is hosted when it does not say: the type's default, and for a data gatherer what it gives to run. A type that runs as an extension has none. */
export function effectiveHosting (declaration: Integration): IntegrationHosting | undefined {
  if (declaration.type === 'extension') return undefined
  if (declaration.hosting !== undefined) return declaration.hosting
  switch (declaration.type) {
    case 'data-gathering': return declaration.entry === undefined && declaration.module === undefined ? 'data' : 'page'
    case 'library': return 'component'
    case 'web3-score': case 'standard': case 'catalogue': case 'search': return 'data'
    default: return 'page'
  }
}

/**
 * The entries that load and a note for each thing skipped. `pinned` reads a manifest an earlier build
 * installed: an entry this build refuses, or one that repeats an id, is skipped and listed like an unknown
 * type, where an install refuses the manifest.
 */
export function readIntegrations (manifest: Fields, pinned = false): IntegrationsRead {
  const raw = present(manifest, 'integrations')
  if (raw === undefined) return { integrations: undefined, ignored: [] }
  if (!Array.isArray(raw)) reject(`integrations must be an array, got ${describeValue(raw)}`)
  if (raw.length === 0) reject('integrations must not be empty when present -- omit the field instead')
  if (raw.length > INTEGRATION_LIMITS.declarations) {
    return { integrations: undefined, ignored: [`integrations has ${String(raw.length)} entries, more than the ${String(INTEGRATION_LIMITS.declarations)} allowed: the whole field is ignored`] }
  }
  const integrations: Integration[] = []
  const ignored: string[] = []
  const ids = new Set<string>()
  raw.forEach((entry: unknown, index) => {
    const path = `integrations[${String(index)}]`
    const read = pinned ? readEntryOrSkip(entry, path) : readEntry(entry, path)
    if (typeof read === 'string') { ignored.push(read); return }
    if (!pinned && read.type === 'link-scheme' && read.id.startsWith(CHOICE_ROW_ID_PREFIX)) {
      ignored.push(`${path}.id ${describeValue(read.id)} starts with "${CHOICE_ROW_ID_PREFIX}", which Orivon keeps for the row of an app the person chose: skipped`)
      return
    }
    if (ids.has(read.id)) {
      const repeated = `${path}.id repeats an earlier entry: ${describeValue(read.id)}`
      if (!pinned) reject(repeated)
      ignored.push(`${repeated}: skipped`)
      return
    }
    ids.add(read.id)
    integrations.push(read)
  })
  return { integrations: integrations.length === 0 ? undefined : integrations, ignored }
}

function readEntryOrSkip (entry: unknown, path: string): Integration | string {
  try {
    return readEntry(entry, path)
  } catch (error) {
    return `${rejectionReason(error)}: skipped`
  }
}

/** The entry, or the note saying why it is skipped. */
function readEntry (entry: unknown, path: string): Integration | string {
  if (!isRecord(entry)) return reject(`${path} must be an object, got ${describeValue(entry)}`)
  const type = present(entry, 'type')
  if (typeof type !== 'string') return reject(`${path}.type is required and must be a string, got ${describeValue(type)}`)
  if (!(INTEGRATION_TYPES as readonly string[]).includes(type)) return `${path}: type ${describeValue(type)} is not one this Orivon knows: skipped`

  const id = present(entry, 'id')
  const name = present(entry, 'name')
  if (typeof id === 'string' && id.length > INTEGRATION_LIMITS.idLength) return `${path}: id is ${String(id.length)} characters, past the ${String(INTEGRATION_LIMITS.idLength)} allowed: skipped`
  if (typeof name === 'string' && name.length > INTEGRATION_LIMITS.nameLength) return `${path}: name is ${String(name.length)} characters, past the ${String(INTEGRATION_LIMITS.nameLength)} allowed: skipped`

  const known = type as IntegrationType
  try {
    const extra = extraKey(entry, [...INTEGRATION_BASE_KEYS, ...TYPE_KEYS[known]])
    if (extra !== null) skip(`${path} has an unrecognised field: ${describeValue(extra)}`)

    const own = known === 'account' ? readAccount(entry, path) : NET_TYPES.has(known) ? { ...TYPE_READERS[known](entry, path), net: readNet(entry, path) } : TYPE_READERS[known](entry, path)
    const common = readCommon(entry, known, path)
    checkConsistency(known, common, own, path)
    return compact({ type, ...common, ...own }) as unknown as Integration
  } catch (error) {
    return `${skipReason(error)}: skipped`
  }
}

function readCommon (entry: Fields, type: IntegrationType, path: string): Fields {
  const id = requiredText(entry, path, 'id')
  checkId(id, `${path}.id`)
  const name = requiredText(entry, path, 'name', INTEGRATION_LIMITS.nameLength)
  const hosting = present(entry, 'hosting')
  if (hosting !== undefined && (typeof hosting !== 'string' || !HOSTINGS.includes(hosting))) skip(`${path}.hosting must be "page", "component" or "data", got ${describeValue(hosting)}`)
  const background = present(entry, 'background')
  if (background !== undefined && background !== true) reject(`${path}.background must be true when present, got ${describeValue(background)}`)
  const onTheFly = present(entry, 'onTheFly')
  if (onTheFly !== undefined && typeof onTheFly !== 'boolean') reject(`${path}.onTheFly must be true or false, got ${describeValue(onTheFly)}`)
  const exported = present(entry, 'export')
  if (exported !== undefined && (typeof exported !== 'string' || !INTERFACE_NAME.test(exported))) reject(`${path}.export is not an interface name: ${describeValue(exported)}`)
  return compact({
    id,
    name,
    hosting,
    entry: bundlePath(entry, path, 'entry'),
    module: bundlePath(entry, path, 'module'),
    hash: sha256(entry, path, 'hash'),
    export: exported,
    onTheFly,
    background,
    uses: readUses(entry, path),
    capabilities: readIntegrationCapabilities(entry, type, path),
    panel: bundlePath(entry, path, 'panel'),
    icon: bundlePath(entry, path, 'icon')
  })
}

function readUses (entry: Fields, path: string): readonly Fields[] | undefined {
  const raw = present(entry, 'uses')
  if (raw === undefined) return undefined
  if (!Array.isArray(raw)) reject(`${path}.uses must be an array, got ${describeValue(raw)}`)
  if (raw.length === 0) reject(`${path}.uses must not be empty when present -- omit the field instead`)
  if (raw.length > MAX_USES) reject(`${path}.uses has ${String(raw.length)} entries, more than the ${String(MAX_USES)} allowed`)
  const seen = new Set<string>()
  return raw.map((use: unknown, index) => {
    const at = `${path}.uses[${String(index)}]`
    if (!isRecord(use)) return reject(`${at} must be an object, got ${describeValue(use)}`)
    const extra = extraKey(use, INTEGRATION_USE_KEYS)
    if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
    const code = requiredText(use, at, 'code')
    checkStandardCode(code, `${at}.code`)
    if (seen.has(code)) reject(`${at}.code repeats an earlier use: ${describeValue(code)}`)
    seen.add(code)
    const optional = present(use, 'optional')
    if (optional !== undefined && typeof optional !== 'boolean') reject(`${at}.optional must be true or false, got ${describeValue(optional)}`)
    return compact({ code, optional, why: requiredText(use, at, 'why', MAX_WHY) })
  })
}

/** The servers a network node, tunnel, data gatherer or protocol reaches: each one a need of its own, once, with the words the install question and the integration's page show. */
function readNet (entry: Fields, path: string): readonly Fields[] | undefined {
  const raw = present(entry, 'net')
  if (raw === undefined) return undefined
  const field = `${path}.net`
  if (!Array.isArray(raw)) reject(`${field} must be an array, got ${describeValue(raw)}`)
  if (raw.length > MAX_NET_NEEDS) reject(`${field} has ${String(raw.length)} entries, more than the ${String(MAX_NET_NEEDS)} allowed`)
  const seen = new Set<string>()
  return raw.map((need: unknown, index) => {
    const at = `${field}[${String(index)}]`
    if (!isRecord(need)) return reject(`${at} must be an object, got ${describeValue(need)}`)
    const extra = extraKey(need, INTEGRATION_NET_KEYS)
    if (extra !== null) skip(`${at} has an unrecognised field: ${describeValue(extra)}`)
    const server = requiredText(need, at, 'server', MAX_NET_SERVER)
    if (parseNetServer(server) === undefined) reject(`${at}.server must be one lower-case host name and one port, such as rpc.example.org:9545 (no wildcard, address, path or range), got ${describeValue(server)}`)
    if (seen.has(server)) reject(`${at}.server repeats an earlier need: ${describeValue(server)}`)
    seen.add(server)
    const optional = present(need, 'optional')
    if (optional !== undefined && typeof optional !== 'boolean') reject(`${at}.optional must be true or false, got ${describeValue(optional)}`)
    return compact({ server, optional, why: requiredText(need, at, 'why', MAX_NET_WHY) })
  })
}

/** A pinned module needs its hash and a hash needs its file; a library carries no grants. */
function checkConsistency (type: IntegrationType, common: Fields, own: Fields, path: string): void {
  const module = common.module ?? own.module
  const hash = common.hash ?? own.hash
  if (type === 'extension') {
    if (module !== undefined) reject(`${path}.module is not a member of an extension: name the .crx in crx`)
    return
  }
  if (module !== undefined && hash === undefined) reject(`${path}.hash is required with module: a module is run by its hash`)
  if (module === undefined && hash !== undefined) reject(`${path}.hash needs the module it is the hash of`)
  if (common.hosting === 'component' && module === undefined) reject(`${path}.module is required when hosting is "component"`)
  if (common.export !== undefined && module === undefined) reject(`${path}.export needs the module that exports it`)
  if (own.net !== undefined && effectiveHosting({ type, ...common, ...own } as unknown as Integration) === 'data') reject(`${path}.net names servers an entry that runs no code cannot reach: give it a page or a component, or leave net out`)
  if (type === 'library' && (common.uses !== undefined || common.capabilities !== undefined || common.background !== undefined)) reject(`${path} is a library, which has no grants of its own: it declares none of uses, capabilities and background`)
}

// --- account ---------------------------------------------------------------------------------------

function wordOf (raw: Fields, path: string, key: string, required: boolean): string | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${path}.${key} is required`) : undefined
  if (typeof value !== 'string' || !WORD.test(value)) reject(`${path}.${key} must be a short word of letters, digits and . _ : -, got ${describeValue(value)}`)
  return value
}

function section (raw: Fields, path: string, key: string, keys: readonly string[], required: boolean): Fields | undefined {
  const value = present(raw, key)
  if (value === undefined) return required ? reject(`${path}.${key} is required`) : undefined
  if (!isRecord(value)) return reject(`${path}.${key} must be an object, got ${describeValue(value)}`)
  const extra = extraKey(value, keys)
  if (extra !== null) skip(`${path}.${key} has an unrecognised field: ${describeValue(extra)}`)
  return value
}

function readDescriptor (raw: unknown, path: string): Fields {
  if (!isRecord(raw)) return reject(`${path} must be an object, got ${describeValue(raw)}`)
  const extra = extraKey(raw, ACCOUNT_DESCRIPTOR_KEYS)
  if (extra !== null) skip(`${path} has an unrecognised field: ${describeValue(extra)}`)

  const algorithm = section(raw, path, 'algorithm', ACCOUNT_ALGORITHM_KEYS, true) as Fields
  const key = section(raw, path, 'key', ACCOUNT_KEY_KEYS, true) as Fields
  const context = section(raw, path, 'context', ACCOUNT_CONTEXT_KEYS, true) as Fields
  const held = present(key, 'held')
  if (typeof held !== 'string' || !HELD.includes(held)) skip(`${path}.key.held must be "here", "device" or "elsewhere", got ${describeValue(held)}`)
  const transport = present(key, 'transport')
  if (transport !== undefined && held !== 'elsewhere') reject(`${path}.key.transport only goes with held "elsewhere"`)
  if (transport === undefined && held === 'elsewhere') reject(`${path}.key.transport is required when the key is held elsewhere`)
  const size = present(context, 'maxPayloadSize')
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > MAX_PAYLOAD) reject(`${path}.context.maxPayloadSize must be an integer from 1 to ${String(MAX_PAYLOAD)}, got ${describeValue(size)}`)

  return {
    algorithm: {
      mode: wordOf(algorithm, `${path}.algorithm`, 'mode', true),
      scheme: wordOf(algorithm, `${path}.algorithm`, 'scheme', true),
      capabilities: stringList(algorithm, `${path}.algorithm`, 'capabilities', (item, at) => { if (!WORD.test(item)) reject(`${at} must be a short word, got ${describeValue(item)}`) }, true)
    },
    key: compact({
      keyList: stringList(key, `${path}.key`, 'keyList', (item, at) => { if (!KEY_PATH.test(item)) reject(`${at} is not a key path such as m/44'/60'/0'/0/{0-*}, got ${describeValue(item)}`) }, true),
      held,
      transport: transport === undefined ? undefined : readTransport(key, `${path}.key`)
    }),
    context: compact({ chain: wordOf(context, `${path}.context`, 'chain', false), network: wordOf(context, `${path}.context`, 'network', false), maxPayloadSize: size })
  }
}

function readTransport (key: Fields, path: string): string {
  const code = present(key, 'transport')
  if (typeof code !== 'string') return reject(`${path}.transport must be a string, got ${describeValue(code)}`)
  checkStandardCode(code, `${path}.transport`)
  return code
}

function readAccount (entry: Fields, path: string): Fields {
  const raw = present(entry, 'descriptors')
  if (raw === undefined) reject(`${path}.descriptors is required`)
  if (!Array.isArray(raw)) reject(`${path}.descriptors must be an array, got ${describeValue(raw)}`)
  if (raw.length === 0) reject(`${path}.descriptors must name at least one descriptor`)
  if (raw.length > MAX_DESCRIPTORS) reject(`${path}.descriptors has ${String(raw.length)} entries, more than the ${String(MAX_DESCRIPTORS)} allowed`)
  const hid = present(entry, 'hid')
  return compact({
    descriptors: raw.map((descriptor: unknown, index) => readDescriptor(descriptor, `${path}.descriptors[${String(index)}]`)),
    hid: hid === undefined ? undefined : readDevices({ hid }, path).hid,
    camera: readCamera(entry, path)
  })
}

/** Presence is the ask, as for `capabilities.media`: the flag is `true` or absent, and `false` would read as a declaration that declares nothing. */
function readCamera (entry: Fields, path: string): true | undefined {
  const camera = present(entry, 'camera')
  if (camera === undefined) return undefined
  if (camera !== true) reject(`${path}.camera must be true or omitted, got ${describeValue(camera)}`)
  return true
}
