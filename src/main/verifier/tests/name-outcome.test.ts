// The question "what becomes of this host", as main asks it of the verifier host and as the host's answer to it is read: the request names the host and the route of
// the front that asks, waits as long as a mount of a name does on that route, and the reply is checked field by field, since the host is a separate process.

import { describe, expect, it, vi } from 'vitest'
import { MAX_ADDRESS_RECORDS } from '../../../protocols/verifier-host/address-records.js'
import { mountCeilingMs } from '../../../protocols/verifier-host/pace.js'
import { MAX_PROVIDER_HANDLES } from '../../../protocols/verifier-host/protocol.js'
import type { FromHost, TunnelRoute } from '../../../protocols/verifier-host/protocol.js'
import type { Profile } from '../../route/site-partition.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { isFromHost, isHostReplyValue } from '../host-messages.js'
import { ListeningGate } from '../listening-gate.js'
import type { NameOutcome } from '../../../protocols/name-outcome.js'
import type { NameChainEntry } from '../../../protocols/verifier-host/protocol.js'
import { isNameOutcome, outcomeFits } from '../name-outcome-check.js'
import { createVerifierRequests } from '../verifier-requests.js'

const MOUNT_GRACE_MS = 5_000

function setup (reply: unknown = { kind: 'content' }, tunnelled = false, admits: (host: string, outcome: NameOutcome) => boolean = () => true) {
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const request = vi.fn(async (_message: unknown, _ms?: number, _signal?: AbortSignal) => reply)
  const profileOf = vi.fn((_origin: string, _id?: number): Profile | undefined => undefined)
  const barred = vi.fn((_origin: string, _id?: number) => false)
  const requests = createVerifierRequests({
    startHost: () => {},
    listeningGate: gate,
    supervisor: () => ({ request }) as unknown as HostSupervisor,
    barredOf: barred,
    choiceOf: () => ({}),
    profileOf,
    throughTunnel: () => tunnelled,
    outcomeAdmitted: admits,
    generationOf: () => 0,
    noteKept: () => {}
  })
  return { request, requests, profileOf, barred }
}

