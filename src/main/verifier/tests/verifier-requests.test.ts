import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mountCeilingMs } from '../../../protocols/verifier-host/pace.js'
import type { HostSupervisor } from '../host-supervisor.js'
import type { Profile } from '../../route/site-partition.js'
import { ListeningGate } from '../listening-gate.js'
import { codePartition, createVerifierRequests } from '../verifier-requests.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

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

describe('verifierEthRpc on a test network that fails', () => {
  it('logs the reason once for each network and reason, and not the reply of a network that is off or a mainnet failure', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const replies = [
      { ok: false, failure: 'unavailable', reason: 'invalid network: hoodi' },
      { ok: false, failure: 'unavailable', reason: 'invalid network: hoodi' },
      { ok: false, failure: 'unavailable', reason: 'test networks are off' },
      { ok: false, failure: 'unavailable', reason: 'no light client' }
    ]
    const request = vi.fn(async () => replies.shift())
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await requests.verifierEthRpc('https://x.eth', 'eth_chainId', [], 5_000, undefined, undefined, 'hoodi')
      await requests.verifierEthRpc('https://x.eth', 'eth_chainId', [], 5_000, undefined, undefined, 'hoodi')
      await requests.verifierEthRpc('https://x.eth', 'eth_chainId', [], 5_000, undefined, undefined, 'sepolia')
      await requests.verifierEthRpc('https://x.eth', 'eth_chainId', [], 5_000)
      expect(log.mock.calls).toEqual([['[verifier] hoodi: invalid network: hoodi']])
    } finally {
      log.mockRestore()
    }
  })
})

