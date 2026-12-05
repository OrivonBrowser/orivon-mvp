// A load row the person switched Off is asked for nothing, whatever the verifier host believes: its handle is answered by nobody in main, so a mount for it is denied before the row's provider is called.
// The one exception is the row the person chose for a site, which main reads from its own store of choices and never from the host's message; the walk and main read the same rule (`modeWithSay`), so what
// the plan tries main answers, and a row that is revoked, or whose protocol is off or idle, is never answered, chosen or not.
import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add, setState } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { modeWithSay } from '../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../../protocols/resolution/load-order.js'
import { planWalk } from '../../../protocols/resolution/walk.js'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import { LoadChoicesStore } from '../load-choices.js'
import { createProtocolAnswerer } from '../protocol-answerer.js'
import { protocolProviderOf, protocolRowOf, rowSourcesOf } from '../scheme-claims.js'

type Message = Extract<FromHost, { type: 'protocol-call' }>

const reader: Integration = {
  type: 'protocol', id: 'reader', name: 'Reader', schemes: ['mynet'], loadRows: [{ record: 'mynet', id: 'main', mode: 'on', source: 'Mynet', note: 'verified' }],
  capabilities: { net: { tcp: { connect: ['localhost:24451'] } } }
} as unknown as Integration

const entriesOf = (): readonly IntegrationEntry[] => [
  installed(reader, 'mynet'),
  ...declaredRowsOf(reader).map((facts) => installed(reader, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
].reduce((all: readonly IntegrationEntry[], input: NewInstalled) => accepted(add(all, input)), seeded())

const sourceOf = (entries: readonly IntegrationEntry[], revocationOf: (entry: IntegrationEntry) => string | undefined = () => undefined) => ({ entries: () => entries, revocationOf, onChange: () => () => {} })

const mount = (handle: string): Message => ({
  type: 'protocol-call', id: 1, row: handle, scheme: 'mynet', onBehalfOf: 'load of mynet://hello', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition: 'space-a' }
})

const readOf = (handle: string): Message => ({
  type: 'protocol-call', id: 2, row: handle, scheme: 'mynet', onBehalfOf: 'load of mynet://hello', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'read', mountId: 'm1', path: '/a', query: '', offset: 0, length: 16 }
})

