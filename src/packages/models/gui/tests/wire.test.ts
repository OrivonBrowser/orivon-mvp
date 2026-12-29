// The page's client and the host's end of the channel joined: what the page asks is what the host does, and what the host pushes is what the page is told.
import { describe, expect, it } from 'vitest'
import { answerAsk, serveChannel } from '../../integration/serve.js'
import type { ModelsAsk, ModelsState } from '../../gui-wire.js'
import { rig } from '../../integration/tests/support.js'
import { modelsState } from '../../integration/view.js'
import { createModelsClient } from '../client.js'
import type { AskChannel } from '../client.js'

type Listener = (event: { readonly data: unknown }) => void

/** The host's service over a fake engine, and the state it tells. */
function bench () {
  const r = rig()
  return { service: r.service, state: async () => await modelsState(r.shared, r.service, r.service.signInState()) }
}

/** Two ends of one channel: what one posts the other hears, as a `BroadcastChannel` of the same name does. */
function channels (): { page: AskChannel, host: Parameters<typeof serveChannel>[2] } {
  const toPage: Listener[] = []
  const toHost: Listener[] = []
  const send = (to: Listener[], data: unknown): void => { queueMicrotask(() => { for (const listener of to) listener({ data: structuredClone(data) }) }) }
  return {
    page: { postMessage: (message: ModelsAsk) => { send(toHost, message) }, addEventListener: (_type, listener) => { toPage.push(listener) } },
    host: { postMessage: (message) => { send(toPage, message) }, addEventListener: (_type, listener) => { toHost.push(listener) } }
  }
}

function joined (): { client: ReturnType<typeof createModelsClient>, seen: ModelsState[], push: () => Promise<void> } {
  const { service, state } = bench()
  const { page, host } = channels()
  const push = serveChannel(service, state, host)
  let next = 0
  const client = createModelsClient({ channel: page, waitMs: 10, after: (run, ms) => { setTimeout(run, ms) }, newId: () => `ask-${String(next++)}` })
  const seen: ModelsState[] = []
  client.onState((each) => { seen.push(each) })
  return { client, seen, push }
}

describe('the page and its host over the channel', () => {
  it('gets the state, adds a connection, orders it, turns it off and sets the paid switch, with no key in anything it is told', async () => {
    const { client, seen } = joined()
    expect((await client.state())?.rows).toEqual([])
    expect((await client.send({ type: 'add', kind: 'anthropic', name: 'One', key: 'sk-secret-0123456789' })).ok).toBe(true)
    const second = await client.send({ type: 'add', kind: 'anthropic', name: 'Two', key: 'sk-secret-0123456789' })
    if (!second.ok) throw new Error(second.reason)
    const id = second.state.rows[1]?.id ?? ''
    await client.send({ type: 'order', connection: id, direction: 'up' })
    await client.send({ type: 'change', connection: id, on: false })
    await client.send({ type: 'paid', on: true })
    const last = seen.at(-1)
    expect(last?.rows.map((each) => [each.name, each.on])).toEqual([['Two', false], ['One', true]])
    expect(last?.paid).toBe(true)
    expect(JSON.stringify(seen)).not.toContain('sk-secret')
  })

  it('answers a refusal in words and tells no state for it', async () => {
    const { client, seen } = joined()
    const reply = await client.send({ type: 'remove', connection: 'model-000000000000' })
    expect(reply).toMatchObject({ ok: false, reason: 'unknown-connection', words: 'That connection is no longer here.' })
    expect(seen).toEqual([])
  })

  it('takes what the host pushes by itself', async () => {
    const { seen, push } = joined()
    await push()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(seen).toHaveLength(1)
  })

  it('takes no state from the answer to another page\'s ask', async () => {
    const { service, state } = bench()
    const listeners: Listener[] = []
    const client = createModelsClient({ channel: { postMessage: () => {}, addEventListener: (_type, listener) => { listeners.push(listener) } }, waitMs: 1, after: (run) => { run() }, newId: () => 'mine' })
    const seen: ModelsState[] = []
    client.onState((each) => { seen.push(each) })
    const answer = await answerAsk(service, state, { id: 'theirs', type: 'state' })
    for (const listener of listeners) listener({ data: answer })
    expect(seen).toEqual([])
  })

  it('says nothing answered when no host is there', async () => {
    const client = createModelsClient({ channel: { postMessage: () => {}, addEventListener: () => {} }, waitMs: 1, after: (run) => { run() }, newId: () => 'mine' })
    expect(await client.state()).toBeUndefined()
  })
})
