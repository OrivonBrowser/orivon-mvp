import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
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

/** A provider's stream that yields `items` and returns `final`, noting what was done to it in `log`. */
function generator (items: readonly unknown[], final: unknown, log: string[]): AsyncGenerator<unknown, unknown, undefined> {
  return (async function * () {
    try {
      for (const item of items) {
        log.push(`yield ${String(item)}`)
        yield item
      }
      return final
    } finally {
      log.push('finished')
    }
  })()
}

const stepsOf = (heard: readonly ToIntegration[]): Array<Extract<ToIntegration, { type: 'step' }>> => heard.filter((message): message is Extract<ToIntegration, { type: 'step' }> => message.type === 'step')

/** A hub that opens the rig's own channel: the doors, the router and the ledger of a declaration that uses NET and holds a grant for it. What the channel says to the page is what the rig keeps in `sent`. */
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

  it('forwards the pulls of a stream the page opens, one item for each, and the channel answers the page with the items in order and then the final value', async () => {
    const r = rig({ module: streamModuleJson() })
    const gui = portOf()
    const log: string[] = []
    r.answerWith(() => generator([6, 7], { sent: 2 }, log))
    connectGuiChannel(hubOf(r), NODE, gui.port, () => {})
    gui.page({ type: 'call-code', id: 3, code: NET, fn: 'watchBlocks', args: [1], stream: true })
    await settle()
    expect(stepsOf(r.sent)).toEqual([])
    expect(log).toEqual(['yield 6'])
    for (let pulls = 0; pulls < 3; pulls += 1) {
      gui.page({ type: 'pull', id: 3 })
      await settle()
    }
    expect(stepsOf(r.sent).map((step) => step.ok && [step.done, step.value])).toEqual([[false, 6], [false, 7], [true, { sent: 2 }]])
    expect(log).toEqual(['yield 6', 'yield 7', 'finished'])
  })

  it('forwards the cancel of a stream the page opens: the provider\'s signal fires, its stream is given back, and a pull after it is told the stream is closed', async () => {
    const r = rig({ module: streamModuleJson() })
    const gui = portOf()
    const log: string[] = []
    r.answerWith(() => generator([6, 7], { sent: 2 }, log))
    connectGuiChannel(hubOf(r), NODE, gui.port, () => {})
    gui.page({ type: 'call-code', id: 3, code: NET, fn: 'watchBlocks', args: [1], stream: true })
    gui.page({ type: 'pull', id: 3 })
    await settle()
    gui.page({ type: 'cancel', id: 3 })
    await settle()
    expect(r.seen[0]?.context.signal.aborted).toBe(true)
    expect(log.at(-1)).toBe('finished')
    gui.page({ type: 'pull', id: 3 })
    await settle()
    expect(stepsOf(r.sent).at(-1)).toEqual({ type: 'step', id: 3, ok: false, code: 'closed' })
  })

  it('refuses a stream of a code the declaration does not hold on the first pull, and opens nothing at the provider', async () => {
    const r = rig({ module: streamModuleJson() })
    const gui = portOf()
    connectGuiChannel(hubOf(r), NODE, gui.port, () => {})
    gui.page({ type: 'call-code', id: 3, code: ETH, fn: 'watchBlocks', args: [1], stream: true })
    gui.page({ type: 'pull', id: 3 })
    await settle()
    expect(stepsOf(r.sent)).toEqual([{ type: 'step', id: 3, ok: false, code: 'denied' }])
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
