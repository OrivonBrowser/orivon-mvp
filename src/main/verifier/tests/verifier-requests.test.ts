import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountCeilingMs } from '../../../protocols/verifier-host/pace.js'
import { HostIdleError } from '../host-supervisor.js'
import type { HostSupervisor } from '../host-supervisor.js'
import type { Profile } from '../../route/site-partition.js'
import { ListeningGate } from '../listening-gate.js'
import { IDLE_RETRIES, codePartition, createVerifierRequests } from '../verifier-requests.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

/** A CID written the one way a read of content by id spells it. */
const READ_CID = `b${'a'.repeat(58)}`

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const MOUNT_GRACE_MS = 5_000

function setup () {
  const gate = new ListeningGate(10_000)
  gate.starting()
  const request = vi.fn(async () => { throw new Error('stop here') })
  let tunnelled = false
  const requests = createVerifierRequests({
    startHost: () => {},
    listeningGate: gate,
    supervisor: () => ({ request }) as unknown as HostSupervisor,
    choiceOf: () => ({}),
    profileOf: () => undefined,
    throughTunnel: () => tunnelled,
    generationOf: () => 0,
    noteKept: () => {}
  })
  return { gate, request, requests, tunnel: () => { tunnelled = true } }
}

describe('verifierCodePartition', () => {
  const make = (salt?: string, generation = 0) => createVerifierRequests({ startHost: () => {}, listeningGate: new ListeningGate(10_000), supervisor: () => undefined, choiceOf: () => ({}), profileOf: (origin) => origin.includes('nym') ? 'nym' : undefined, throughTunnel: () => false, generationOf: () => generation, noteKept: () => {}, ...(salt === undefined ? {} : { partitionSalt: () => salt }) })
  const ORIGIN = 'https://secret-site.example'

  it('is a stamp that names neither the origin nor the principal, the same for the same space', () => {
    const stamp = make('ab'.repeat(32)).verifierCodePartition({ principal: `site:${ORIGIN}`, origin: ORIGIN, keeping: false })
    expect(stamp).not.toContain('secret-site')
    expect(stamp).not.toContain('example')
    expect(stamp).not.toMatch(/^code:/)
    expect(make('ab'.repeat(32)).verifierCodePartition({ principal: `site:${ORIGIN}`, origin: ORIGIN, keeping: false })).toBe(stamp)
  })

  it('differs by profile, by generation and by salt, so a retirement and a profile each make a new space', () => {
    const salt = 'ab'.repeat(32)
    const shared = make(salt).verifierCodePartition({ principal: `site:${ORIGIN}`, origin: ORIGIN, keeping: false })
    expect(make(salt).verifierCodePartition({ principal: `site:${ORIGIN}`, origin: 'https://nym.example', keeping: false })).not.toBe(shared)
    expect(make(salt, 1).verifierCodePartition({ principal: `site:${ORIGIN}`, origin: ORIGIN, keeping: false })).not.toBe(shared)
    expect(make('cd'.repeat(32)).verifierCodePartition({ principal: `site:${ORIGIN}`, origin: ORIGIN, keeping: false })).not.toBe(shared)
  })

  it('is made with a salt of the run when the profile gave none, and never holds the origin', () => {
    expect(make().verifierCodePartition({ principal: `site:${ORIGIN}`, origin: ORIGIN, keeping: false })).not.toContain('secret-site')
  })
})

