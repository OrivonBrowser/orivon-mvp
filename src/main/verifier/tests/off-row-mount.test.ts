// A load row the person switched Off is asked for nothing, whatever the verifier host believes: its handle is answered by nobody in main, so a mount for it is denied before the row's provider is called.
import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add, setState } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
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

const sourceOf = (entries: readonly IntegrationEntry[]) => ({ entries: () => entries, revocationOf: () => undefined, onChange: () => () => {} })

const mount = (handle: string): Message => ({
  type: 'protocol-call', id: 1, row: handle, scheme: 'mynet', onBehalfOf: 'load of mynet://hello', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition: 'space-a' }
})

describe('a mount for a row the person switched Off', () => {
  /** The host's view of the rows, taken while the row was On, and the registry the answerer then reads, with the row's state as the person has it now. */
  function rig (state: 'on' | 'ask' | 'off') {
    const entries = entriesOf()
    const row = entries.find((entry) => entry.type === 'data-gathering')
    if (row === undefined) throw new Error('the declaration brought no row')
    const handle = rowSourcesOf(sourceOf(entries)).find((each) => each.row === row.id)?.handle ?? ''
    expect(handle).not.toBe('')
    const now = state === 'on' ? entries : accepted(setState(entries, { id: row.id, key: row.key }, state))
    const sources = [sourceOf(now)]
    const call = vi.fn(async () => ({ mountId: 'm1', identity: 'mynet:hello', problem: null, detail: null }))
    const answerer = createProtocolAnswerer({
      call,
      providerOf: (given, scheme, scope) => protocolProviderOf(sources, given, scheme, scope),
      rowOf: (given, scheme) => protocolRowOf(sources, given, scheme)
    })
    return { handle, answerer, call, sources }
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
})
