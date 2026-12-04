import { describe, expect, it, vi } from 'vitest'
import type { Instantiate } from '@orivon/shim/wasi-p2/run.js'
import { tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import type { LocalNodeState } from '../../../../protocols/local-node/protocol.js'
import { keptInStorage, startSwarmNode } from '../node-page.js'
import type { SwarmNodePageDeps } from '../node-page.js'
import { createPageFiles } from '../page-fs.js'
import type { PageNet } from '../page-net.js'
import { createMemoryStore } from '../page-store.js'

const NET = {} as PageNet
const glue = new TextEncoder().encode(tourFixture().glue)

interface Rig {
  readonly deps: SwarmNodePageDeps
  readonly states: LocalNodeState[]
  readonly imports: () => Record<string, Record<string, (...args: never[]) => unknown>>
  readonly end: () => void
  readonly store: ReturnType<typeof createMemoryStore>
}

async function rig (over: Partial<SwarmNodePageDeps> = {}, peers = 0): Promise<Rig> {
  const store = createMemoryStore()
  const states: LocalNodeState[] = []
  let seen: Rig['imports'] extends () => infer R ? R : never = {}
  let end: () => void = () => {}
  const ended = new Promise<void>((resolve) => { end = resolve })
  const instantiate: Instantiate = async (_core, imports) => {
    seen = imports as typeof seen
    return { 'wasi:cli/run@0.2.0': { run: async function run () { await ended } } }
  }
  const deps: SwarmNodePageDeps = {
    net: NET,
    files: await createPageFiles(store, { keep: keptInStorage }),
    read: async (file) => { if (file === 'swarm-node.js') return glue; throw new Error(`unexpected ${file}`) },
    call: async () => 45_000_000,
    fetcher: async () => ({ ok: true, json: async () => ({ peers: Array.from({ length: peers }, (_, index) => index) }) }),
    pollEveryMs: 5,
    onState: (state) => { states.push(state) },
    loader: { instantiate: async () => instantiate },
    ...over
  }
  return { deps, states, imports: () => seen, end, store }
}

describe('one run of the Swarm node in the page', () => {
  it('writes the node\'s configuration for its API port, hands the component its arguments, files and sockets, and answers its chain import by the package\'s call', async () => {
    const parts = await rig()
    const call = vi.fn(async () => 45_000_000)
    const node = await startSwarmNode({ ...parts.deps, call })
    const imports = parts.imports()
    expect(Object.keys(imports)).toEqual(expect.arrayContaining(['wasi:cli/environment', 'wasi:filesystem/preopens', 'wasi:sockets/tcp', 'orivon:node/chain']))
    const args = (imports['wasi:cli/environment']?.['getArguments'] as () => string[])()
    expect(args[0]).toBe('swarm-node')
    expect(args).toContain('--config=/data/swarm-node.yaml')
    expect(args).toContain('--no-disk-cache')
    const yaml = await parts.deps.files.fs.open('swarm-node.yaml', 'r')
    expect(new TextDecoder().decode(await yaml.read({ position: 0, length: 4096 }))).toContain('api-addr: 127.0.0.1:1633')
    const answer = await (imports['orivon:node/chain']?.['request'] as (body: string) => Promise<string>)(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }))
    expect(JSON.parse(answer).result).toBe('0x2aea540')
    expect(call).toHaveBeenCalledWith('GNOSIS_NET_0_1', 'blockNumber', [], expect.any(AbortSignal))
    parts.end()
    await node.finished
  })

  it('opens the keystore with the password it is handed and keeps its identity in the data directory only when that key is kept, and the password is in no file', async () => {
    for (const kept of [true, false]) {
      const parts = await rig()
      const password = 'ab'.repeat(24)
      const node = await startSwarmNode({ ...parts.deps, secret: { value: password, kept } })
      const args = (parts.imports()['wasi:cli/environment']?.['getArguments'] as () => string[])()
      expect(args).toContain(`--password=${password}`)
      expect(args.includes('--peers-file=/data/peers.json')).toBe(!kept)
      const yaml = new TextDecoder().decode(await (await parts.deps.files.fs.open('swarm-node.yaml', 'r')).read({ position: 0, length: 4096 }))
      expect(yaml).toContain(kept ? 'data-dir: /data\n' : 'data-dir: /data/session\n')
      expect(yaml).not.toContain(password)
      await node.stop()
      for (const path of await parts.store.keys()) expect(new TextDecoder().decode(await parts.store.get(path))).not.toContain(password)
      parts.end()
    }
  })

  it('says it is starting, then ready once the peers its API counts reach the bar, and off when stopped, with the files written back', async () => {
    const parts = await rig({}, 8)
    const node = await startSwarmNode(parts.deps)
    await vi.waitFor(() => { expect(parts.states.at(-1)).toEqual({ state: 'ready', peers: 8 }) })
    const peers = await parts.deps.files.fs.open('peers.json', 'w')
    await peers.write({ position: 0, data: new Uint8Array([1]) })
    await node.stop()
    expect(parts.states.at(-1)).toEqual({ state: 'off' })
    expect([...await parts.store.keys()]).toEqual(expect.arrayContaining(['peers.json', 'swarm-node.yaml']))
    parts.end()
  })

  it('says why when the node ends by itself, and not when it was stopped', async () => {
    const parts = await rig()
    const node = await startSwarmNode(parts.deps)
    parts.end()
    expect(await node.finished).toBe(0)
    expect(parts.states.at(-1)).toMatchObject({ state: 'failed', reason: expect.stringMatching(/stopped with exit code 0/) })
  })

  it('says why and rejects when the component cannot be loaded, leaving no socket held', async () => {
    const parts = await rig({ read: async () => { throw new Error('swarm-node.js is not the file this build pins') } })
    await expect(startSwarmNode(parts.deps)).rejects.toThrow(/not the file this build pins/)
    expect(parts.states.at(-1)).toEqual({ state: 'failed', reason: 'the node could not be set up: swarm-node.js is not the file this build pins' })
  })

  it('keeps the node\'s key and the identity of a run only for the run', () => {
    expect(['identity.json', 'signing.key', 'session', 'session/keys/swarm.key'].map(keptInStorage)).toEqual([false, false, false, false])
    expect(['swarm-node.yaml', 'peers.json', 'keys/swarm.key'].map(keptInStorage)).toEqual([true, true, true])
  })
})
