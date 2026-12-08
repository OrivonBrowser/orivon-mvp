// What the code of a principal reads of the signed record of an IPNS name: the record as its key signed it, from the node alone, proved as the address bar
// proves it (the signature, the end, a sequence never below one seen) and answered whatever its value is. `none` is said only by a node that checks its 404.

import { afterEach, describe, expect, it } from 'vitest'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { createIPNSRecord, marshalIPNSRecord, unmarshalIPNSRecord } from 'ipns'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import type { HostConfig, HostReplies } from '../protocol.js'
import { partitionStoreKey } from '../partition-key.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const SALT = 'ab'.repeat(32)
const PARTITION = 'code:app.example'
const running: RunningHost[] = []
const nodes: Array<{ close: () => Promise<void> }> = []
afterEach(async () => {
  for (const host of running.splice(0)) host.server.close()
  for (const node of nodes.splice(0)) await node.close()
})

type Gateway = Awaited<ReturnType<typeof startFixtureGateway>>
type Key = Awaited<ReturnType<typeof generateKeyPair>>
const SITES = { first: { 'index.html': 'first' }, second: { 'index.html': 'second' } }
const HOUR = 60 * 60 * 1000

async function started (options: { features?: string, asked?: string[], ipnsNameServices?: string[], withNode?: boolean } = {}): Promise<{ host: RunningHost, node: Gateway }> {
  const node = await startFixtureGateway(SITES, { features: options.features ?? 'ipns-not-found-checked', ipnsKeys: ['first'] })
  nodes.push(node)
  const deps: HostDeps = {
    fetch: async (url, init) => { options.asked?.push(String(url)); return await fetch(url, init) },
    resolveHost: async () => ['93.184.216.34'],
    post: () => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => { throw new Error('no direct fetch in this test') },
    ccipFetch: async () => { throw new Error('no CCIP fetch in this test') },
    recordFetch: async () => { throw new Error('no record fetch in this test') },
    routedFetch: () => async () => { throw new Error('no routed fetch in this test') }
  }
  const config: HostConfig = { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: options.ipnsNameServices ?? [], dnsOverHttps: [], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...(options.withNode !== false && { ipfsNode: { endpoint: node.url, partitionSalt: SALT, lookupService: options.ipnsNameServices !== undefined } }) }
  const host = await startHost(config, deps)
  running.push(host)
  host.node({ type: 'node', node: 'ipfs-node', state: 'ready' })
  return { host, node }
}

const record = async (host: RunningHost, name: string, partition = PARTITION): Promise<HostReplies['ipns-record']> =>
  await host.answer({ kind: 'ipns-record', name, partition }) as HostReplies['ipns-record']

function answered (reply: HostReplies['ipns-record']): Extract<HostReplies['ipns-record'], { ok: true }>['answer'] {
  if (!reply.ok) throw new Error(`expected an answer, got ${reply.failure}: ${reply.reason}`)
  return reply.answer
}

function failure (reply: HostReplies['ipns-record']): { failure: string, reason: string } {
  if (reply.ok) throw new Error('expected a failure')
  return reply
}

/** A key of its own, the name it makes, and a signed record of it at `sequence` pointing at `value`, valid for `lifetimeMs` (a negative one has ended). */
async function signed (sequence: bigint, value: string, lifetimeMs = HOUR, key?: Key): Promise<{ key: Key, name: string, bytes: Uint8Array }> {
  const made = key ?? await generateKeyPair('Ed25519')
  return { key: made, name: CID.createV1(0x72, made.publicKey.toMultihash()).toString(base36), bytes: marshalIPNSRecord(await createIPNSRecord(made, value, sequence, lifetimeMs)) }
}

/** The name the fixture published `first` under. */
function firstOf (node: Gateway): string {
  const name = node.keys['first']
  if (name === undefined) throw new Error('the fixture made no key for first')
  return name
}

const ROOT = 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy'

