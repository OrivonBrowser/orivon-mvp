import { describe, expect, it, vi } from 'vitest'
import { mountCeilingMs } from '../../../protocols/verifier-host/pace.js'
import type { HostSupervisor } from '../host-supervisor.js'
import type { Profile } from '../../route/site-partition.js'
import { ListeningGate } from '../listening-gate.js'
import { codePartitionOf, createVerifierRequests } from '../verifier-requests.js'

const MOUNT_GRACE_MS = 5_000

function setup (route: { route?: never } = {}) {
  const gate = new ListeningGate(10_000)
  gate.starting()
  const request = vi.fn(async () => { throw new Error('stop here') })
  let tunnelled = false
  const requests = createVerifierRequests({
    startHost: () => {},
    listeningGate: gate,
    supervisor: () => ({ request }) as unknown as HostSupervisor,
    routeOf: () => route,
    choiceOf: () => ({}),
    profileOf: () => undefined,
    throughTunnel: () => tunnelled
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
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, routeOf: () => ({}), choiceOf, profileOf: () => undefined, throughTunnel: () => false })
    await expect(requests.verifierContentAddress('https://pick.eth')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith({ kind: 'mount', host: 'pick.eth', partition: 'https://pick.eth', loadFrom: 'swarm-node', crossCheck: true }, expect.any(Number))
    await expect(requests.verifierContentAddress('https://other.eth', 'https://app.example')).rejects.toThrow('stop here')
    expect(request).toHaveBeenLastCalledWith({ kind: 'mount', host: 'other.eth', partition: 'https://app.example' }, expect.any(Number))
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
    const routeOf = vi.fn((origin: string) => origin === 'https://tunnelled.eth' ? { route: 'nym' as const } : {})
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, routeOf, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false })
    const asked = requests.verifierEthRpc('https://tunnelled.eth', 'eth_getBalance', ['0xa1'], 12_000)
    expect(routeOf).not.toHaveBeenCalled()
    gate.listening()
    expect(await asked).toMatchObject({ ok: true, result: '0x1' })
    expect(request).toHaveBeenCalledWith({ kind: 'eth-rpc', method: 'eth_getBalance', params: ['0xa1'], route: 'nym' }, 12_000)
  })

  it('names no route for a direct origin, and passes on a call told not to follow an offchain lookup', async () => {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true, result: null, answeredBy: { provider: 'helios', proven: true } }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, routeOf: () => ({}), choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false })
    await requests.verifierEthRpc('https://example.eth', 'eth_call', [{ to: '0xa1' }], 5_000, false)
    expect(request).toHaveBeenCalledWith({ kind: 'eth-rpc', method: 'eth_call', params: [{ to: '0xa1' }], ccipRead: false }, 5_000)
    await requests.verifierEthRpc('https://example.eth', 'eth_chainId', [], 5_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'eth-rpc', method: 'eth_chainId', params: [] }, 5_000)
  })
})

describe('the reads and keeps for a principal\'s code', () => {
  function up (routeOf: (origin: string) => { route?: 'nym' } = () => ({}), profileOf: (origin: string) => Profile | undefined = () => undefined) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, routeOf, choiceOf: () => ({}), profileOf, throughTunnel: () => false })
    return { request, requests }
  }

  it('reads in the partition of the principal and no other, on the route of the origin it runs for', async () => {
    const { request, requests } = up((origin) => origin === 'https://tunnelled.eth' ? { route: 'nym' } : {})
    await requests.verifierIpfsGet('app.example', 'bafy', 'docs/b.txt', 1000, 9_000, 'https://tunnelled.eth')
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-get', cid: 'bafy', path: 'docs/b.txt', partition: 'code:app.example', maxBytes: 1000, route: 'nym' }, 9_000)
    await requests.verifierSwarmGet('app.example', 'ab'.repeat(32), undefined, 500, 8_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'swarm-get', reference: 'ab'.repeat(32), partition: 'code:app.example', maxBytes: 500 }, 8_000)
  })

  it('adds, pins, lets go and lists in the same partition', async () => {
    const { request, requests } = up()
    const bytes = new Uint8Array([1, 2])
    await requests.verifierIpfsAdd('app.example', bytes, 7_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-add', partition: 'code:app.example', bytes }, 7_000)
    await requests.verifierIpfsPin('app.example', 'bafy', false, 7_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pin', cid: 'bafy', partition: 'code:app.example', deadlineMs: 7_000 }, 7_000)
    await requests.verifierIpfsPin('app.example', 'bafy', true, 7_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pin', cid: 'bafy', partition: 'code:app.example', unpin: true, deadlineMs: 7_000 }, 7_000)
    await requests.verifierIpfsPins('app.example', 6_000)
    expect(request).toHaveBeenLastCalledWith({ kind: 'ipfs-pins', partition: 'code:app.example' }, 6_000)
  })

  it('keeps what a principal stores apart for each profile its website runs in, so a site moved into a tunnel\'s profile does not find what it kept outside it', async () => {
    const profiles: Readonly<Record<string, Profile>> = { 'https://nym.example': 'nym', 'https://proxied.example': 'socks5', 'https://off.example': 'direct' }
    const { request, requests } = up(() => ({}), (origin) => profiles[origin])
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
    const { request, requests } = up(() => ({ route: 'nym' }), () => 'nym')
    const origin = 'https://nym.example'
    await requests.verifierIpfsGet('app.example', 'bafy', undefined, 1000, 9_000, origin)
    await requests.verifierSwarmGet('app.example', 'ab'.repeat(32), undefined, 500, 8_000, origin)
    await requests.verifierIpfsAdd('app.example', new Uint8Array([1]), 7_000, origin)
    await requests.verifierIpfsPin('app.example', 'bafy', false, 7_000, origin)
    await requests.verifierIpfsPins('app.example', 6_000, origin)
    const partitions = (request.mock.calls as unknown as Array<[{ partition: string }]>).map(([sent]) => sent.partition)
    expect(partitions).toEqual(Array<string>(5).fill('code:nym:app.example'))
  })

  it('names the partition of a profile the same way for whoever forgets it', () => {
    expect(codePartitionOf('app.example', undefined)).toBe('code:app.example')
    expect(codePartitionOf('app.example', 'socks5')).toBe('code:socks5:app.example')
  })
})