describe('verifierContentAddress', () => {
  it('waits for the tunnel ceiling when the host turns the tunnel on while the request waits for it to listen', async () => {
    const { gate, request, requests, tunnel } = setup()
    const asked = requests.verifierContentAddress('https://vitalik.eth')
    tunnel()
    gate.listening()
    await expect(asked).rejects.toThrow('stop here')
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ kind: 'mount', host: 'vitalik.eth' }), mountCeilingMs(true) + MOUNT_GRACE_MS)
  })

  it('waits only the direct ceiling when nothing routes the request through the tunnel', async () => {
    const { gate, request, requests } = setup()
    const asked = requests.verifierContentAddress('https://vitalik.eth')
    gate.listening()
    await expect(asked).rejects.toThrow('stop here')
    expect(request).toHaveBeenCalledWith(expect.anything(), mountCeilingMs(false) + MOUNT_GRACE_MS)
  })

  it("carries the person's choice for the origin it mounts, so an install or an update check reads the source the tab does", async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => { throw new Error('stop here') })
    const choiceOf = vi.fn((origin: string) => origin === 'https://pick.eth' ? { loadFrom: 'swarm-node', crossCheck: true as const } : {})
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf, profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    await expect(requests.verifierContentAddress('https://pick.eth')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith({ kind: 'mount', host: 'pick.eth', partition: 'https://pick.eth', loadFrom: 'swarm-node', crossCheck: true, lane: 'page' }, expect.any(Number))
    await expect(requests.verifierContentAddress('https://other.eth', 'https://app.example')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith({ kind: 'mount', host: 'other.eth', partition: 'https://app.example' }, expect.any(Number))
  })

  it("holds the loader's own mount to the pinned record, and no caller's lookup in its own partition", async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => { throw new Error('stop here') })
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {}, pinnedRecordOf: async () => 'ipfs' })
    await expect(requests.verifierContentAddress('https://app.eth')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'mount', only: 'ipfs' }), expect.any(Number))
    await expect(requests.verifierContentAddress('https://app.eth', 'https://page.example')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.not.objectContaining({ only: expect.anything() }), expect.any(Number))
  })

  it('asks the name itself for a check, held to the pinned record as every check of the loader is', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => { throw new Error('stop here') })
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {}, pinnedRecordOf: async () => 'ipfs' })
    await expect(requests.verifierContentAddress('https://app.eth', undefined, true)).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'mount', only: 'ipfs', latest: true }), expect.any(Number))
    await expect(requests.verifierContentAddress('https://app.eth')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.not.objectContaining({ latest: expect.anything() }), expect.any(Number))
  })

  it('asks the name itself for a check, held to the pinned record as every check of the loader is', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => { throw new Error('stop here') })
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {}, pinnedRecordOf: async () => 'ipfs' })
    await expect(requests.verifierContentAddress('https://app.eth', undefined, true)).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'mount', only: 'ipfs', latest: true }), expect.any(Number))
    await expect(requests.verifierContentAddress('https://app.eth')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.not.objectContaining({ latest: expect.anything() }), expect.any(Number))
  })

  it('marks the loader\'s own first look at an origin as the page the person asked to open, and no check of the name and no lookup in another partition', async () => {
    const { request, requests, gate } = setup()
    gate.listening()
    await expect(requests.verifierContentAddress('https://app.eth')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'mount', lane: 'page' }), expect.any(Number))
    await expect(requests.verifierContentAddress('https://app.eth', undefined, true)).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.not.objectContaining({ lane: expect.anything() }), expect.any(Number))
    await expect(requests.verifierContentAddress('https://app.eth', 'https://page.example')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith(expect.not.objectContaining({ lane: expect.anything() }), expect.any(Number))
  })

  it('asks nothing of the host for an origin no protocol serves', async () => {
    const { request, requests } = setup()
    expect(await requests.verifierContentAddress('https://example.com')).toBeUndefined()
    expect(request).not.toHaveBeenCalled()
  })
})

