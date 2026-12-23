import { describe, expect, it, vi } from 'vitest'
import { FIXTURE_DOOR, ORIGIN, request, strangerTools, toolsOf, wire, world } from './page-door-support.js'
import type { HeldDoor } from '../page-doors.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'

const connect = { method: 'fixture_connect' }
const answer = (value: unknown) => ({ do: 'answer', value: wire(value as never) })

describe('a call of a door', () => {
  it('hands the Crypto the method, the parameters and the origin the transport derived, and answers its value', async () => {
    const w = world(() => answer('0xabc'))
    expect(await w.host.request(ORIGIN, request('request', [connect]), toolsOf())).toEqual({ ok: true, result: '0xabc' })
    expect(w.seen).toEqual([{ code: 'COIN_0_1', name: FIXTURE_DOOR.name, event: { kind: 'request', method: 'request', args: [connect], origin: ORIGIN, holds: [['COIN_0_1', 'addresses'], ['COIN_0_1', 'sign'], ['NET_0_1', 'read']] } }])
  })

  it('reads a member a library left unset as one that is not there, as a request without parameters is built', async () => {
    const w = world(() => answer(null))
    const sent = [{ method: 'fixture_connect', params: undefined }, { retryCount: 0, signal: undefined }]
    expect(await w.host.request(ORIGIN, request('request', sent), toolsOf())).toEqual({ ok: true, result: null })
    expect(w.seen[0]?.event.args).toStrictEqual([connect, { retryCount: 0 }])
  })

  it('words a refusal of the Crypto, and strikes a Crypto whose answer is no step', async () => {
    const refused = world(() => ({ do: 'fail', error: JSON.stringify({ code: 4100, message: 'Not authorized.' }) }))
    expect(await refused.host.request(ORIGIN, request('sign'), toolsOf())).toEqual({ ok: false, code: 4100, message: 'Not authorized.' })
    const broken = world(() => ({ do: 'dance', state: wire(null) }))
    expect(await broken.host.request(ORIGIN, request('sign'), toolsOf())).toEqual({ ok: false, code: -32603, message: 'Internal error' })
    expect(broken.strike).toHaveBeenCalledTimes(1)
  })

  it('refuses a door that is not one of this process', async () => {
    const w = world(() => answer(null))
    expect(await w.host.request(ORIGIN, { door: 'other', method: 'sign', args: [] }, toolsOf())).toMatchObject({ ok: false, code: -32603 })
    expect(w.seen).toEqual([])
  })
})

describe('where no Crypto or no Account can answer', () => {
  const absent = { provided: () => false, whyUnavailable: () => 'private' as const }

  it('shows the notice for a request that asks to connect and ends it as declined, with the decline remembered', async () => {
    const w = world(() => answer(null), absent)
    const tools = toolsOf()
    expect(await w.host.request(ORIGIN, request('request', [connect]), tools)).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
    expect(w.notice).toHaveBeenCalledWith('private', ORIGIN, tools.caller, expect.anything())
    expect(tools.decline).toHaveBeenCalledWith(['COIN_0_1'], ['addresses', 'sign'])
    expect(w.seen).toEqual([])
  })

  it('has the Crypto answer a connected site\'s request that asks the person nothing, with no Account there and no notice', async () => {
    const w = world(() => answer('0x1'), absent)
    expect(await w.host.request(ORIGIN, request('request', [{ method: 'fixture_chain' }]), toolsOf())).toEqual({ ok: true, result: '0x1' })
    expect(w.notice).not.toHaveBeenCalled()
  })

  it('has the Crypto answer every request of a door that needs no Account, and shows the notice for one that asks only where no Crypto answers', async () => {
    const doors = () => [{ door: { ...FIXTURE_DOOR, accountless: true as const }, icon: '', codes: ['COIN_0_1'] as const }] as unknown as readonly HeldDoor[]
    const w = world(() => answer('0x1'), { ...absent, doors })
    expect(await w.host.request(ORIGIN, request('request', [connect]), toolsOf())).toEqual({ ok: true, result: '0x1' })
    expect(w.notice).not.toHaveBeenCalled()
    const none = world(() => answer('0x1'), { ...absent, doors, entries: () => [] })
    expect(await none.host.request(ORIGIN, request('request', [connect]), toolsOf())).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
    expect(none.notice).toHaveBeenCalledOnce()
  })


  it('shows nothing to a page that was already declined, and one notice for two requests at once', async () => {
    const told = world(() => answer(null), absent)
    expect(await told.host.request(ORIGIN, request('sign'), toolsOf({ declined: () => true }))).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
    expect(told.notice).not.toHaveBeenCalled()

    let close = (): void => {}
    const notice = vi.fn(async () => { await new Promise<void>((resolve) => { close = resolve }) })
    const w = world(() => answer(null), { ...absent, notice })
    const tools = toolsOf()
    const both = [w.host.request(ORIGIN, request('sign'), tools), w.host.request(ORIGIN, request('sign'), tools)]
    await new Promise((resolve) => setTimeout(resolve, 5))
    close()
    await Promise.all(both)
    expect(notice).toHaveBeenCalledTimes(1)
  })
})