describe('askOutcome', () => {
  it('asks the host what becomes of the host name and gives back what it said', async () => {
    const { request, requests } = setup({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(await requests.askOutcome('site.sol', undefined)).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(request).toHaveBeenCalledWith({ kind: 'name-outcome', host: 'site.sol' }, mountCeilingMs(false) + MOUNT_GRACE_MS, undefined)
  })

  it.each<TunnelRoute>(['nym', 'socks5', 'integration'])('names the route the front travels in the request, and waits as long as a mount of a name does on a tunnel: %s', async (route) => {
    const { request, requests } = setup({ kind: 'engine' })
    await requests.askOutcome('site.sol', route)
    expect(request).toHaveBeenCalledWith({ kind: 'name-outcome', host: 'site.sol', route }, mountCeilingMs(true) + MOUNT_GRACE_MS, undefined)
  })

  it('waits as long as a tunnel does for a browser that is on one, on the host\'s own road', async () => {
    const browserTunnel = setup({ kind: 'engine' }, true)
    await browserTunnel.requests.askOutcome('site.sol', undefined)
    expect(browserTunnel.request).toHaveBeenCalledWith({ kind: 'name-outcome', host: 'site.sol' }, mountCeilingMs(true) + MOUNT_GRACE_MS, undefined)
  })

  it('takes the route from the front alone: no tab, tunnel choice or entry of a site is read', async () => {
    const { requests, profileOf, barred } = setup()
    await requests.askOutcome('site.sol', 'nym')
    await requests.askOutcome('site.sol', undefined)
    expect(profileOf).not.toHaveBeenCalled()
    expect(barred).not.toHaveBeenCalled()
  })

  it('hands the host the signal that stops the walk', async () => {
    const { request, requests } = setup()
    const stopper = new AbortController()
    await requests.askOutcome('site.sol', undefined, stopper.signal)
    expect(request.mock.calls[0]?.[2]).toBe(stopper.signal)
  })

  it('is a stop of "invalid-name" for a host a URL cannot hold, and asks nobody', async () => {
    const { request, requests } = setup()
    expect(await requests.askOutcome('bad host.sol', undefined)).toEqual({ kind: 'stop', reason: 'invalid-name' })
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects when the host is down or restarting, and answers nothing in its place', async () => {
    const { request, requests } = setup()
    request.mockRejectedValueOnce(new Error('the verifier host is not running'))
    await expect(requests.askOutcome('site.sol', 'nym')).rejects.toThrow('not running')
  })
})

describe('askOutcome against the groups main holds', () => {
  it('hands the check the host and what the verifier host said, and refuses a reply the check refuses as the reply of a host that lies', async () => {
    const admits = vi.fn((_host: string, _outcome: NameOutcome) => false)
    const { requests } = setup({ kind: 'engine' }, false, admits)
    await expect(requests.askOutcome('secret.sol', undefined)).rejects.toThrow('not one')
    expect(admits).toHaveBeenCalledWith('secret.sol', { kind: 'engine' })
  })

  it('gives back a reply the check admits', async () => {
    const { requests } = setup({ kind: 'engine' }, false, () => true)
    expect(await requests.askOutcome('site.sol', undefined)).toEqual({ kind: 'engine' })
  })
})

describe('an outcome against the rows of the group of the host', () => {
  const row = (namespace: string, handle: string, extra: Partial<Extract<NameChainEntry, { handle: string }>> = {}): NameChainEntry => ({ namespace, handle, name: `Names ${handle}`, reaches: false, ...extra })
  const engine = (namespace: string, state?: 'on' | 'off'): NameChainEntry => ({ namespace, kind: 'engine', ...(state === undefined ? {} : { state }) })
  const ENGINE: NameOutcome = { kind: 'engine' }
  const ADDRESS: NameOutcome = { kind: 'address', addresses: ['93.184.216.34'] }

  it('admits content and every stop, whatever the groups hold: they are pages the verifier serves', () => {
    for (const outcome of [{ kind: 'content' }, { kind: 'stop', reason: 'not-found' }, { kind: 'stop', reason: 'revoked' }] as const) expect(outcomeFits('a.sol', outcome, [])).toBe(true)
  })

  it.each([
    ['an on engine row after a row that is asked', [row('.sol', 'r1'), engine('.sol')], true],
    ['an engine row alone', [engine('.sol')], true],
    ['an engine row that is off', [row('.sol', 'r1'), engine('.sol', 'off')], false],
    ['no engine row', [row('.sol', 'r1')], false],
    ['an engine row below a stopped row, which ends the chain on its own page', [row('.sol', 'r1', { state: 'stopped' }), engine('.sol')], false],
    ['an engine row below a revoked row', [row('.sol', 'r1', { state: 'revoked' }), engine('.sol')], false],
    ['an engine row below a row that is off', [row('.sol', 'r1', { state: 'off' }), engine('.sol')], true],
    ['an engine row of another group', [row('.sol', 'r1'), engine('.zed')], false]
  ] as const)('admits the engine for a `.sol` name only for %s: %s', (_what, rows, admitted) => {
    expect(outcomeFits('a.sol', ENGINE, rows)).toBe(admitted)
  })

  it('never admits the engine, or an address, for a name under a closed namespace, whatever state its row names: a host that lies cannot send the name to DNS', () => {
    const closed = (state?: 'on' | 'off'): NameChainEntry => ({ ...engine('.sol', state), closed: 'it is being added now' })
    for (const state of [undefined, 'on', 'off'] as const) {
      expect(outcomeFits('a.sol', ENGINE, [closed(state)]), `closed ${String(state)}`).toBe(false)
      expect(outcomeFits('a.sol', ADDRESS, [closed(state), row('*', 'r2', { code: 'NAMES_0_3' })]), `address, closed ${String(state)}`).toBe(false)
    }
    expect(outcomeFits('a.sol', { kind: 'stop', reason: 'unavailable' }, [closed()]), 'the page of the closure is allowed').toBe(true)
    expect(outcomeFits('a.zed', ENGINE, [closed(), engine('*')]), 'every other name keeps its path').toBe(true)
  })

  it('reads the group of `*` for a domain with no group, and never for one that has its own', () => {
    expect(outcomeFits('a.zed', ENGINE, [row('.sol', 'r1'), engine('*')])).toBe(true)
    expect(outcomeFits('a.sol', ENGINE, [row('.sol', 'r1'), engine('*')])).toBe(false)
    expect(outcomeFits('a.zed', ADDRESS, [row('*', 'r2', { code: 'NAMES_0_3' })])).toBe(true)
    expect(outcomeFits('a.sol', ADDRESS, [row('.sol', 'r1'), row('*', 'r2', { code: 'NAMES_0_3' })])).toBe(false)
  })

  it('admits the engine for a domain no group names when no group of `*` stands, as the router sends every other name, and never an address', () => {
    expect(outcomeFits('a.com', ENGINE, [row('.sol', 'r1')])).toBe(true)
    expect(outcomeFits('a.com', ADDRESS, [row('.sol', 'r1')])).toBe(false)
    expect(outcomeFits('a.com', ENGINE, [row('*', 'r2')])).toBe(false)
  })

  it.each([
    ['a row that is asked over NAMES_0_3', [row('.sol', 'r1', { code: 'NAMES_0_3' })], true],
    ['a row over NAMES_0_3 above the engine', [row('.sol', 'r1', { code: 'NAMES_0_3' }), engine('.sol')], true],
    ['a row over NAMES_0_2', [row('.sol', 'r1', { code: 'NAMES_0_2' })], false],
    ['a row with no names code', [row('.sol', 'r1')], false],
    ['a row over NAMES_0_3 that is off', [row('.sol', 'r1', { code: 'NAMES_0_3', state: 'off' })], false],
    ['a row over NAMES_0_3 below the engine, which is never asked', [engine('.sol'), row('.sol', 'r1', { code: 'NAMES_0_3' })], false],
    ['a row over NAMES_0_3 below a stopped row', [row('.sol', 'r0', { state: 'stopped' }), row('.sol', 'r1', { code: 'NAMES_0_3' })], false],
    ['a row of the host\'s own', [row('.sol', 'r1', { code: 'NAMES_0_3', own: true })], false],
    ['a row that cannot be asked', [row('.sol', 'r1', { code: 'NAMES_0_3', unaskable: true })], false],
    ['a row of another group', [row('.zed', 'r1', { code: 'NAMES_0_3' })], false]
  ] as const)('admits an address for a `.sol` name only for %s: %s', (_what, rows, admitted) => {
    expect(outcomeFits('a.sol', ADDRESS, rows)).toBe(admitted)
  })

  it('admits the engine for a host that is an address or a single label, and an address for none, as no group decides them', () => {
    for (const host of ['localhost', '93.184.216.34', '[::1]:443']) {
      expect(outcomeFits(host, ENGINE, [])).toBe(true)
      expect(outcomeFits(host, ADDRESS, [row('*', 'r2', { code: 'NAMES_0_3' })])).toBe(false)
    }
  })

  it('refuses the engine and an address for a host the protocols serve, and for one that is no name', () => {
    const star = [row('*', 'r2', { code: 'NAMES_0_3' }), engine('*')]
    for (const host of ['bafy.ipfs.orivon', 'ipfs.orivon', 'bad host.sol', 'a..sol']) {
      expect(outcomeFits(host, ENGINE, star)).toBe(false)
      expect(outcomeFits(host, ADDRESS, star)).toBe(false)
    }
  })

  it('reads the host as the verifier host does: case, the other stops and a port', () => {
    expect(outcomeFits('A.Sol:443', ENGINE, [engine('.sol')])).toBe(true)
    expect(outcomeFits('a\u3002sol', ENGINE, [engine('.sol')])).toBe(true)
  })
})

/** `list` with its second place left empty: a hole, which survives a structured clone. */
function withHole (list: string[]): string[] {
  delete list[1]
  return list
}

describe('the reply to a question of what becomes of a host', () => {
  it('is an outcome the chain can end in', () => {
    for (const value of [{ kind: 'content' }, { kind: 'engine' }, { kind: 'address', addresses: ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'] }, { kind: 'address', addresses: ['93.184.216.34'], provedBy: ['n0123456789ab', 'nunnamed'] }, { kind: 'address', addresses: ['93.184.216.34'], provedBy: [] }, { kind: 'stop', reason: 'not-found' }, { kind: 'stop', reason: 'stopped' }, { kind: 'stop', reason: 'revoked' }]) {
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
    ['an address that is undefined', { kind: 'address', addresses: [undefined] }],
    ['addresses that are holes of a list', { kind: 'address', addresses: new Array(3) }],
    ['a list with a hole between two addresses', { kind: 'address', addresses: withHole(['93.184.216.34', '93.184.216.36', '93.184.216.35']) }],
    ['more addresses than a resolver may say', { kind: 'address', addresses: Array.from({ length: MAX_ADDRESS_RECORDS + 1 }, (_, index) => `93.184.216.${String(index + 1)}`) }],
    ['proving providers that are not a list', { kind: 'address', addresses: ['93.184.216.34'], provedBy: 'n0123456789ab' }],
    ['a proving provider that is not in the form main names one', { kind: 'address', addresses: ['93.184.216.34'], provedBy: ['Not A Handle'] }],
    ['a proving provider that is not text', { kind: 'address', addresses: ['93.184.216.34'], provedBy: [7] }],
    ['more proving providers than a list holds', { kind: 'address', addresses: ['93.184.216.34'], provedBy: Array.from({ length: MAX_PROVIDER_HANDLES + 1 }, (_, index) => `n${String(index)}`) }]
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