describe('verifierEthRpc, when a page chooses the words of the failure', () => {
  /** A request object whose host fails every read with a reason that names the block the page asked for, as the light client's own words do. */
  function failing () {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async (message: { readonly params: readonly unknown[] }) => ({ ok: false, failure: 'unverifiable', reason: `block not found: ${String(message.params[1])}` }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    return async (network: 'gnosis' | 'sepolia', block: string) => await requests.verifierEthRpc('https://x.eth', 'eth_getBalance', ['0xa1', block], 5_000, undefined, undefined, network)
  }

  it('writes no line for Gnosis Chain, which reports its own status, whatever a thousand distinct failures say', async () => {
    const read = failing()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (let n = 0; n < 1000; n++) await read('gnosis', `0x${n.toString(16)}`)
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
    }
  })

  it('writes at most 32 lines for a test network and then one saying more are not logged, whatever a thousand distinct failures say', async () => {
    const read = failing()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (let n = 0; n < 1000; n++) await read('sepolia', `0x${n.toString(16)}`)
      const lines = log.mock.calls.map((call) => String(call[0]))
      expect(lines).toHaveLength(33)
      expect(lines.slice(0, 32)).toEqual(Array.from({ length: 32 }, (_, n) => `[verifier] sepolia: block not found: 0x${n.toString(16)}`))
      expect(lines[32]).toBe('[verifier] further test network failures are not logged')
      await read('sepolia', '0x1')
      expect(log).toHaveBeenCalledTimes(33)
    } finally {
      log.mockRestore()
    }
  })

  it('still logs a repeat of a reason it has logged once, and nothing twice', async () => {
    const read = failing()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      for (let n = 0; n < 5; n++) await read('sepolia', '0x7')
      expect(log.mock.calls).toEqual([['[verifier] sepolia: block not found: 0x7']])
    } finally {
      log.mockRestore()
    }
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

describe('verifierNamePayTo', () => {
  function up (profileOf: (origin: string) => Profile | undefined = () => undefined) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true, recipient: null, provenance: { by: 'Helios', proven: true, block: 5 } }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {} })
    return { request, requests }
  }

  it('asks the host for the name and the coin on the route of the origin, and hands the cancel signal on', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    const left = new AbortController()
    await requests.verifierNamePayTo('https://tunnelled.eth', 'vitalik.eth', 60, 12_000, left.signal)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-pay-to', name: 'vitalik.eth', coinType: 60, route: 'nym' }, 12_000, left.signal)
    await requests.verifierNamePayTo('https://example.org', 'vitalik.eth', 0x80000064, 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-pay-to', name: 'vitalik.eth', coinType: 0x80000064 }, 5_000, undefined)
  })

  it('tells the host to follow no offchain lookup only when asked to, and sends nothing of it otherwise', async () => {
    const { request, requests } = up()
    await requests.verifierNamePayTo('https://example.org', 'vitalik.eth', 60, 5_000, undefined, undefined, false)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-pay-to', name: 'vitalik.eth', coinType: 60, ccipRead: false }, 5_000, undefined)
    await requests.verifierNamePayTo('https://example.org', 'vitalik.eth', 60, 5_000, undefined, undefined, true)
    expect(request).toHaveBeenLastCalledWith({ kind: 'name-pay-to', name: 'vitalik.eth', coinType: 60 }, 5_000, undefined)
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
    await requests.verifierSwarmGet('app.example', 'ab'.repeat(32), undefined, 500, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'swarm-get', reference: 'ab'.repeat(32), partition: 'code:app.example', maxBytes: 500 }, 8_000, undefined)
  })

  it('lists a folder in the partition of the principal, on the route of the origin it runs for', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    await requests.verifierIpfsFolder('app.example', 'bafy', 'docs', 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-folder', cid: 'bafy', path: 'docs', partition: 'code:nym:app.example', route: 'nym' }, 9_000, undefined)
    await requests.verifierIpfsFolder('app.example', 'bafy', undefined, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-folder', cid: 'bafy', partition: 'code:app.example' }, 8_000, undefined)
  })

  it('asks what a path is in the partition of the principal, on the route of the origin it runs for', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    await requests.verifierIpfsStat('app.example', 'bafy', 'docs', 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-stat', cid: 'bafy', path: 'docs', partition: 'code:nym:app.example', route: 'nym' }, 9_000, undefined)
    await requests.verifierIpfsStat('app.example', 'bafy', undefined, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-stat', cid: 'bafy', partition: 'code:app.example' }, 8_000, undefined)
  })

  it('asks for a block, who provides a content id and the record of a name in the partition of the principal, on the route of the origin it runs for', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? 'nym' : undefined)
    await requests.verifierIpfsBlock('app.example', 'bafy', false, 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-block', cid: 'bafy', partition: 'code:nym:app.example', deadlineMs: 9_000, route: 'nym' }, 9_000, undefined)
    await requests.verifierIpfsBlock('app.example', 'bafy', true, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-block', cid: 'bafy', partition: 'code:app.example', network: true, deadlineMs: 8_000 }, 8_000, undefined)
    await requests.verifierIpfsProviders('app.example', 'bafy', 3_000, 7, 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-providers', cid: 'bafy', partition: 'code:nym:app.example', timeoutMs: 3_000, max: 7, deadlineMs: 9_000, route: 'nym' }, 9_000, undefined)
    await requests.verifierIpnsRecord('app.example', 'k51', 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipns-record', name: 'k51', partition: 'code:nym:app.example', deadlineMs: 9_000, route: 'nym' }, 9_000, undefined)
    await requests.verifierIpnsRecord('app.example', 'k51', 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipns-record', name: 'k51', partition: 'code:app.example', deadlineMs: 8_000 }, 8_000, undefined)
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

  it('adds, pins, lets go and lists in the same partition', async () => {
    const { request, requests } = up()
    const bytes = new Uint8Array([1, 2])
    await requests.verifierIpfsAdd('app.example', bytes, 7_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-add', partition: 'code:app.example', bytes }, 7_000, undefined)
    await requests.verifierIpfsPin('app.example', 'bafy', false, 7_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pin', cid: 'bafy', partition: 'code:app.example', deadlineMs: 7_000 }, 7_000, undefined)
    await requests.verifierIpfsPin('app.example', 'bafy', true, 7_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pin', cid: 'bafy', partition: 'code:app.example', unpin: true, deadlineMs: 7_000 }, 7_000, undefined)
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

  it('imports a CAR in the same partition', async () => {
    const { request, requests } = up()
    const car = new Uint8Array([3, 4])
    await requests.verifierIpfsImport('app.example', car, 9_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-import', partition: 'code:app.example', bytes: car }, 9_000, undefined)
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
    await requests.verifierIpfsStat('app.example', 'bafy', undefined, 9_000, origin)
    await requests.verifierIpfsBlock('app.example', 'bafy', false, 9_000, origin)
    await requests.verifierIpfsProviders('app.example', 'bafy', 3_000, 7, 9_000, origin)
    await requests.verifierIpnsRecord('app.example', 'k51', 9_000, origin)
    await requests.verifierSwarmGet('app.example', 'ab'.repeat(32), undefined, 500, 8_000, origin)
    await requests.verifierIpfsAdd('app.example', new Uint8Array([1]), 7_000, origin)
    await requests.verifierIpfsPin('app.example', 'bafy', false, 7_000, origin)
    await requests.verifierIpfsPins('app.example', 6_000, origin)
    await requests.verifierRecordFetch('app.example', 'arw', 'A'.repeat(43), undefined, 500, 8_000, origin)
    const partitions = (request.mock.calls as unknown as Array<[{ partition: string }]>).map(([sent]) => sent.partition)
    expect(partitions).toEqual(Array<string>(11).fill('code:nym:app.example'))
  })
})

describe('the partition of a principal\'s code, and the record of what it asked the node to keep', () => {
  function upWith (generationOf: (principal: string) => number, noteKept: (principal: string) => void = () => {}, noteRead?: (principal: string) => void) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf, noteKept, ...(noteRead !== undefined && { noteRead }) })
    return { request, requests }
  }

  it('records a principal that reads Swarm content before the read goes out', async () => {
    const order: string[] = []
    const { request, requests } = upWith(() => 0, () => {}, (principal) => { order.push(`read ${principal}`) })
    request.mockImplementation(async () => { order.push('request'); return { ok: true } })
    await requests.verifierSwarmGet('integration:https://app.example#feed', 'ab'.repeat(32), undefined, 500, 8_000)
    expect(order).toEqual(['read integration:https://app.example#feed', 'request'])
  })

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

  it('reads, adds, pins, lets go and lists in the generation the principal has reached, and in no other', async () => {
    const generations = new Map([['https://app.example', 3]])
    const { request, requests } = upWith((principal) => generations.get(principal) ?? 0)
    const bytes = new Uint8Array([1])
    await requests.verifierIpfsGet('https://app.example', 'bafy', undefined, 10, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-get', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierSwarmGet('https://app.example', 'ab'.repeat(32), undefined, 10, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'swarm-get', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsAdd('https://app.example', bytes, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-add', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsImport('https://app.example', bytes, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-import', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsPin('https://app.example', 'bafy', true, 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-pin', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsPins('https://app.example', 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-pins', partition: 'code:https://app.example#3' }), 1_000, undefined)
    await requests.verifierIpfsPins('https://other.example', 1_000)
    expect(request).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'ipfs-pins', partition: 'code:https://other.example' }), 1_000, undefined)
  })

  it('records an add and a pin before it is sent, and no read, list or let-go', async () => {
    const events: string[] = []
    const { request, requests } = upWith(() => 0, (principal) => { events.push(`kept:${principal}`) })
    request.mockImplementation(async () => { events.push('sent'); return { ok: true } })
    await requests.verifierIpfsAdd('https://app.example', new Uint8Array([1]), 1_000)
    await requests.verifierIpfsPin('https://app.example', 'bafy', false, 1_000)
    await requests.verifierIpfsImport('https://app.example', new Uint8Array([1]), 1_000)
    expect(events).toEqual(['kept:https://app.example', 'sent', 'kept:https://app.example', 'sent', 'kept:https://app.example', 'sent'])
    events.length = 0
    await requests.verifierIpfsPin('https://app.example', 'bafy', true, 1_000)
    await requests.verifierIpfsPins('https://app.example', 1_000)
    await requests.verifierIpfsGet('https://app.example', 'bafy', undefined, 10, 1_000)
    await requests.verifierSwarmGet('https://app.example', 'ab'.repeat(32), undefined, 10, 1_000)
    expect(events).toEqual(['sent', 'sent', 'sent', 'sent'])
  })

  it('records an add that never gets an answer: it can still land in the node', async () => {
    const kept: string[] = []
    const { request, requests } = upWith(() => 0, (principal) => { kept.push(principal) })
    request.mockRejectedValue(new Error('timed out'))
    await expect(requests.verifierIpfsAdd('https://app.example', new Uint8Array([1]), 1_000)).rejects.toThrow('timed out')
    expect(kept).toEqual(['https://app.example'])
  })

  it('sends no keep that it could not record', async () => {
    const { request, requests } = upWith(() => 0, () => { throw new Error('the profile is read-only') })
    await expect(requests.verifierIpfsAdd('https://app.example', new Uint8Array([1]), 1_000)).rejects.toThrow('read-only')
    await expect(requests.verifierIpfsPin('https://app.example', 'bafy', false, 1_000)).rejects.toThrow('read-only')
    expect(request).not.toHaveBeenCalled()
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
    await requests.verifierSwarmGet('app.example', 'ab'.repeat(32), undefined, 10, 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
    await requests.verifierIpfsAdd('app.example', new Uint8Array([1]), 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
    await requests.verifierIpfsPin('app.example', 'bafy', false, 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
    await requests.verifierIpfsPins('app.example', 1_000, undefined, left.signal)
    expect(lastSignal()).toBe(left.signal)
  })
})
