import { describe, expect, it } from 'vitest'
import { GUI_CHANGED } from '../../gui-channel.js'
import type { GuiAnswer, GuiAsk, GuiView } from '../../gui-channel.js'
import { createGuiClient } from '../client.js'

const VIEW: GuiView = {
  node: { state: 'ready' }, batches: [], uploads: [],
  own: { chosen: 'builtin', named: false, url: undefined, shown: undefined, road: undefined, tokenKept: false, tokenLasts: false, checking: false, words: 'No node of yours is named.' }
}

/** A channel the test answers by hand, and a clock it runs by hand. */
function rig (): { client: ReturnType<typeof createGuiClient>, sent: GuiAsk[], answer: (answer: GuiAnswer) => void, tick: () => void, timers: Array<{ run: () => void, ms: number }> } {
  const sent: GuiAsk[] = []
  const listeners: Array<(event: { data: unknown }) => void> = []
  const timers: Array<{ run: () => void, ms: number }> = []
  let ids = 0
  const client = createGuiClient({
    channel: { postMessage: (message) => { sent.push(message) }, addEventListener: (_type, listener) => { listeners.push(listener) } },
    waits: { look: 10, read: 20, act: 30 },
    after: (run, ms) => { timers.push({ run, ms }) },
    newId: () => `id-${String(++ids)}`
  })
  return { client, sent, answer: (answer) => { for (const listener of listeners) listener({ data: answer }) }, tick: () => { for (const timer of timers.splice(0)) timer.run() }, timers }
}

describe('the package page\'s asks of the node\'s page', () => {
  it('sends a look, a read, a check, a choice and forgetting, each with an id of its own', async () => {
    const { client, sent, answer } = rig()
    const asks = [client.view(), client.read(), client.check('http://192.168.1.20:1633', 'tok-9f2c7a1e5b3d'), client.choose('own'), client.forget()]
    expect(sent.map((ask) => ask.type)).toEqual(['view', 'read', 'check', 'choose', 'forget'])
    expect(new Set(sent.map((ask) => ask.id)).size).toBe(5)
    for (const ask of sent) answer({ id: ask.id, ok: true, view: VIEW })
    expect((await Promise.all(asks)).every((outcome) => outcome.ok)).toBe(true)
  })

  it('gives the view of the answer with the id of the ask, and what an action said beside it', async () => {
    const { client, sent, answer } = rig()
    const pending = client.check('http://192.168.1.20:1633', '')
    answer({ id: sent[0]?.id ?? '', ok: true, view: VIEW, said: { ok: true, words: 'Your node answered as a Swarm node.' } })
    expect(await pending).toEqual({ ok: true, view: VIEW, said: { ok: true, words: 'Your node answered as a Swarm node.' } })
  })

  it('gives the reason a node\'s page refused with, and none for one that never answered, each ask held to its own wait', async () => {
    const { client, sent, answer, tick, timers } = rig()
    const refused = client.view()
    answer({ id: sent[0]?.id ?? '', ok: false, reason: 'no' })
    expect(await refused).toEqual({ ok: false, reason: 'no' })
    const silent = [client.view(), client.read(), client.forget()]
    expect(timers.slice(-3).map((timer) => timer.ms)).toEqual([10, 20, 30])
    tick()
    expect(await Promise.all(silent)).toEqual([{ ok: false, reason: undefined }, { ok: false, reason: undefined }, { ok: false, reason: undefined }])
  })

  it('ignores an answer of another page\'s ask, and one that arrives after its wait ended', async () => {
    const { client, sent, answer, tick } = rig()
    const pending = client.view()
    answer({ id: 'someone-else', ok: true, view: VIEW })
    tick()
    expect(await pending).toEqual({ ok: false, reason: undefined })
    answer({ id: sent[0]?.id ?? '', ok: true, view: VIEW })
  })

  it('tells its listeners the view after a change any page made, which arrives with no id', () => {
    const { client, answer } = rig()
    const seen: GuiView[] = []
    client.onChanged((view) => seen.push(view))
    answer({ id: GUI_CHANGED, ok: true, view: VIEW })
    answer({ id: GUI_CHANGED, ok: false, reason: 'no' })
    expect(seen).toEqual([VIEW])
  })

  it('keeps nothing of a token: it is in the one check it was handed to, and in no other ask or answer it later sees', async () => {
    const { client, sent, answer } = rig()
    const checking = client.check('http://192.168.1.20:1633', 'tok-9f2c7a1e5b3d')
    answer({ id: sent[0]?.id ?? '', ok: true, view: VIEW })
    await checking
    void client.view()
    void client.read()
    expect(JSON.stringify(sent.slice(1))).not.toContain('tok-9f2c7a1e5b3d')
    expect(JSON.stringify(sent[0])).toContain('tok-9f2c7a1e5b3d')
  })
})
