// What the page that reads for a site on a tunnel declares and answers: the read group of `IPFS_0_1` from the public gateways alone, only for a call that serves a tunnel, with every block checked
// against its CID, in the space the browser stamped for the site. It reaches no program on this computer, so no read of it leaves by this computer's own address through the node.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext, Pattern } from '../../../../contracts/index.js'
import { checkRoutedConnect } from '../../../../broker/policy/connect-routed.js'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import { buildDag, fakeGateways } from '../../../../protocols/ipfs/tests/dag.test-helpers.js'
import { GATEWAYS, IPFS_DECLARATION } from '../../integration/declaration.js'
import { ipfsManifest } from '../../manifest.js'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { IPFS_PINNING_DECLARATION } from '../../pinning/declaration.js'
import { createReadFunctions } from '../../node/provided.js'
import { createReads } from '../../node/read.js'
import { IPFS_TUNNEL_DECLARATION, TUNNEL_CODE } from '../declaration.js'
import { createGatewayReader } from '../gateway-reader.js'

const SPACE = 'a'.repeat(43)
const signal = new AbortController().signal
/** The waits the reader's gatherer gives up after: a gateway that cannot serve is found out at once. */
const FAST = { blockRetry: { waitMs: 1, maxRetries: 0, startByMs: 1 }, blockTimeoutMs: 20_000 }
const coded = (code: string) => (words: string): Error => Object.assign(new Error(words), { code })
const context = (partition: string | undefined = SPACE): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal, ...(partition === undefined ? {} : { partition }) } as unknown as IntegrationCallContext)

const file = await buildDag({ 'a.txt': 'hello' }, { wrapWithDirectory: false })
const folder = await buildDag({ 'a.txt': 'hello', 'docs/b.txt': 'bee' })
const blocks = new Map([...file.blocks, ...folder.blocks])

describe('the declaration of the reads for a site on a tunnel', () => {
  it('is a network node that answers the read group of IPFS_0_1 and only for a call that serves a tunnel', () => {
    expect(IPFS_TUNNEL_DECLARATION).toMatchObject({ type: 'network-node', hosting: 'page', codes: [TUNNEL_CODE], tunnelOnly: true })
    expect(TUNNEL_CODE).toBe('IPFS_0_1')
    expect(IPFS_TUNNEL_DECLARATION.local, 'it runs no node of its own on this computer').toBeUndefined()
    expect(IPFS_TUNNEL_DECLARATION.background, 'it needs no tab and keeps nothing running').toBeUndefined()
  })

  it('reaches the gateways by name over https and nothing else: no loopback, no listener, no peers, no name service', () => {
    expect(IPFS_TUNNEL_DECLARATION.capabilities).toEqual({ net: { https: { connect: GATEWAYS.map((origin) => `${new URL(origin).hostname}:443`) } } })
    expect(IPFS_TUNNEL_DECLARATION.capabilities?.net?.tcp).toBeUndefined()
    expect(IPFS_TUNNEL_DECLARATION.uses).toBeUndefined()
  })

  it('names the same gateways as the reader, so one list says which servers the package may reach', () => {
    expect(IPFS_TUNNEL_DECLARATION.capabilities?.net?.https?.connect).toEqual(IPFS_DECLARATION.capabilities?.net?.https?.connect?.slice(0, GATEWAYS.length))
  })

  it('lets its fetch reach a gateway under the declared pattern and no other server', async () => {
    const patterns = (IPFS_TUNNEL_DECLARATION.capabilities?.net?.https?.connect ?? []) as Pattern[]
    const host = new URL(GATEWAYS[0] ?? '').hostname
    expect(await checkRoutedConnect(patterns, host, 443)).toMatchObject({ allowed: true })
    expect(await checkRoutedConnect(patterns, host, 80)).toMatchObject({ allowed: false })
    expect(await checkRoutedConnect(patterns, 'example.org', 443)).toMatchObject({ allowed: false })
    expect(await checkRoutedConnect(patterns, 'localhost', 24_451)).toMatchObject({ allowed: false })
  })

  it('is read by the browser as a manifest, with the flag kept and the node of the package unchanged', () => {
    const parsed = parseManifest(ipfsManifest(['node.js']))
    expect(parsed.ok, JSON.stringify(parsed)).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.integrations).toEqual([IPFS_NODE_DECLARATION, IPFS_DECLARATION, IPFS_TUNNEL_DECLARATION, IPFS_PINNING_DECLARATION])
    expect(IPFS_NODE_DECLARATION).not.toHaveProperty('tunnelOnly')
  })
})

