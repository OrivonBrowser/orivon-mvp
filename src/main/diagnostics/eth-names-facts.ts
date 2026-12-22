// The `ethNames` group of a report: why `.eth` names do or do not open on this computer. Every field is picked by name and
// is a number, a flag, or a word from a fixed list here: whatever the input holds, no site name, address, path or free
// text reaches the report. Pure. `ethNamesWords` says the same group in plain words.

import { FETCH_PROBLEMS } from '../verifier/checkpoint-fetch.js'
import { LIGHT_CLIENT_FAILURES } from '../../protocols/verifier-host/light-client/helios-errors.js'
import { SERVER_OUTCOMES, SERVER_ROLES } from '../../protocols/verifier-host/light-client/server-tally.js'
import type { ServerCounts, ServerRole } from '../../protocols/verifier-host/light-client/server-tally.js'

/** What main knows, before it is cut to words and numbers. */
export interface EthNamesReading {
  /** Roots the system's store holds that Node's list lacks; undefined when they were not read. */
  readonly extraRoots?: number | undefined
  readonly lightClient: { readonly state: string, readonly failure: string | undefined, readonly failedStarts: number, readonly msToFirstSync: number | undefined }
  readonly checkpoint: { readonly source: string | undefined, readonly ageSeconds: number | undefined, readonly problem: string | undefined, readonly fetchProblem: string | undefined }
  /** How far this computer's clock is behind the servers', negative when ahead; undefined when it was not measured. */
  readonly clockLeadMs: number | undefined
  readonly ownServers: { readonly execution: boolean, readonly consensus: boolean }
  readonly servers: readonly ServerCounts[]
  readonly ipfsNode: { readonly source: string, readonly state: string, readonly reason?: string, readonly peers?: number }
  readonly pageLoads: { readonly opened: number, readonly failedAtName: number, readonly failedAtContent: number, readonly last: { readonly at: string, readonly code: string, readonly ms: number } | undefined }
}

export interface SecureDnsReading { readonly setting: string, readonly answering: string }

export interface EthNames {
  readonly extraRoots: number | null
  readonly lightClient: { readonly state: string, readonly failure: string | null, readonly failedStarts: number, readonly msToFirstSync: number | null }
  readonly checkpoint: { readonly source: string | null, readonly ageHours: number | null, readonly problem: string | null, readonly fetchProblem: string | null }
  readonly clock: { readonly measured: boolean, readonly secondsBehind: number | null }
  readonly ownServers: { readonly execution: boolean, readonly consensus: boolean }
  /** Orivon's servers only, by their place in the shipped list: never one the person set. */
  readonly servers: readonly ServerCounts[]
  readonly secureDns: SecureDnsReading
  readonly ipfsNode: { readonly source: string, readonly state: string, readonly reason: string | null, readonly peers: number | null }
  readonly pageLoads: { readonly opened: number, readonly failedAtName: number, readonly failedAtContent: number, readonly last: { readonly at: string, readonly code: string, readonly ms: number } | null }
}

const STATES = ['off', 'switched-off', 'asleep', 'down', 'starting', 'syncing', 'synced', 'failed'] as const
const CHECKPOINT_SOURCES = ['release', 'this-install', 'fetched'] as const
const CHECKPOINT_PROBLEMS = ['clock-behind', 'too-old', 'not-served'] as const
const DNS_SETTINGS = ['quad9Fallback', 'off', 'automatic', 'cloudflare', 'quad9'] as const
const DNS_ANSWERING = ['quad9', 'cloudflare', 'automatic', 'system', 'system-quad9-silent', 'unknown'] as const
const NODE_STATES = ['off', 'starting', 'ready', 'failed'] as const
const LOAD_CODES = ['invalid-name', 'not-found', 'unsupported', 'not-synced', 'unverifiable', 'unavailable'] as const

/** A node's reason is a sentence, so it is told apart by the words each one is made of. */
const NODE_REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^IPFS is read from public gateways/, 'switched-off'],
  [/^a test build/, 'test-build'],
  [/^a proxy is configured/, 'proxy'],
  [/goes through the tunnel/, 'tunnel'],
  [/is missing from/, 'files-missing'],
  [/is not the one this build pins/, 'files-changed'],
  [/configuration could not be prepared/, 'configuration']
]

/** `value` when it is one of `words`, `other` when it is some other value, null when there is none. */
const word = (value: string | undefined, words: readonly string[]): string | null => value === undefined ? null : words.includes(value) ? value : 'other'
const count = (value: number): number => Number.isFinite(value) && value > 0 ? Math.round(value) : 0
const whole = (value: number | undefined): number | null => value === undefined || !Number.isFinite(value) ? null : Math.round(value)

function orivons (servers: readonly ServerCounts[], own: EthNamesReading['ownServers']): ServerCounts[] {
  const theirs: Readonly<Record<ServerRole, boolean>> = { execution: own.execution, consensus: own.consensus, checkpoint: false }
  return servers
    .filter((server) => SERVER_ROLES.includes(server.role) && !theirs[server.role])
    .map((server) => ({ role: server.role, place: count(server.place), ...Object.fromEntries(SERVER_OUTCOMES.map((outcome) => [outcome, count(server[outcome])])) }) as ServerCounts)
    .sort((a, b) => SERVER_ROLES.indexOf(a.role) - SERVER_ROLES.indexOf(b.role) || a.place - b.place)
}

