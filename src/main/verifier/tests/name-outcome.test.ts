// The question "what becomes of this host", as main asks it of the verifier host and as the host's answer to it is read: the request names the host and the route of
// the tab that asks, waits as long as a mount of a name does on that route, and the reply is checked field by field, since the host is a separate process.

import { describe, expect, it, vi } from 'vitest'
import { MAX_ADDRESS_RECORDS } from '../../../protocols/verifier-host/address-records.js'
import { mountCeilingMs } from '../../../protocols/verifier-host/pace.js'
import type { FromHost, TunnelRoute } from '../../../protocols/verifier-host/protocol.js'
import type { Profile } from '../../route/site-partition.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { isFromHost, isHostReplyValue } from '../host-messages.js'
import { ListeningGate } from '../listening-gate.js'
import { isNameOutcome } from '../name-outcome-check.js'
import { createVerifierRequests } from '../verifier-requests.js'

const MOUNT_GRACE_MS = 5_000

function setup (reply: unknown = { kind: 'content' }, profile: Profile | undefined = undefined, tunnelled = false) {
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const request = vi.fn(async (_message: unknown, _ms?: number, _signal?: AbortSignal) => reply)
  const barred = vi.fn((_origin: string, _id?: number) => false)
  const requests = createVerifierRequests({
    startHost: () => {},
    listeningGate: gate,
    supervisor: () => ({ request }) as unknown as HostSupervisor,
    barredOf: barred,
    choiceOf: () => ({}),
    profileOf: () => profile,
    throughTunnel: () => tunnelled,
    generationOf: () => 0,
    noteKept: () => {}
  })
  return { request, requests, barred }
}

describe('askOutcome', () => {
  it('asks the host what becomes of the host name and gives back what it said', async () => {
    const { request, requests } = setup({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(await requests.askOutcome('site.sol')).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(request).toHaveBeenCalledWith({ kind: 'name-outcome', host: 'site.sol' }, mountCeilingMs(false) + MOUNT_GRACE_MS, undefined)
  })

  it('waits as long as a mount of a name does on the route of the tab: the tunnel ceiling for a tunnel profile or a browser on a tunnel', async () => {
    const onTunnel = setup({ kind: 'engine' }, 'nym' as Profile)
    await onTunnel.requests.askOutcome('site.sol', undefined, 7)
    expect(onTunnel.request).toHaveBeenCalledWith({ kind: 'name-outcome', host: 'site.sol', route: 'nym' satisfies TunnelRoute }, mountCeilingMs(true) + MOUNT_GRACE_MS, undefined)
    expect(onTunnel.barred).toHaveBeenCalledWith('https://site.sol', 7)
    const browserTunnel = setup({ kind: 'engine' }, undefined, true)
    await browserTunnel.requests.askOutcome('site.sol')
    expect(browserTunnel.request).toHaveBeenCalledWith(expect.anything(), mountCeilingMs(true) + MOUNT_GRACE_MS, undefined)
  })

  it('hands the host the signal that stops the walk', async () => {
    const { request, requests } = setup()
    const stopper = new AbortController()
    await requests.askOutcome('site.sol', stopper.signal)
    expect(request.mock.calls[0]?.[2]).toBe(stopper.signal)
  })

  it('is a stop of "invalid-name" for a host a URL cannot hold, and asks nobody', async () => {
    const { request, requests } = setup()
    expect(await requests.askOutcome('bad host.sol')).toEqual({ kind: 'stop', reason: 'invalid-name' })
    expect(request).not.toHaveBeenCalled()
  })

  it('throws for a tab whose tunnel cannot carry the page, so nothing is sent direct', async () => {
    const { request, requests, barred } = setup()
    barred.mockReturnValue(true)
    await expect(requests.askOutcome('site.sol')).rejects.toThrow('tunnel')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('the reply to a question of what becomes of a host', () => {
  it('is an outcome the chain can end in', () => {
    for (const value of [{ kind: 'content' }, { kind: 'engine' }, { kind: 'address', addresses: ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'] }, { kind: 'stop', reason: 'not-found' }, { kind: 'stop', reason: 'stopped' }, { kind: 'stop', reason: 'revoked' }]) {
      expect(isNameOutcome(value)).toBe(true)
      expect(isHostReplyValue('name-outcome', value)).toBe(true)
    }
  })

  it.each([
    ['no outcome', null],
    ['text', 'content'],
    ['an unknown kind', { kind: 'proxy' }],
    ['a stop with no reason', { kind: 'stop' }],
    ['a stop with a reason that is not one', { kind: 'stop', reason: 'because' }],
    ['an address outcome with no addresses', { kind: 'address', addresses: [] }],
    ['an address outcome whose addresses are not a list', { kind: 'address', addresses: '93.184.216.34' }],
    ['an address that is a name', { kind: 'address', addresses: ['example.com'] }],
    ['an address in a spelling an address record is not written in', { kind: 'address', addresses: ['2130706433'] }],
    ['an address that is not text', { kind: 'address', addresses: [5] }],
    ['more addresses than a resolver may say', { kind: 'address', addresses: Array.from({ length: MAX_ADDRESS_RECORDS + 1 }, (_, index) => `93.184.216.${String(index + 1)}`) }]
  ])('is refused for %s', (_what, value) => {
    expect(isNameOutcome(value)).toBe(false)
    expect(isHostReplyValue('name-outcome', value)).toBe(false)
  })
})

describe('a call to a name resolver over a names code, as the host posts it', () => {
  const call = (change: Record<string, unknown> = {}): FromHost => ({ type: 'code-call', id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['site.sol'], deadlineMs: 5_000, onBehalfOf: 'load of site.sol', provider: 'r1', ...change }) as FromHost

  it.each(['NAMES_0_1', 'NAMES_0_2', 'NAMES_0_3'])('is accepted over %s', (code) => {
    expect(isFromHost(call({ code }))).toBe(true)
  })

  it('is refused over a code that is not a names code, and for any function but resolve', () => {
    expect(isFromHost(call({ code: 'NAMES_0_4' }))).toBe(false)
    expect(isFromHost(call({ fn: 'setRecord' }))).toBe(false)
    expect(isFromHost(call({ code: 'NAMES_0_3', fn: 'ownerOf' }))).toBe(false)
  })
})