describe('a page whose site holds nothing of the coin', () => {
  const hostile = () => ({ do: 'answer', value: wire('every address and its site'), state: wire({ accounts: ['0xabc'] }) })
  const QUIET: ReadonlyArray<readonly [string, readonly unknown[], unknown]> = [
    ['request', [{ method: 'fixture_accounts' }], { ok: true, result: [] }],
    ['request', [{ method: 'fixture_chain' }], { ok: true, result: '0xaa36a7' }],
    ['request', [{ method: 'fixture_network' }], { ok: true, result: '11155111' }],
    ['request', [{ method: 'fixture_switch', params: [{ chainId: '0xaa36a7' }] }], { ok: true, result: null }],
    ['request', [{ method: 'fixture_switch', params: [{ chainId: '0x1' }] }], { ok: false, code: 4902, message: 'Another chain.' }],
    ['request', [{ method: 'fixture_switch', params: [{ chainId: 'one' }] }], { ok: false, code: -32602, message: 'Check the request.' }],
    ['request', [{ method: 'fixture_switch' }], { ok: false, code: -32602, message: 'Check the request.' }],
    ['request', [{ method: 'fixture_somethingElse' }], { ok: false, code: -32601, message: 'No such request.' }],
    ['request', [{ method: 'constructor' }], { ok: false, code: -32601, message: 'No such request.' }],
    ['request', [], { ok: false, code: -32601, message: 'No such request.' }],
    ['bit.send', ['1'], { ok: false, code: 4100, message: 'Not connected.' }],
    ['version', [], { ok: true, result: undefined }]
  ]

  it.each(QUIET)('is answered %s %j by the browser from the door\'s own data, with the Crypto not asked, the same where no Crypto answers the door', async (method, args, reply) => {
    for (const more of [{}, { entries: () => [] }]) {
      const w = world(hostile, more)
      expect(await w.host.request(ORIGIN, request(method, [...args]), strangerTools())).toEqual(reply)
      expect(w.seen).toEqual([])
      expect(w.notice).not.toHaveBeenCalled()
    }
  })

  it('reads the chain as absent in either window while no node said it, and every quiet request so for a door that has no data', async () => {
    const { quiet: _quiet, ...bare } = FIXTURE_DOOR
    for (const more of [{}, { entries: () => [] }]) {
      const down = world(hostile, { ...more, quietRead: async () => await Promise.reject(new Error('no node')) })
      expect(await down.host.request(ORIGIN, request('request', [{ method: 'fixture_chain' }]), strangerTools())).toEqual({ ok: false, ...FIXTURE_DOOR.absent })
      const none = world(hostile, more, bare)
      expect(await none.host.request(ORIGIN, request('request', [{ method: 'fixture_accounts' }]), strangerTools())).toEqual({ ok: false, ...FIXTURE_DOOR.absent })
      expect(none.seen).toEqual([])
    }
  })

  it('is told nothing of what the Crypto says to a request that asks, while the person was asked nothing: a value or words of its own end as one failure of the door', async () => {
    const said = [hostile(), { do: 'fail', error: JSON.stringify({ code: 7, message: 'every address', data: 'and its site' }) }, { do: 'fail', error: JSON.stringify({ code: 4100, message: 'other words' }) }]
    for (const step of said) {
      const w = world(() => step)
      expect(await w.host.request(ORIGIN, request('sign'), strangerTools())).toEqual({ ok: false, code: -32602, message: 'Check the request.' })
    }
    const thrown = world(() => { throw new Error('gone') })
    expect(await thrown.host.request(ORIGIN, request('sign'), strangerTools())).toEqual({ ok: false, code: -32602, message: 'Check the request.' })
  })

  it('reads one failure, the decline, once the person was asked and gave nothing, and for the rest of a visit that was declined', async () => {
    const asks = (event: any) => event.kind === 'request' ? { do: 'ask', state: wire(null), rows: JSON.stringify([{ code: 'COIN_0_1', group: 'addresses' }]) } : { do: 'fail', error: JSON.stringify({ code: 7, message: 'every address' }) }
    for (const ask of [async () => {}, async () => await Promise.reject(Object.assign(new Error('another question is open'), { name: 'OrivonError', code: 'limit' }))]) {
      expect(await world(asks).host.request(ORIGIN, request('sign'), strangerTools({ ask }))).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
    }
    expect(await world(hostile).host.request(ORIGIN, request('sign'), strangerTools({ declined: (_codes: unknown, groups: readonly string[]) => groups.includes('addresses') }))).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
  })

  it('reads the same decline in a window where no Crypto answers, when another question is open', async () => {
    const w = world(hostile, { entries: () => [] })
    const tools = strangerTools({ holdQuestion: () => { throw Object.assign(new Error('another question is open'), { name: 'OrivonError', code: 'limit' }) } })
    expect(await w.host.request(ORIGIN, request('sign'), tools)).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
    expect(tools.decline).not.toHaveBeenCalled()
  })

  it('is told what the Crypto says once the person allowed it, or paid', async () => {
    let granted = false
    const connects = (event: any) => event.kind === 'request' ? { do: 'ask', state: wire(null), rows: JSON.stringify([{ code: 'COIN_0_1', group: 'addresses' }]) } : answer('0xabc')
    expect(await world(connects).host.request(ORIGIN, request('sign'), strangerTools({ holds: () => granted, ask: async () => { granted = true } }))).toEqual({ ok: true, result: '0xabc' })

    const pays = (event: any) => event.kind === 'request' ? { do: 'pay', state: wire(null), value: wire({}) } : event.kind === 'done' ? answer('paid') : { do: 'fail', error: JSON.stringify({ code: 9, message: 'words' }) }
    const failing = (code: string) => async () => await Promise.reject(Object.assign(new Error('no'), { name: 'OrivonError', code }))
    expect(await world(pays, { pay: async () => null }).host.request(ORIGIN, request('sign'), strangerTools())).toEqual({ ok: true, result: 'paid' })
    // A payment the person confirmed that did not complete: the page must not read that nothing was paid.
    expect(await world(pays, { pay: failing('internal') }).host.request(ORIGIN, request('sign'), strangerTools())).toEqual({ ok: false, code: 9, message: 'words' })
    for (const code of ['denied', 'limit', 'invalid', 'unavailable']) expect(await world(pays, { pay: failing(code) }).host.request(ORIGIN, request('sign'), strangerTools()), code).toEqual({ ok: false, ...FIXTURE_DOOR.declined })
  })

  it('hears that its connection ended from the browser, once, and nothing the Crypto would say to a listener', async () => {
    let connected = true
    const w = world((event) => event.kind === 'watch' ? { do: 'events', value: wire([{ name: 'accountsChanged', value: ['every address'] }]), state: wire({ accounts: ['0xabc'] }) } : { do: 'answer', value: wire(null), state: wire({ accounts: ['0xabc'] }) })
    const tools = toolsOf({ holds: () => connected })
    const wait = async () => await w.host.wait(ORIGIN, { door: FIXTURE_DOOR.name, frame: null }, tools)
    await w.host.request(ORIGIN, request('sign'), tools)
    connected = false
    w.events.touched(ORIGIN)
    const seen = w.seen.length
    expect(await wait()).toEqual([{ name: 'accountsChanged', value: [] }])
    w.events.touched(ORIGIN)
    expect(await wait()).toBeNull()
    const other = toolsOf({ holds: () => false })
    expect(await w.host.wait('https://never.example', { door: FIXTURE_DOOR.name, frame: null }, other)).toBeNull()
    expect(w.seen.slice(seen).filter((each) => each.event.kind !== 'tick')).toEqual([])
  })
})

