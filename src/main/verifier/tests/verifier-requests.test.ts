import { describe, expect, it, vi } from 'vitest'
import { mountCeilingMs } from '../../../protocols/verifier-host/pace.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { createVerifierRequests } from '../verifier-requests.js'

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

  it('asks nothing of the host for an origin no protocol serves', async () => {
    const { request, requests } = setup()
    expect(await requests.verifierContentAddress('https://example.com')).toBeUndefined()
    expect(request).not.toHaveBeenCalled()
  })
})