export function ethNamesFacts (reading: EthNamesReading, dns: SecureDnsReading): EthNames {
  const { lightClient, checkpoint, ipfsNode, pageLoads, ownServers, clockLeadMs } = reading
  const own = { execution: ownServers.execution === true, consensus: ownServers.consensus === true }
  const reason = ipfsNode.reason === undefined ? null : NODE_REASONS.find(([pattern]) => pattern.test(ipfsNode.reason ?? ''))?.[1] ?? 'other'
  return {
    extraRoots: whole(reading.extraRoots),
    lightClient: {
      state: word(lightClient.state, STATES) ?? 'other',
      failure: word(lightClient.failure, LIGHT_CLIENT_FAILURES),
      failedStarts: count(lightClient.failedStarts),
      msToFirstSync: whole(lightClient.msToFirstSync)
    },
    checkpoint: {
      source: word(checkpoint.source, CHECKPOINT_SOURCES),
      ageHours: whole(checkpoint.ageSeconds === undefined ? undefined : checkpoint.ageSeconds / 3600),
      problem: word(checkpoint.problem, CHECKPOINT_PROBLEMS),
      fetchProblem: word(checkpoint.fetchProblem, FETCH_PROBLEMS)
    },
    clock: { measured: clockLeadMs !== undefined, secondsBehind: whole(clockLeadMs === undefined ? undefined : clockLeadMs / 1000) },
    ownServers: own,
    servers: orivons(reading.servers, own),
    secureDns: { setting: word(dns.setting, DNS_SETTINGS) ?? 'other', answering: word(dns.answering, DNS_ANSWERING) ?? 'other' },
    ipfsNode: { source: word(ipfsNode.source, ['node', 'gateways']) ?? 'other', state: word(ipfsNode.state, NODE_STATES) ?? 'other', reason, peers: whole(ipfsNode.peers) },
    pageLoads: {
      opened: count(pageLoads.opened),
      failedAtName: count(pageLoads.failedAtName),
      failedAtContent: count(pageLoads.failedAtContent),
      last: pageLoads.last === undefined ? null : { at: word(pageLoads.last.at, ['name', 'content']) ?? 'other', code: word(pageLoads.last.code, LOAD_CODES) ?? 'other', ms: count(pageLoads.last.ms) }
    }
  }
}

const times = (n: number): string => n === 1 ? '1 time' : `${String(n)} times`
const ROLE_WORDS: Readonly<Record<ServerRole, string>> = { execution: 'Ethereum server', consensus: 'Beacon server', checkpoint: 'Checkpoint server' }

function clockWords (clock: EthNames['clock']): string {
  const behind = clock.secondsBehind
  if (!clock.measured || behind === null) return 'Clock: not measured.'
  return behind === 0 ? 'Clock: agrees with the servers.' : `Clock: ${String(Math.abs(behind))} s ${behind > 0 ? 'behind' : 'ahead of'} the servers.`
}

/** The group as short sentences, one a line. */
export function ethNamesWords (eth: EthNames): string[] {
  const { lightClient: client, checkpoint, pageLoads, secureDns, ipfsNode } = eth
  const failed = client.failedStarts === 0 ? '' : `; failed to start ${times(client.failedStarts)}, last because: ${client.failure ?? 'unknown'}`
  const synced = client.msToFirstSync === null ? '; never synced in this run' : `; first synced after ${String(client.msToFirstSync)} ms`
  const from = checkpoint.source === null ? 'none chosen' : `${checkpoint.source}, ${checkpoint.ageHours === null ? 'age unknown' : `${String(checkpoint.ageHours)} hours old`}`
  const last = pageLoads.last === null ? '' : ` The last failure was at the ${pageLoads.last.at}: ${pageLoads.last.code}, after ${String(pageLoads.last.ms)} ms.`
  const own = [eth.ownServers.execution ? 'Ethereum' : '', eth.ownServers.consensus ? 'beacon' : ''].filter((name) => name !== '')
  return [
    `Light client: ${client.state}${failed}${synced}.`,
    `Checkpoint: ${from}${checkpoint.problem === null ? '' : `; unusable: ${checkpoint.problem}`}${checkpoint.fetchProblem === null ? '' : `; the last fetch failed: ${checkpoint.fetchProblem}`}.`,
    clockWords(eth.clock),
    ...(own.length === 0 ? [] : [`The person uses their own ${own.join(' and ')} servers; those are not counted.`]),
    ...eth.servers.map((s) => `${ROLE_WORDS[s.role]} ${String(s.place)}: answered ${String(s.answered)}, refused ${String(s.refused)}, silent ${String(s.silent)}, name not found ${String(s.nameNotFound)}, unreachable ${String(s.unreachable)}.`),
    `Secure DNS: set to ${secureDns.setting}; answering now: ${secureDns.answering === 'system-quad9-silent' ? 'system, because Quad9 does not answer' : secureDns.answering}.`,
    `IPFS: from ${ipfsNode.source}; the node is ${ipfsNode.state}${ipfsNode.reason === null ? '' : ` (${ipfsNode.reason})`}${ipfsNode.peers === null ? '' : `, ${String(ipfsNode.peers)} peers`}.`,
    ...(eth.extraRoots === null ? [] : [`Certificate roots this computer's store adds to Orivon's list: ${String(eth.extraRoots)}.`]),
    `.eth pages: ${String(pageLoads.opened)} opened, ${String(pageLoads.failedAtName)} failed at the name, ${String(pageLoads.failedAtContent)} failed at the content.${last}`
  ]
}