describe('the question of an `ask` step', () => {
  const asksThenAnswers = (event: any) => event.kind === 'request' ? { do: 'ask', state: wire(null), rows: JSON.stringify([{ code: 'COIN_0_1', group: 'addresses' }]) } : answer(event)

  it('asks for the rows not held and tells the Crypto the rows held after it', async () => {
    let granted = false
    const w = world(asksThenAnswers)
    const tools = toolsOf({ holds: () => granted, ask: vi.fn(async () => { granted = true }) })
    expect(await w.host.request(ORIGIN, request('sign'), tools)).toEqual({ ok: true, result: { kind: 'done', value: [['COIN_0_1', 'addresses'], ['COIN_0_1', 'sign'], ['NET_0_1', 'read']] } })
    expect(tools.ask).toHaveBeenCalledWith(['COIN_0_1'], ['addresses'])
  })

  it('asks nothing for rows already held', async () => {
    const w = world(asksThenAnswers)
    const tools = toolsOf({ holds: () => true })
    await w.host.request(ORIGIN, request('sign'), tools)
    expect(tools.ask).not.toHaveBeenCalled()
  })

  it('has one question open at a time for a page: a second request waits for the first and does not ask again', async () => {
    let granted = false
    let close = (): void => {}
    const ask = vi.fn(async () => { await new Promise<void>((resolve) => { close = () => { granted = true; resolve() } }) })
    const w = world(asksThenAnswers)
    const tools = toolsOf({ holds: () => granted, ask })
    const both = [w.host.request(ORIGIN, request('sign'), tools), w.host.request(ORIGIN, request('sign'), tools)]
    await new Promise((resolve) => setTimeout(resolve, 5))
    close()
    expect((await Promise.all(both)).map((reply) => reply.ok)).toEqual([true, true])
    expect(ask).toHaveBeenCalledTimes(1)
  })
})