describe('a mount for a row the person switched Off', () => {
  /** The host's view of the rows, taken while the row was On, and the registry the answerer then reads, with the row's state as the person has it now. */
  function rig (state: 'on' | 'ask' | 'off', chosen: (row: string) => boolean = () => false, revoked = false, protocolState?: 'off' | 'idle') {
    const first = entriesOf()
    const protocol = first.find((entry) => entry.type === 'protocol')
    const entries = protocolState === undefined || protocol === undefined ? first : accepted(setState(first, { id: protocol.id, key: protocol.key }, protocolState))
    const row = entries.find((entry) => entry.type === 'data-gathering')
    if (row === undefined) throw new Error('the declaration brought no row')
    const handle = rowSourcesOf(sourceOf(first)).find((each) => each.row === row.id)?.handle ?? ''
    expect(handle).not.toBe('')
    const now = state === 'on' ? entries : accepted(setState(entries, { id: row.id, key: row.key }, state))
    const sources = [sourceOf(now, revoked ? () => 'revoked' : undefined)]
    const call = vi.fn(async () => ({ mountId: 'm1', identity: 'mynet:hello', problem: null, detail: null }))
    const answerer = createProtocolAnswerer({
      call,
      providerOf: (given, scheme, scope) => protocolProviderOf(sources, given, scheme, scope, undefined, chosen),
      rowOf: (given, scheme) => protocolRowOf(sources, given, scheme, undefined, chosen)
    })
    return { handle, answerer, call, sources, rowId: row.id }
  }

  it('is denied in main before the provider is called, though the host asks with the handle it was told while the row was On', async () => {
    const { handle, answerer, call } = rig('off')
    expect(await answerer.answer(mount(handle), 1)).toEqual({ ok: false, code: 'denied' })
    expect(call).not.toHaveBeenCalled()
  })

  it('is answered while the row is On, and while it is on Ask, which the host walks to when the person is asked', async () => {
    for (const state of ['on', 'ask'] as const) {
      const { handle, answerer, call } = rig(state)
      expect(await answerer.answer(mount(handle), 1), state).toMatchObject({ ok: true })
      expect(call, state).toHaveBeenCalledTimes(1)
    }
  })

  it('names the row of no call and no provider once it is Off: the row the host was told of is gone from main\'s answers', () => {
    const { handle, sources } = rig('off')
    expect(protocolProviderOf(sources, handle, 'mynet')).toBeUndefined()
    expect(protocolRowOf(sources, handle, 'mynet')).toBeUndefined()
  })

  it('is answered when the person chose that row for a site, though the row is Off: the choice is the more specific word', async () => {
    const first = rig('off')
    const { handle, answerer, call } = rig('off', (row) => row === first.rowId)
    expect(await answerer.answer(mount(handle), 1)).toMatchObject({ ok: true })
    expect(call).toHaveBeenCalledTimes(1)
    expect(await answerer.answer(readOf(handle), 1), 'the read of its mount').toMatchObject({ ok: true })
  })

  it('is denied when the person chose another row, and when the choice is not in the store: nothing in the host\'s message makes one', async () => {
    const { handle, answerer, call } = rig('off', (row) => row === 'another-row')
    expect(await answerer.answer(mount(handle), 1)).toEqual({ ok: false, code: 'denied' })
    const claiming = { ...mount(handle), act: 'chosen', chosen: true, loadFrom: 'x' } as unknown as Message
    expect(await answerer.answer(claiming, 1), 'a message that claims a choice').toEqual({ ok: false, code: 'denied' })
    expect(call).not.toHaveBeenCalled()
  })

  it('follows the store of choices: the row is answered while a site is on it and denied once the person takes the choice back', async () => {
    const store = new LoadChoicesStore(null, () => true)
    const { handle, answerer, call, rowId } = rig('off', (row) => store.isChosen(row))
    expect(await answerer.answer(mount(handle), 1)).toEqual({ ok: false, code: 'denied' })
    expect(store.setFrom('https://chosen.example', rowId)).toBe(true)
    expect(await answerer.answer(mount(handle), 1)).toMatchObject({ ok: true })
    expect(store.setFrom('https://chosen.example', undefined)).toBe(true)
    expect(await answerer.answer(mount(handle), 1)).toEqual({ ok: false, code: 'denied' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('never runs a revoked row, or one whose protocol is off or idle, whatever the person chose', async () => {
    for (const [name, rigged] of [['revoked', rig('off', () => true, true)], ['protocol off', rig('off', () => true, false, 'off')], ['protocol idle', rig('off', () => true, false, 'idle')]] as const) {
      const { handle, answerer, call, sources } = rigged
      expect(await answerer.answer(mount(handle), 1), name).toEqual({ ok: false, code: 'denied' })
      expect(protocolProviderOf(sources, handle, 'mynet', undefined, undefined, () => true), name).toBeUndefined()
      expect(call, name).not.toHaveBeenCalled()
    }
  })

  it('answers the same as the host\'s plan for each mode, with the row chosen or not, and for a yes to a row on Ask', async () => {
    const modes: readonly LoadMode[] = ['on', 'ask', 'off']
    for (const mode of modes) {
      for (const chosen of [false, true]) {
        const first = rig(mode)
        const { handle, answerer, call } = rig(mode, (row) => chosen && row === first.rowId)
        const order: readonly LoadRow[] = [{ id: 'owner', mode: 'on' }, { id: first.rowId, mode }]
        const record = { type: 'mynet', key: 'content.mynet', pointer: { kind: 'unsupported', protocol: 'mynet' }, provenance: { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } } as never
        const walk = planWalk([record], order, { gathered: new Set([first.rowId]), installed: { [first.rowId]: { type: 'mynet', name: 'Mynet' } } as never, ...(chosen ? { prefer: first.rowId } : {}) })
        const planned = walk.steps.some((step) => step.kind === 'try')
        const answered = (await answerer.answer(mount(handle), 1)).ok
        // A row on Ask stops the walk without trying it; main answers it, since the person is asked before the walk reaches it.
        expect(answered, `${mode} row, chosen ${String(chosen)}`).toBe(planned || mode === 'ask')
        expect(call).toHaveBeenCalledTimes(answered ? 1 : 0)
      }
    }
    // A yes for this one load names a row on Ask only: the walk tries it as On, and main answers a row on Ask.
    const first = rig('ask')
    const { handle, answerer } = rig('ask')
    const yes = planWalk([{ type: 'mynet', key: 'content.mynet', pointer: { kind: 'unsupported', protocol: 'mynet' }, provenance: { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } } as never], [{ id: 'owner', mode: 'on' }, { id: first.rowId, mode: 'ask' }], { gathered: new Set([first.rowId]), installed: { [first.rowId]: { type: 'mynet', name: 'Mynet' } } as never, consented: new Set([first.rowId]) })
    expect(yes.steps.some((step) => step.kind === 'try')).toBe(true)
    expect((await answerer.answer(mount(handle), 1)).ok).toBe(true)
    expect(modeWithSay('off', true)).toBe('on')
    expect(modeWithSay('off', false)).toBe('off')
  })
})