describe('the signed record of a name', () => {
  it('answers the record as its key signed it, with its value, sequence and end', async () => {
    const { host, node } = await started()
    const name = firstOf(node)
    const found = answered(await record(host, name))
    expect(found).toMatchObject({ state: 'found', value: `/ipfs/${String(node.roots['first'])}`, sequence: 1 })
    if (found.state !== 'found') throw new Error('not found')
    expect(unmarshalIPNSRecord(found.record).value).toBe(`/ipfs/${String(node.roots['first'])}`)
    expect(found.validUntil).toBeGreaterThan(Date.now())
  })

  it('answers a record whose value is another name, which a mount would not follow, and reads no content', async () => {
    const { host, node } = await started()
    const other = await signed(1n, '/ipns/k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s')
    node.serveRecord(other.name, other.bytes)
    expect(answered(await record(host, other.name))).toMatchObject({ state: 'found', value: '/ipns/k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s', sequence: 1 })
    expect(node.requests.filter((request) => request.startsWith('/ipfs/'))).toEqual([])
  })

  it('sends the caller\'s partition with the read and asks the node alone, never a name service', async () => {
    const asked: string[] = []
    const { host, node } = await started({ asked, ipnsNameServices: ['https://names.example'] })
    answered(await record(host, firstOf(node)))
    const reads = node.calls.filter((call) => call.path === `/ipns/${firstOf(node)}`)
    expect(reads.map((call) => call.partition)).toEqual([partitionStoreKey(SALT, PARTITION)])
    expect(asked.filter((url) => !url.startsWith(node.url))).toEqual([])
    const missing = await signed(1n, `/ipfs/${ROOT}`)
    expect(answered(await record(host, missing.name))).toEqual({ state: 'none' })
    expect(asked.filter((url) => !url.startsWith(node.url))).toEqual([])
  })

  it('says none only for a node that checks its 404, and unavailable for one that does not', async () => {
    const missing = await signed(1n, `/ipfs/${ROOT}`)
    const checked = await started()
    expect(answered(await record(checked.host, missing.name))).toEqual({ state: 'none' })
    const plain = await started({ features: 'ipns' })
    expect(failure(await record(plain.host, missing.name))).toMatchObject({ failure: 'unavailable' })
  })

  it('says ended, with the sequence and end of the record, for a record that has ended', async () => {
    const { host, node } = await started()
    const ended = await signed(7n, `/ipfs/${ROOT}`, -HOUR)
    node.serveRecord(ended.name, ended.bytes)
    const reply = answered(await record(host, ended.name))
    expect(reply).toEqual({ state: 'ended', sequence: 7, validUntil: expect.any(Number) })
    expect(reply.state === 'ended' && reply.validUntil).toBeLessThan(Date.now())
  })

  it('refuses a record another key signed as a lie, and a record the node ended is no answer of a different name', async () => {
    const { host, node } = await started()
    const mine = await signed(1n, `/ipfs/${ROOT}`)
    const foreign = await signed(9n, `/ipfs/${ROOT}`)
    node.serveRecord(mine.name, foreign.bytes)
    expect(failure(await record(host, mine.name))).toMatchObject({ failure: 'unverifiable' })
  })

  it('never answers a record below the sequence it has seen: not as found, and not as ended either', async () => {
    const { host, node } = await started()
    const current = await signed(5n, `/ipfs/${ROOT}`)
    node.serveRecord(current.name, current.bytes)
    expect(answered(await record(host, current.name))).toMatchObject({ state: 'found', sequence: 5 })
    const older = await signed(3n, `/ipfs/${ROOT}`, HOUR, current.key)
    node.serveRecord(current.name, older.bytes)
    expect(failure(await record(host, current.name))).toMatchObject({ failure: 'unverifiable' })
    const olderEnded = await signed(3n, `/ipfs/${ROOT}`, -HOUR, current.key)
    node.serveRecord(current.name, olderEnded.bytes)
    expect(failure(await record(host, current.name))).toMatchObject({ failure: 'unverifiable' })
    const newer = await signed(6n, `/ipfs/${ROOT}`, HOUR, current.key)
    node.serveRecord(current.name, newer.bytes)
    expect(answered(await record(host, current.name))).toMatchObject({ state: 'found', sequence: 6 })
  })

  it('refuses what is no key in its canonical spelling, without asking the node', async () => {
    const { host, node } = await started()
    const before = node.requests.length
    for (const name of ['example.com', 'not a name', '', firstOf(node).toUpperCase(), 'k'.repeat(80)]) expect(failure(await record(host, name)), name).toMatchObject({ failure: 'refused' })
    expect(failure(await record(host, firstOf(node), 'https://app.example'))).toMatchObject({ failure: 'refused' })
    expect(node.requests.length).toBe(before)
  })

  it('answers unavailable when the person reads IPFS from public gateways, which a read for code never asks', async () => {
    const { host, node } = await started({ withNode: false })
    expect(failure(await record(host, firstOf(node)))).toMatchObject({ failure: 'unavailable' })
    expect(node.requests).toEqual([])
  })
})