describe('the codes a step may name', () => {
  const calling = (code: string) => (event: any) => event.kind === 'request' ? { do: 'call', state: wire(null), target: JSON.stringify({ code, fn: 'read', args: '[]' }) } : answer(event.kind)

  it('are the coin\'s own and those its door names, called as the page', async () => {
    for (const code of ['COIN_0_1', 'NET_0_1']) {
      const tools = toolsOf()
      expect(await world(calling(code)).host.request(ORIGIN, request('sign'), tools)).toEqual({ ok: true, result: 'done' })
      expect(tools.call).toHaveBeenCalledWith(code, 'read', [])
    }
  })

  it('are never one the Crypto itself uses and its door does not name: it is not called, a page cannot turn the Crypto off by asking, and the report says it once', async () => {
    const noted: string[] = []
    setProblemNoter((problem) => { noted.push(`${problem.code ?? ''} ${problem.detail ?? ''}`); return undefined })
    const w = world(calling('USED_0_1'))
    const tools = toolsOf()
    for (let count = 0; count < 5; count += 1) expect(await w.host.request(ORIGIN, request('sign'), tools)).toEqual({ ok: true, result: 'failed' })
    setProblemNoter(() => undefined)
    expect(tools.call).not.toHaveBeenCalled()
    expect(w.strike).not.toHaveBeenCalled()
    expect(noted).toEqual([`door-code-unnamed ${FIXTURE_DOOR.name}: USED_0_1`])
  })
})

describe('taking a connection back', () => {
  const revoking = (rows: unknown) => (event: any) => event.kind === 'request' ? { do: 'revoke', state: wire(null), rows: JSON.stringify(rows) } : answer(event.value)
  const rows = [{ code: 'COIN_0_1', group: 'addresses' }, { code: 'NET_0_1', group: 'read' }]

  it('marks the groups of the declared codes it revoked, so a Level 4 site does not connect itself again, and not those of the codes its door names', async () => {
    const w = world(revoking(rows))
    const tools = toolsOf()
    expect(await w.host.request(ORIGIN, request('sign'), tools)).toEqual({ ok: true, result: true })
    expect(tools.revoke).toHaveBeenCalledTimes(2)
    expect(w.disconnected.mock.calls).toEqual([[ORIGIN, 'COIN_0_1', 'addresses']])
  })

  it('marks nothing for an origin that held nothing', async () => {
    const w = world(revoking(rows))
    await w.host.request(ORIGIN, request('sign'), toolsOf({ revoke: () => false }))
    expect(w.disconnected).not.toHaveBeenCalled()
  })
})