describe('verifierEthRpc', () => {
  it('asks the host for the read on the route of the origin, once the host is up', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    const request = vi.fn(async () => ({ ok: true, result: '0x1', answeredBy: { provider: 'helios', proven: true } }))
    const profileOf = vi.fn((origin: string): Profile | undefined => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    const asked = requests.verifierEthRpc('https://tunnelled.eth', 'eth_getBalance', ['0xa1'], 12_000)
    expect(profileOf).not.toHaveBeenCalled()
    gate.listening()
    expect(await asked).toMatchObject({ ok: true, result: '0x1' })
    expect(request).toHaveBeenCalledWith({ kind: 'eth-rpc', method: 'eth_getBalance', params: ['0xa1'], route: 'nym', deadlineMs: 12_000 }, 12_000, undefined)
  })

  it('names no route for a direct origin, and passes on a call told not to follow an offchain lookup', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true, result: null, answeredBy: { provider: 'helios', proven: true } }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    await requests.verifierEthRpc('https://example.eth', 'eth_call', [{ to: '0xa1' }], 5_000, false)
    expect(request).toHaveBeenCalledWith({ kind: 'eth-rpc', method: 'eth_call', params: [{ to: '0xa1' }], ccipRead: false, deadlineMs: 5_000 }, 5_000, undefined)
    await requests.verifierEthRpc('https://example.eth', 'eth_chainId', [], 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'eth-rpc', method: 'eth_chainId', params: [], deadlineMs: 5_000 }, 5_000, undefined)
  })

  it('names the network of a test network\'s read, and leaves mainnet unnamed so its request is as it was', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true, result: '0x1', answeredBy: { provider: 'helios', proven: true } }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => 'nym', throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    await requests.verifierEthRpc('https://example.eth', 'eth_chainId', [], 5_000, undefined, undefined, 'sepolia')
    expect(request).toHaveBeenLastCalledWith({ kind: 'eth-rpc', method: 'eth_chainId', params: [], route: 'nym', network: 'sepolia', deadlineMs: 5_000 }, 5_000, undefined)
    await requests.verifierEthRpc('https://example.eth', 'eth_chainId', [], 5_000, undefined, undefined, 'mainnet')
    expect(request).toHaveBeenLastCalledWith({ kind: 'eth-rpc', method: 'eth_chainId', params: [], route: 'nym', deadlineMs: 5_000 }, 5_000, undefined)
  })
})

describe('verifierNameRecords', () => {
  it('asks the host for the name on the route of the origin, once the host is up, and hands the cancel signal on', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    const answer = { ok: true, ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true, block: 5 } }
    const request = vi.fn(async () => answer)
    const profileOf = vi.fn((origin: string): Profile | undefined => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    const left = new AbortController()
    const asked = requests.verifierNameRecords('https://tunnelled.eth', 'vitalik.eth', 12_000, left.signal)
    expect(profileOf).not.toHaveBeenCalled()
    gate.listening()
    expect(await asked).toBe(answer)
    expect(request).toHaveBeenCalledWith({ kind: 'name-records', name: 'vitalik.eth', route: 'nym' }, 12_000, left.signal)
    await requests.verifierNameRecords('https://example.org', 'vitalik.eth', 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-records', name: 'vitalik.eth' }, 5_000, undefined)
  })

  it('tells the host to follow no offchain lookup only when asked to, and sends nothing of it otherwise', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true, ownerDefault: null, records: [], provenance: { by: 'Helios', proven: true, block: 5 } }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    await requests.verifierNameRecords('https://example.org', 'vitalik.eth', 5_000, undefined, undefined, false)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-records', name: 'vitalik.eth', ccipRead: false }, 5_000, undefined)
    await requests.verifierNameRecords('https://example.org', 'vitalik.eth', 5_000, undefined, undefined, true)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-records', name: 'vitalik.eth' }, 5_000, undefined)
    await requests.verifierNameRecords('https://example.org', 'vitalik.eth', 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-records', name: 'vitalik.eth' }, 5_000, undefined)
  })
})