describe('what the page answers', () => {
  function page (lying = false) {
    const gateways = fakeGateways(blocks)
    if (lying) gateways.tamper(file.root.toString())
    const asked: string[] = []
    const fetch: Fetch = async (url, init) => {
      asked.push(new URL(url).origin)
      return await gateways.fetch(url, init)
    }
    const reads = createReads({ reader: createGatewayReader(fetch, GATEWAYS, FAST) })
    return { asked, functions: createReadFunctions({ reads, refusal: coded('invalid'), limit: coded('limit'), unavailable: coded('unavailable') }) }
  }
  const told = async (run: () => unknown): Promise<string> => {
    try { await run(); return 'answered' } catch (error) { return (error as { code: string }).code }
  }

  it('reads a file and a stat from the gateways, each block checked, and asks no server but the declared gateways', async () => {
    const { functions, asked } = page()
    expect(new TextDecoder().decode(await functions.get?.(context(), folder.root.toString(), 'docs/b.txt') as Uint8Array)).toBe('bee')
    expect(await functions.stat?.(context(), folder.root.toString(), 'a.txt')).toEqual({ size: 5, kind: 'file' })
    expect(asked.length).toBeGreaterThan(0)
    for (const origin of asked) expect(GATEWAYS, origin).toContain(origin)
  })

  it('tells a block that fails its hash as no file, never as bytes: a gateway can withhold content and cannot change it', async () => {
    const { functions } = page(true)
    expect(await told(async () => await functions.get?.(context(), file.root.toString()))).toBe('unavailable')
  })

  it('reaches a gateway only through the fetch it is given: content no gateway holds is unavailable, and no other way out is tried', async () => {
    const asked: string[] = []
    const direct = globalThis.fetch
    globalThis.fetch = (async (input: unknown) => { asked.push(`direct:${String(input)}`); throw new Error('a direct request') }) as typeof fetch
    try {
      const gateways = fakeGateways(new Map())
      const carried: Fetch = async (url, init) => { asked.push(`route:${new URL(url).origin}`); return await gateways.fetch(url, init) }
      const functions = createReadFunctions({ reads: createReads({ reader: createGatewayReader(carried, GATEWAYS, FAST) }), refusal: coded('invalid'), limit: coded('limit'), unavailable: coded('unavailable') })
      expect(await told(async () => await functions.get?.(context(), file.root.toString()))).toBe('unavailable')
      expect(asked.length, 'the gateways were asked through the route').toBeGreaterThan(0)
      expect(asked.filter((line) => !line.startsWith('route:')), 'nothing was asked directly').toEqual([])
    } finally {
      globalThis.fetch = direct
    }
  })

  it('refuses a path that leaves the content, and a CID that is not a base32 CIDv1, as the node page does', async () => {
    const { functions, asked } = page()
    expect(await told(async () => await functions.get?.(context(), folder.root.toString(), '../a.txt'))).toBe('invalid')
    expect(await told(async () => await functions.stat?.(context(), 'not a cid'))).toBe('invalid')
    expect(asked, 'a refused read asks no server').toEqual([])
  })

  it('provides the read group alone: nothing is kept for a site, since a gateway cannot hold it', () => {
    expect(Object.keys(page().functions).sort()).toEqual(['get', 'stat'])
  })

  it('keeps the blocks one site read in that site\'s space: the same content read for another space is fetched again', async () => {
    const { functions, asked } = page()
    await functions.get?.(context(SPACE), file.root.toString())
    const once = asked.length
    await functions.get?.(context(SPACE), file.root.toString())
    expect(asked.length, 'the same space reads its blocks once').toBe(once)
    await functions.get?.(context('b'.repeat(43)), file.root.toString())
    expect(asked.length, 'another space fetches again').toBeGreaterThan(once)
  })
})
