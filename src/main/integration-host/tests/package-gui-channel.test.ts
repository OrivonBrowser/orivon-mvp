import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import { connectGuiChannel } from '../package-gui-channel.js'
import type { GuiPort } from '../package-gui-channel.js'
import { ETH, NET, NODE, answersOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** The page's end of a port, as functions the test drives: `page` says something to the browser, `heard` is what the browser said back. */
function portOf (): { readonly port: GuiPort, readonly page: (message: unknown) => void, readonly heard: ToIntegration[], readonly closed: () => boolean } {
  const heard: ToIntegration[] = []
  let listener: (data: unknown) => void = () => {}
  let closed = false
  return { port: { post: (message) => { heard.push(message) }, onMessage: (next) => { listener = next }, close: () => { closed = true } }, page: (message) => { listener(message) }, heard, closed: () => closed }
}

/** A hub that opens the rig's own channel: the doors, the router and the ledger of a declaration that uses NET and holds a grant for it. */
function hubOf (r: Rig): { readonly openGui: () => Rig['channel'] | undefined } {
  return { openGui: () => r.channel }
}

describe('a package page calling the codes of the declaration that draws it', () => {
  it('is answered for a code the declaration holds: its handle, and the answer of a call', async () => {
    const r = rig()
    const gui = portOf()
    const strikes: string[] = []
    connectGuiChannel(hubOf(r), NODE, gui.port, (reason) => { strikes.push(reason) })
    gui.page({ type: 'use', id: 1, codes: [NET] })
    await settle()
    gui.page({ type: 'call-code', id: 2, code: NET, fn: 'getBlockHeight', args: [] })
    await settle()
    expect(strikes).toEqual([])
    const answers = answersOf(r.sent)
    expect(answers.find((answer) => answer.id === 1)).toMatchObject({ ok: true })
    expect(answers.find((answer) => answer.id === 2)).toMatchObject({ ok: true, value: 7 })
  })

  it('is refused for a code the declaration does not hold, as a call of its own page is', async () => {
    const r = rig()
    const gui = portOf()
    connectGuiChannel(hubOf(r), NODE, gui.port, () => {})
    gui.page({ type: 'use', id: 1, codes: [ETH] })
    gui.page({ type: 'call-code', id: 2, code: ETH, fn: 'blockNumber', args: [] })
    await settle()
    const answers = answersOf(r.sent)
    expect(answers.find((answer) => answer.id === 1)).toMatchObject({ ok: false, code: 'denied' })
    expect(answers.find((answer) => answer.id === 2)).toMatchObject({ ok: false, code: 'denied' })
    expect(r.seen).toEqual([])
  })

  it.each(['ready', 'lacks', 'reply', 'condition', 'row-fetch', 'tunnel-opened', 'background-ended', 'progress', 'plan', 'mode', 'forgot', 'step'])('ends the page that says %s, a message of the host document alone, and passes nothing of it on', async (type) => {
    const r = rig()
    const gui = portOf()
    const strikes: string[] = []
    const lacksBefore = [...r.lacks]
    connectGuiChannel(hubOf(r), NODE, gui.port, (reason) => { strikes.push(reason) })
    gui.page({ type, id: 5, provides: [NET], code: NET, missing: [], words: 'x' })
    await settle()
    expect(strikes).toHaveLength(1)
    expect(r.sent).toEqual([])
    expect(r.conditions).toEqual([])
    expect(r.lacks).toEqual(lacksBefore)
  })

  it('ends a message that is no message of the protocol, and one with no type', async () => {
    const r = rig()
    const gui = portOf()
    const strikes: string[] = []
    connectGuiChannel(hubOf(r), NODE, gui.port, (reason) => { strikes.push(reason) })
    gui.page('use')
    gui.page(null)
    gui.page({ id: 1 })
    expect(strikes).toHaveLength(3)
  })

  it('has no connection for a declaration the hub does not open, and ends the channel and the port when it is closed', async () => {
    const r = rig()
    const gui = portOf()
    expect(connectGuiChannel({ openGui: () => undefined }, NODE, gui.port, () => {})).toBeUndefined()
    const connection = connectGuiChannel(hubOf(r), NODE, gui.port, () => {})
    connection?.close()
    connection?.close()
    expect(gui.closed()).toBe(true)
    gui.page({ type: 'use', id: 9, codes: [NET] })
    await settle()
    expect(r.sent).toEqual([])
  })
})