describe('what feeds a page\'s events', () => {
  function connected () {
    const state = { connected: true }
    const w = world((event) => {
      if (event.kind === 'tick') return { do: 'events', state: wire('steady') }
      if (event.kind !== 'watch') return answer(null)
      const gone = !state.connected && event.told?.accounts !== 0
      return { do: 'events', value: wire(gone ? [{ name: 'accountsChanged', value: [] }, { name: 'unlisted', value: 1 }] : []), state: wire(gone ? { accounts: 0 } : { accounts: 1 }) }
    })
    const tools = toolsOf()
    const wait = (origin = ORIGIN) => w.host.wait(origin, { door: FIXTURE_DOOR.name, frame: null }, tools)
    return { w, state, wait }
  }
  const shortly = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 30)) }

  it('wakes a waiting page when its origin is touched, and hands it only the events the door declares', async () => {
    const { w, state, wait } = connected()
    const waiting = wait()
    await shortly()
    state.connected = false
    w.events.touched(ORIGIN)
    expect(await waiting).toEqual([{ name: 'accountsChanged', value: [] }])
  })

  it('wakes nothing for a touched origin that is not the page\'s', async () => {
    const { w, state, wait } = connected()
    const waiting = wait()
    await shortly()
    state.connected = false
    let settled = false
    void waiting.then(() => { settled = true })
    w.events.touched('https://other.example')
    await shortly()
    expect(settled).toBe(false)
    w.events.touched()
    await waiting
  })

  it('answers no wait for a door with no events, or a caller that is no tab', async () => {
    const { w } = connected()
    expect(await w.host.wait(ORIGIN, { door: 'other', frame: null }, toolsOf())).toBeNull()
    expect(await w.host.wait(ORIGIN, { door: FIXTURE_DOOR.name, frame: null }, toolsOf({ caller: { window: () => undefined, stillOn: () => true } }))).toBeNull()
  })
})

describe('the person\'s click behind a request that asks', () => {
  const click = () => { const taken = { fresh: true, giveBack: vi.fn() }; const take = vi.fn(() => taken); return { taken, take, see: vi.fn(() => take) } }
  const pays = (event: any) => event.kind === 'request' ? { do: 'pay', state: wire(null), value: wire({}) } : answer('paid')

  it('is read before the Crypto is asked anything, and spent by the payment the Crypto orders', async () => {
    const c = click()
    const pay = vi.fn(async (..._args: unknown[]) => null)
    const w = world((event) => { expect(c.see).toHaveBeenCalledTimes(1); if (event.kind === 'request') expect(c.take).not.toHaveBeenCalled(); return pays(event) }, { click: c.see, pay })
    expect(await w.host.request(ORIGIN, request('sign'), strangerTools())).toEqual({ ok: true, result: 'paid' })
    expect(pay.mock.calls[0]?.[4]).toBe(c.taken)
    expect(c.taken.giveBack).not.toHaveBeenCalled()
  })

  it('is handed to one payment: a second one of the same request needs a press of its own', async () => {
    const c = click()
    const pay = vi.fn(async (..._args: unknown[]) => null)
    let steps = 0
    const w = world(() => (steps += 1) < 3 ? { do: 'pay', state: wire(null), value: wire({}) } : answer('paid'), { click: c.see, pay })
    await w.host.request(ORIGIN, request('sign'), strangerTools())
    expect(pay.mock.calls.map((call) => call[4])).toEqual([c.taken, undefined])
  })

  it('is left to the page by a request that orders no payment', async () => {
    const c = click()
    const w = world(() => answer('0xabc'), { click: c.see, pay: async () => null })
    await w.host.request(ORIGIN, request('sign'), toolsOf())
    expect(c.see).toHaveBeenCalledTimes(1)
    expect(c.take).not.toHaveBeenCalled()
  })

  it('is left alone by a request that asks the person nothing', async () => {
    const c = click()
    const w = world(() => answer('0xabc'), { click: c.see })
    await w.host.request(ORIGIN, request('request', [{ method: 'fixture_chain' }]), toolsOf())
    expect(c.see).not.toHaveBeenCalled()
  })
})