describe('the reads and keeps for a principal\'s code', () => {
  function up (profileOf: (origin: string) => Profile | undefined = () => undefined) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    return { request, requests }
  }

  it('reads in the partition of the principal and no other, on the route of the origin it runs for', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    await requests.verifierIpfsGet('app.example', 'bafy', 'docs/b.txt', 1000, 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-get', cid: 'bafy', path: 'docs/b.txt', partition: 'code:nym:app.example', maxBytes: 1000, route: 'nym' }, 9_000, undefined)
    await requests.verifierIpfsGet('app.example', READ_CID, undefined, 500, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-get', cid: READ_CID, partition: 'code:app.example', maxBytes: 500 }, 8_000, undefined)
  })

  it('lists a folder in the partition of the principal, on the route of the origin it runs for', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    await requests.verifierIpfsFolder('app.example', 'bafy', 'docs', 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-folder', cid: 'bafy', path: 'docs', partition: 'code:nym:app.example', route: 'nym' }, 9_000, undefined)
    await requests.verifierIpfsFolder('app.example', 'bafy', undefined, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-folder', cid: 'bafy', partition: 'code:app.example' }, 8_000, undefined)
  })

  it('fetches a record in the partition of the principal, on the origin\'s route, for the party that names the origin\'s host and not its path or port', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    await requests.verifierRecordFetch('app.example', 'arw', 'A'.repeat(43), '/doc.txt', 1000, 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'record-fetch', recordType: 'arw', value: 'A'.repeat(43), path: '/doc.txt', partition: 'code:nym:app.example', party: 'fetch for tunnelled.eth', maxBytes: 1000, route: 'nym' }, 9_000, undefined)
    await requests.verifierRecordFetch('app.example', 'magnet', 'ab'.repeat(20), undefined, 500, 8_000, 'https://Mixed.Example:8443/path?q=1')
    expect(request).toHaveBeenLastCalledWith({ kind: 'record-fetch', recordType: 'magnet', value: 'ab'.repeat(20), partition: 'code:app.example', party: 'fetch for mixed.example', maxBytes: 500 }, 8_000, undefined)
  })

  it('fetches for an anonymous page when the caller has no origin, and names no page the browser itself is', async () => {
    const { request, requests } = up()
    await requests.verifierRecordFetch('app.example', 'ipfs', 'bafy', undefined, 500, 8_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ party: 'fetch for a-page' }), 8_000, undefined)
  })

  it('lists and lets go of pins in the partition of the profile it is told, whatever profile the site runs in now, and on no route', async () => {
    const generationOf = (principal: string): number => principal === 'https://retired.example' ? 2 : 0
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => 'nym', throughTunnel: () => false, generationOf, noteKept: () => {} })
    await requests.verifierIpfsPinsIn('https://app.example', undefined, 6_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pins', partition: 'code:https://app.example' }, 6_000)
    await requests.verifierIpfsPinsIn('https://app.example', 'socks5', 6_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pins', partition: 'code:socks5:https://app.example' }, 6_000)
    await requests.verifierIpfsUnpinIn('https://retired.example', 'direct', 'bafy', 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pin', cid: 'bafy', partition: 'code:direct:https://retired.example#2', unpin: true, deadlineMs: 5_000 }, 5_000)
  })

  it('lists in the same partition', async () => {
    const { request, requests } = up()
    await requests.verifierIpfsPins('app.example', 6_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pins', partition: 'code:app.example' }, 6_000, undefined)
  })

  it('asks the node to announce and to name in the same partition, and notes that the principal keeps something there only when it announces or makes a key', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const noted: string[] = []
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: (principal) => { noted.push(principal) } })
    await requests.verifierIpfsPublish('app.example', { op: 'provide', cid: 'bafy' }, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-publish', partition: 'code:app.example', keys: 'code:app.example', publish: { op: 'provide', cid: 'bafy' }, deadlineMs: 8_000 }, 8_000, undefined)
    await requests.verifierIpfsPublish('app.example', { op: 'key-create', label: 'site' }, 8_000)
    expect(noted).toEqual(['app.example', 'app.example'])
    for (const publish of [{ op: 'provided' }, { op: 'keys' }, { op: 'unprovide', cid: 'bafy' }, { op: 'name-publish', label: 'site', cid: 'bafy' }] as const) await requests.verifierIpfsPublish('app.example', publish, 8_000)
    expect(noted).toHaveLength(2)
    expect(request).toHaveBeenCalledTimes(6)
  })

  it('names the scope of a principal\'s keys at generation 0 whatever generation its partition has reached, in the profile of the origin it runs for', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const profiles: Readonly<Record<string, Profile>> = { 'https://nym.example': 'nym' }
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: (origin) => profiles[origin], throughTunnel: () => false, generationOf: () => 3, noteKept: () => {} })
    await requests.verifierIpfsPublish('app.example', { op: 'keys' }, 8_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ partition: 'code:app.example#3', keys: 'code:app.example' }), 8_000, undefined)
    await requests.verifierIpfsPublish('app.example', { op: 'key-create', label: 'site' }, 8_000, 'https://nym.example')
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ partition: 'code:nym:app.example#3', keys: 'code:nym:app.example', route: 'nym' }), 8_000, undefined)
    await requests.verifierIpfsPublish('other.example', { op: 'keys' }, 8_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ keys: 'code:other.example' }), 8_000, undefined)
  })

  it('does not take the node\'s own question as a page\'s: the operation a page can ask has no publishing in its type', () => {
    const { requests } = up()
    const never = (): void => {
      // @ts-expect-error a page's operation is one of IpfsPageOp
      void requests.verifierIpfsPublish('app.example', { op: 'publishing' }, 8_000)
    }
    expect(never).toBeTypeOf('function')
  })

  describe('what the node says of its publishing', () => {
    const publishing = { op: 'publishing', keys: 'sealed', plainLeft: false, roots: 1, names: 1, republishes: { ok: 2, 'no-peer': 0, failed: 0, skipped: 0 } } as const
    function asking (reply: () => Promise<unknown>, running = true) {
      const gate = new ListeningGate(10_000)
      gate.starting()
      gate.listening()
      const request = vi.fn(reply)
      const startHost = vi.fn()
      const noteKept = vi.fn()
      const requests = createVerifierRequests({ startHost, listeningGate: gate, supervisor: () => running ? { request } as unknown as HostSupervisor : undefined, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept })
      return { request, requests, startHost, noteKept }
    }

    it('asks under the partition name that no principal has, for no principal, and notes that nobody kept anything', async () => {
      const { request, requests, startHost, noteKept } = asking(async () => ({ ok: true, published: publishing }))
      expect(await requests.verifierIpfsPublishing(4_000)).toEqual(publishing)
      expect(request).toHaveBeenCalledWith({ kind: 'ipfs-publish', partition: 'code:orivon-internal', keys: 'code:orivon-internal', publish: { op: 'publishing' }, deadlineMs: 4_000 }, 4_000, undefined)
      expect(startHost).not.toHaveBeenCalled()
      expect(noteKept).not.toHaveBeenCalled()
    })

    it('answers nothing, and starts nothing, when the verifier host is not running', async () => {
      const { request, requests, startHost } = asking(async () => ({ ok: true, published: publishing }), false)
      expect(await requests.verifierIpfsPublishing(4_000)).toBeUndefined()
      expect(request).not.toHaveBeenCalled()
      expect(startHost).not.toHaveBeenCalled()
    })

    it('wakes the verifier host for the question no page is behind, and waits until it listens', async () => {
      const gate = new ListeningGate(10_000)
      gate.starting()
      const startHost = vi.fn()
      const requests = createVerifierRequests({ startHost, listeningGate: gate, supervisor: () => ({ request: vi.fn() }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
      let woken = false
      const waking = requests.verifierHostAwake().then(() => { woken = true })
      await Promise.resolve()
      expect(startHost).toHaveBeenCalledOnce()
      expect(woken).toBe(false)
      gate.listening()
      await waking
      expect(woken).toBe(true)
    })

    it('fails to wake a host that never started, so the caller can go on without it', async () => {
      const gate = new ListeningGate(10_000)
      gate.listening()
      const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => undefined, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
      await expect(requests.verifierHostAwake()).rejects.toThrow('has not started')
    })

    it.each([
      ['a failure reply', async () => ({ ok: false, failure: 'unavailable', reason: 'no' })],
      ['another operation\'s answer', async () => ({ ok: true, published: { op: 'provided', provided: [], reachable: true } })],
      ['a host that rejects', async () => { throw new Error('the host went away') }]
    ])('answers nothing instead of throwing on %s', async (_what, reply) => {
      const { requests } = asking(reply)
      await expect(requests.verifierIpfsPublishing(4_000)).resolves.toBeUndefined()
    })
  })

  it('keeps what a principal stores apart for each profile its website runs in, so a site moved into a tunnel\'s profile does not find what it kept outside it', async () => {
    const profiles: Readonly<Record<string, Profile>> = { 'https://nym.example': 'nym', 'https://proxied.example': 'socks5', 'https://off.example': 'direct' }
    const { request, requests } = up((origin) => profiles[origin])
    const partitionOf = async (origin: string | undefined): Promise<unknown> => {
      await requests.verifierIpfsPins('app.example', 6_000, origin)
      return (request.mock.lastCall as unknown as [{ partition: string }])[0].partition
    }
    expect(await partitionOf('https://elsewhere.example')).toBe('code:app.example')
    expect(await partitionOf(undefined)).toBe('code:app.example')
    expect(await partitionOf('https://nym.example')).toBe('code:nym:app.example')
    expect(await partitionOf('https://proxied.example')).toBe('code:socks5:app.example')
    expect(await partitionOf('https://off.example')).toBe('code:direct:app.example')
  })

  it('puts every read and keep of a principal in the partition of its profile', async () => {
    const { request, requests } = up(() => 'nym')
    const origin = 'https://nym.example'
    await requests.verifierIpfsGet('app.example', 'bafy', undefined, 1000, 9_000, origin)
    await requests.verifierIpfsFolder('app.example', 'bafy', undefined, 9_000, origin)
    await requests.verifierIpfsGet('app.example', READ_CID, undefined, 500, 8_000, origin)
    await requests.verifierIpfsPins('app.example', 6_000, origin)
    await requests.verifierRecordFetch('app.example', 'arw', 'A'.repeat(43), undefined, 500, 8_000, origin)
    const partitions = (request.mock.calls as unknown as Array<[{ partition: string }]>).map(([sent]) => sent.partition)
    expect(partitions).toEqual(Array<string>(5).fill('code:nym:app.example'))
  })
})

describe('the partition of a principal\'s code, and the record of what it asked the node to keep', () => {
  function upWith (generationOf: (principal: string) => number, noteKept: (principal: string) => void = () => {}) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf, noteKept })
    return { request, requests }
  }


  it('names generation 0 `code:<principal>`, and a later one apart from every other principal\'s', () => {
    expect(codePartition('https://app.example', 0)).toBe('code:https://app.example')
    const names = new Set<string>()
    for (const principal of ['https://app.example', 'integration:https://app.example#feed', 'https://other.example']) {
      for (const generation of [0, 1, 2, 10]) names.add(codePartition(principal, generation))
    }
    expect(names.size).toBe(12)
  })

  it('names a profile\'s partition apart from the shared one and from every other profile\'s, in every generation', () => {
    expect(codePartition('app.example', 0, 'socks5')).toBe('code:socks5:app.example')
    expect(codePartition('app.example', 3, 'socks5')).toBe('code:socks5:app.example#3')
    const names = new Set<string>()
    for (const profile of [undefined, 'nym', 'socks5', 'direct'] as const) {
      for (const generation of [0, 1, 2, 10]) names.add(codePartition('app.example', generation, profile))
    }
    expect(names.size).toBe(16)
  })

  it('keeps the partition a call named when it started, though the principal is retired while the call waits for the host', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    const request = vi.fn(async () => ({ ok: true }))
    let generation = 0
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => generation, noteKept: () => {} })
    const asked = requests.verifierIpfsGet('https://app.example', 'bafy', undefined, 10, 1_000)
    generation = 1
    gate.listening()
    await asked
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-get', partition: 'code:https://app.example' }), 1_000, undefined)
  })

  it('reads and lists in the generation the principal has reached, and in no other', async () => {
    const generations = new Map([['https://app.example', 3]])
    const { request, requests } = upWith((principal) => generations.get(principal) ?? 0)
    await requests.verifierIpfsGet('https://app.example', 'bafy', undefined, 10, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-get', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsGet('https://app.example', READ_CID, undefined, 10, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-get', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsPins('https://app.example', 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-pins', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsPins('https://other.example', 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-pins', partition: 'code:https://other.example' }), 1_000, undefined)
  })

})

