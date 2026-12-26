// What the book of kept names and the node agree on when a request fails or two requests for one name meet: nothing owed to the node is forgotten, and what was kept again is not dropped.
import { createIPNSRecord, marshalIPNSRecord } from 'ipns'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { base36 } from 'multiformats/bases/base36'
import { CID } from 'multiformats/cid'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE_FEATURES_HEADER } from '../../integration/keep-words.js'
import type { Send } from '../keep.js'
import { createSiteNames } from '../site-names.js'
import { memoryList } from './memory-list.test-helpers.js'

const SITE_A = 'c'.repeat(43)
const SITE_B = 'd'.repeat(43)
const ROOT = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'

interface Name { readonly name: string, readonly at: (sequence: number) => Promise<Uint8Array> }

async function named (): Promise<Name> {
  const key = await generateKeyPair('Ed25519')
  return {
    name: CID.createV1(0x72, key.publicKey.toMultihash()).toString(base36),
    at: async (sequence) => marshalIPNSRecord(await createIPNSRecord(key, `/ipfs/${ROOT}`, BigInt(sequence), 48 * 60 * 60 * 1000))
  }
}

/** A node that holds the records put to it. `fails` names the requests that do not go through; `gate` holds the next removal until it is let go. */
function fakeNode () {
  const held = new Set<string>()
  const node = { held, puts: [] as string[], fails: (_method: string, _name: string): boolean => false, gate: undefined as Promise<void> | undefined }
  const send: Send = async (url, init) => {
    const { pathname } = new URL(url)
    if (pathname === '/health') return new Response('ok', { headers: { [NODE_FEATURES_HEADER]: 'ipns,ipns-put,ipns-put-once,ipns-put-background' } })
    if (pathname === '/orivon/ipns/put') {
      const { name, record } = JSON.parse(String(init.body)) as { name: string, record: string }
      if (node.fails('POST', name)) throw new Error('timed out')
      node.puts.push(name)
      held.add(name)
      const { unmarshalIPNSRecord } = await import('ipns')
      return Response.json({ sequence: Number(unmarshalIPNSRecord(Uint8Array.from(atob(record), (char) => char.charCodeAt(0))).sequence), peers: 1, put: 'done' })
    }
    const name = decodeURIComponent(pathname.slice('/orivon/ipns/kept/'.length))
    await node.gate
    if (node.fails('DELETE', name)) throw new Error('timed out')
    held.delete(name)
    return new Response(null, { status: 200 })
  }
  return { node, deps: { endpoint: 'http://127.0.0.1:1', send, readBack: { mount: async () => { throw new Error('no read-back here') } } } }
}

const rig = () => {
  const { node, deps } = fakeNode()
  const store = memoryList()
  const make = () => createSiteNames({ node: deps, store, on: () => true })
  return { node, store, make, names: make() }
}

async function keepAll (names: ReturnType<typeof createSiteNames>, count: number): Promise<Name[]> {
  const all: Name[] = []
  for (let index = 0; index < count; index++) {
    const one = await named()
    const reply = await names.put(SITE_A, one.name, await one.at(1), 3600)
    expect(reply).toMatchObject({ ok: true })
    all.push(one)
  }
  return all
}

afterEach(() => { vi.useRealTimers() })

describe('the names of a site a Delete ended', () => {
  it('are each let go of though one request fails, which the answer says, and the one still owed is asked for again', async () => {
    const { node, names } = rig()
    const [, second] = await keepAll(names, 3)
    node.fails = (method, name) => method === 'DELETE' && name === second?.name
    expect(await names.forget(SITE_A)).toBe(false)
    expect([...node.held]).toEqual([second?.name])
    node.fails = () => false
    expect(await names.forget(SITE_A)).toBe(true)
    expect([...node.held]).toEqual([])
  })
})

describe('a name let go of and kept again straight after', () => {
  it('stays with the node', async () => {
    const { node, names } = rig()
    const [one] = await keepAll(names, 1) as [Name]
    let open: () => void = () => {}
    node.gate = new Promise((resolve) => { open = resolve })
    await names.unkeep(SITE_A, one.name)
    const kept = names.put(SITE_B, one.name, await one.at(2), 3600)
    await new Promise((resolve) => setTimeout(resolve, 20))
    open()
    await kept
    await names.settled()
    expect([...node.held]).toEqual([one.name])
  })
})

describe('a newer record put once for a name that is kept', () => {
  it('is what a restart finds', async () => {
    const { names, make } = rig()
    const [one] = await keepAll(names, 1) as [Name]
    await names.put(SITE_A, one.name, await one.at(2), undefined)
    const reply = await make().kept(SITE_A)
    expect(reply.ok && reply.published.op === 'name-kept' ? reply.published.kept.map((entry) => entry.sequence) : []).toEqual([2])
  })
})

describe('the names handed to a node that has started', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }) })

  it('are each handed over though one request fails, and that one is put again later', async () => {
    const { node, names, make } = rig()
    const all = await keepAll(names, 3)
    node.held.clear()
    node.puts.length = 0
    node.fails = (method, name) => method === 'POST' && name === all[1]?.name
    const again = make()
    again.nodeReady()
    await again.settled()
    expect(node.puts).toEqual([all[0]?.name, all[2]?.name])
    node.fails = () => false
    await vi.advanceTimersByTimeAsync(61_000)
    await again.settled()
    expect(node.puts).toEqual([all[0]?.name, all[2]?.name, all[1]?.name])
  })
})
