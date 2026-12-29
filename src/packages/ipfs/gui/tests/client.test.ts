import { describe, expect, it } from 'vitest'
import { SETTINGS_CHANGED } from '../../node-settings-channel.js'
import type { SettingsAnswer, SettingsAsk } from '../../node-settings-channel.js'
import type { NodeValues } from '../../node-values.js'
import { createSettingsClient } from '../client.js'
import type { AskChannel } from '../client.js'

const VIEW: NodeValues = { lookupService: true, publishRelay: '', keepAnnounced: true }

/** A channel that keeps what was asked and lets a test say what came back, and a clock a test runs by hand. */
function harness (): { client: ReturnType<typeof createSettingsClient>, asked: SettingsAsk[], answer: (message: unknown) => void, tick: () => void } {
  const asked: SettingsAsk[] = []
  const listeners: Array<(event: { data: unknown }) => void> = []
  const timers: Array<() => void> = []
  let n = 0
  const channel: AskChannel = { postMessage: (message) => { asked.push(message) }, addEventListener: (_type, listener) => { listeners.push(listener) } }
  const client = createSettingsClient({ channel, waitMs: 1000, after: (run) => { timers.push(run) }, newId: () => `ask-${String(++n)}` })
  return { client, asked, answer: (data) => { for (const listener of listeners) listener({ data }) }, tick: () => { for (const run of timers.splice(0)) run() } }
}

describe('the package page asking the node\'s page about the node\'s settings', () => {
  it('asks for the view and gives what the answer with its id holds', async () => {
    const h = harness()
    const view = h.client.view()
    expect(h.asked).toEqual([{ id: 'ask-1', type: 'view' }])
    h.answer({ id: 'ask-1', ok: true, view: VIEW })
    expect(await view).toEqual(VIEW)
  })

  it('takes an answer only for the ask it matches: another page\'s answer, and one that is not an answer, are not the node speaking to this ask', async () => {
    const h = harness()
    const view = h.client.view()
    h.answer({ id: 'someone-else', ok: true, view: { ...VIEW, keepAnnounced: false } })
    h.answer({ id: 'ask-1', ok: true, view: { lookupService: 'yes' } })
    h.answer('nonsense')
    h.tick()
    expect(await view).toBeUndefined()
  })

  it('gives nothing when the node\'s page never answers: the node is not running', async () => {
    const h = harness()
    const view = h.client.view()
    h.tick()
    expect(await view).toBeUndefined()
    const set = h.client.set('announce', false)
    h.tick()
    expect(await set).toEqual({ ok: false, reason: undefined })
  })

  it('sends the setting and the value, and gives the values the node answers with', async () => {
    const h = harness()
    const set = h.client.set('announce', false)
    expect(h.asked).toEqual([{ id: 'ask-1', type: 'set', setting: 'announce', value: false }])
    h.answer({ id: 'ask-1', ok: true, view: { ...VIEW, keepAnnounced: false } })
    expect(await set).toEqual({ ok: true, view: { ...VIEW, keepAnnounced: false } })
  })

  it('gives the reason the node would not keep a value', async () => {
    const h = harness()
    const set = h.client.set('relay', 'nope')
    h.answer({ id: 'ask-1', ok: false, reason: 'not-kept' } satisfies SettingsAnswer)
    expect(await set).toEqual({ ok: false, reason: 'not-kept' })
  })

  it('answers each of two asks made together with its own answer', async () => {
    const h = harness()
    const first = h.client.set('lookupService', false)
    const second = h.client.view()
    h.answer({ id: 'ask-2', ok: true, view: VIEW })
    h.answer({ id: 'ask-1', ok: true, view: { ...VIEW, lookupService: false } })
    expect(await first).toEqual({ ok: true, view: { ...VIEW, lookupService: false } })
    expect(await second).toEqual(VIEW)
  })

  it('tells its listeners the values after a change any page made, and no listener of an answer to an ask', async () => {
    const h = harness()
    const heard: NodeValues[] = []
    h.client.onChanged((view) => heard.push(view))
    const view = h.client.view()
    h.answer({ id: 'ask-1', ok: true, view: VIEW })
    await view
    expect(heard).toEqual([])
    h.answer({ id: SETTINGS_CHANGED, ok: true, view: { ...VIEW, publishRelay: '/dns4/relay.example.org/tcp/443/p2p/12D3KooWabc' } })
    expect(heard).toEqual([{ ...VIEW, publishRelay: '/dns4/relay.example.org/tcp/443/p2p/12D3KooWabc' }])
  })
})