describe('a request nobody waits for any more', () => {
  it('gives the host\'s supervisor the signal of the call, for every request a principal\'s code makes and for a read of Ethereum', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    const left = new AbortController()
    const lastSignal = (): unknown => request.mock.calls.at(-1)?.at(2)
    await requests.verifierEthRpc('https://example.eth', 'eth_chainId', [], 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
    await requests.verifierIpfsGet('app.example', 'bafy', undefined, 10, 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
    await requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
    await requests.verifierIpfsPins('app.example', 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
  })
})

describe('a read the browser put the host to sleep under', () => {
  const asleep = (forgetting = false): HostIdleError => new HostIdleError('the verifier host is idle', forgetting)

  /** A host whose answer to the nth request (from 1) is `script(n)`: a thrown error rejects. */
  function scripted (script: (call: number) => unknown, inputs: { readonly profileOf?: (origin: string) => Profile | undefined, readonly choiceOf?: (origin: string) => object, readonly generationOf?: () => number } = {}) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    let started = 0
    const request = vi.fn(async (_message: unknown, _timeoutMs: number, _signal?: AbortSignal): Promise<unknown> => {
      const answer = script(request.mock.calls.length)
      if (answer instanceof Error) throw answer
      return answer
    })
    const requests = createVerifierRequests({
      startHost: () => { started += 1 },
      listeningGate: gate,
      supervisor: () => ({ request }) as unknown as HostSupervisor,
      choiceOf: inputs.choiceOf ?? (() => ({})),
      profileOf: inputs.profileOf ?? (() => undefined),
      throughTunnel: () => false,
      generationOf: inputs.generationOf ?? (() => 0),
      noteKept: () => {}
    })
    return { request, requests, started: () => started }
  }
  const messageOf = (request: { readonly mock: { readonly calls: ReadonlyArray<readonly unknown[]> } }, call: number): Record<string, unknown> => request.mock.calls[call - 1]?.[0] as Record<string, unknown>

  afterEach(() => { vi.useRealTimers() })

  it('is asked again and answered, and the host is asked to be awake for each try', async () => {
    const { request, requests, started } = scripted((call) => call === 1 ? asleep() : { ok: true })
    await expect(requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000)).resolves.toEqual({ ok: true })
    expect(request).toHaveBeenCalledTimes(2)
    expect(started()).toBe(2)
  })

  it('is asked again for every read there is, and each try is the same question', async () => {
    const outcome = { kind: 'stop', reason: 'no-record' }
    const calls: ReadonlyArray<readonly [string, (r: ReturnType<typeof createVerifierRequests>) => Promise<unknown>, unknown]> = [
      ['mount', async (r) => await r.verifierContentAddress('https://vitalik.eth'), new Error('stop here')],
      ['eth-rpc', async (r) => await r.verifierEthRpc('https://x.example', 'eth_call', [], 5_000), { ok: true }],
      ['name-records', async (r) => await r.verifierNameRecords('https://x.example', 'a.eth', 5_000), { ok: true }],
      ['dnslink-values', async (r) => await r.verifierDnslinkValues('https://x.example', 'a.example', 5_000), { ok: true }],
      ['name-outcome', async (r) => await r.askOutcome('a.eth', undefined), outcome],
      ['ipfs-get', async (r) => await r.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000), { ok: true }],
      ['ipfs-folder', async (r) => await r.verifierIpfsFolder('app.example', READ_CID, undefined, 5_000), { ok: true }],
      ['ipfs-pins', async (r) => await r.verifierIpfsPins('app.example', 5_000), { ok: true }],
      ['record-fetch', async (r) => await r.verifierRecordFetch('app.example', 'ipfs', READ_CID, undefined, 10, 5_000), { ok: true }]
    ]
    for (const [kind, ask, answer] of calls) {
      const { request, requests } = scripted((call) => call === 1 ? asleep() : answer)
      const result = ask(requests)
      if (answer instanceof Error) await expect(result).rejects.toThrow('stop here')
      else await expect(result).resolves.toEqual(answer)
      expect(request, kind).toHaveBeenCalledTimes(2)
      expect(messageOf(request, 2), kind).toEqual(messageOf(request, 1))
      expect(messageOf(request, 1).kind, kind).toBe(kind)
    }
  })

  it('is asked from the route, the partition and the choice that hold at the try, never from the old message', async () => {
    let profile: Profile | undefined
    let generation = 0
    let choice: object = {}
    const { request, requests } = scripted((call) => call === 1 ? asleep() : { ok: true }, { profileOf: () => profile, generationOf: () => generation, choiceOf: () => choice })
    const asked = requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000, 'https://site.example')
    // The person switched the tab to a tunnel and deleted the site while the host slept.
    profile = 'nym'
    generation = 1
    await asked
    expect(messageOf(request, 1)).toMatchObject({ kind: 'ipfs-get', partition: codePartition('app.example', 0, undefined) })
    expect(messageOf(request, 1)).not.toHaveProperty('route')
    expect(messageOf(request, 2)).toMatchObject({ kind: 'ipfs-get', partition: codePartition('app.example', 1, 'nym'), route: 'nym' })

    const mounts = scripted((call) => call === 1 ? asleep() : new Error('stop here'), { choiceOf: () => choice })
    choice = { loadFrom: 'ipfs-node' }
    const mounting = mounts.requests.verifierContentAddress('https://pick.eth')
    // The person switched the row it was read through Off meanwhile.
    choice = { loadFrom: 'swarm-node', crossCheck: true }
    await expect(mounting).rejects.toThrow('stop here')
    expect(messageOf(mounts.request, 2)).toMatchObject({ kind: 'mount', loadFrom: 'swarm-node', crossCheck: true })
  })

  it('is never asked again when it writes: a publish, an unpin, a forget of a name and a broadcast fail with the sleep', async () => {
    const writes: ReadonlyArray<readonly [string, (r: ReturnType<typeof createVerifierRequests>) => Promise<unknown>]> = [
      ['provide', async (r) => await r.verifierIpfsPublish('app.example', { op: 'provide', cid: 'bafy' }, 5_000)],
      ['unprovide', async (r) => await r.verifierIpfsPublish('app.example', { op: 'unprovide', cid: 'bafy' }, 5_000)],
      ['key-create', async (r) => await r.verifierIpfsPublish('app.example', { op: 'key-create', label: 'site' }, 5_000)],
      ['unpin', async (r) => await r.verifierIpfsUnpinIn('app.example', undefined, 'bafy', 5_000)],
      ['name-forget', async (r) => await r.verifierNameForget('a.eth', 5_000)],
      ['eth_sendRawTransaction', async (r) => await r.verifierEthRpc('https://x.example', 'eth_sendRawTransaction', ['0x02'], 5_000)],
      ['a method nobody listed', async (r) => await r.verifierEthRpc('https://x.example', 'eth_sendTransaction', [{}], 5_000)]
    ]
    for (const [what, ask] of writes) {
      const { request, requests } = scripted(() => asleep())
      await expect(ask(requests), what).rejects.toBeInstanceOf(HostIdleError)
      expect(request, what).toHaveBeenCalledTimes(1)
    }
  })

  it('is never asked again when the person asked for the sleep to clear what the host held, nor after its caller gave up, nor when the host failed', async () => {
    const forgetting = scripted(() => asleep(true))
    await expect(forgetting.requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000)).rejects.toMatchObject({ forgetting: true })
    expect(forgetting.request).toHaveBeenCalledTimes(1)

    const left = new AbortController()
    const gaveUp = scripted(() => { left.abort(); return asleep() })
    await expect(gaveUp.requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000, undefined, left.signal)).rejects.toBeInstanceOf(HostIdleError)
    expect(gaveUp.request).toHaveBeenCalledTimes(1)

    const down = scripted(() => new Error('the verifier host exited with code 9'))
    await expect(down.requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000)).rejects.toThrow('exited with code 9')
    expect(down.request).toHaveBeenCalledTimes(1)
  })

  it('is asked again a few times and no more, then fails with the sleep', async () => {
    const { request, requests } = scripted(() => asleep())
    await expect(requests.verifierIpfsGet('app.example', READ_CID, undefined, 10, 5_000)).rejects.toThrow('the verifier host is idle')
    expect(request).toHaveBeenCalledTimes(1 + IDLE_RETRIES)
  })

  it('is asked again only within the deadline it was given, each try with what is left of it', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const { request, requests } = scripted(() => { vi.setSystemTime(Date.now() + 3_000); return asleep() })
    await expect(requests.verifierEthRpc('https://x.example', 'eth_call', [], 5_000)).rejects.toBeInstanceOf(HostIdleError)
    // 5 000 ms for the first try; 3 000 ms passed, so 2 000 ms for the second; 6 000 ms passed, and the deadline is over.
    expect(request).toHaveBeenCalledTimes(2)
    expect(request.mock.calls.map((call) => call[1])).toEqual([5_000, 2_000])
    expect(request.mock.calls.map((call) => (call[0] as { deadlineMs: number }).deadlineMs)).toEqual([5_000, 2_000])
  })
})
