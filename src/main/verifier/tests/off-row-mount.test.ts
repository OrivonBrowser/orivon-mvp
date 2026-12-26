// A load row the person switched Off is asked for nothing, whatever the verifier host believes: its handle is answered by nobody in main, so a mount for it is denied before the row's provider is called.
// The one exception is the row the person chose for a site, which main reads from its own store of choices and never from the host's message; the walk and main read the same rule (`modeWithSay`), so what
// the plan tries main answers, and a row that is revoked, or whose protocol is off or idle, is never answered, chosen or not.
import { randomBytes } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { add, setState } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed, seeded } from '../../../integrations/tests/fixtures.js'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { modeWithSay } from '../../../protocols/resolution/load-order.js'
import type { LoadMode, LoadRow } from '../../../protocols/resolution/load-order.js'
import { planWalk } from '../../../protocols/resolution/walk.js'
import type { FetchRoute, FromHost } from '../../../protocols/verifier-host/protocol.js'
import type { CallKey } from '../chosen-for-call.js'
import { chosenForCall } from '../chosen-for-call.js'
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

const mount = (handle: string, partition = 'space-a', route?: Exclude<FetchRoute, 'direct'>): Message => ({
  type: 'protocol-call', id: 1, row: handle, scheme: 'mynet', onBehalfOf: 'load of mynet://hello', partition, deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition }, ...(route === undefined ? {} : { route })
})

const readOf = (handle: string): Message => ({
  type: 'protocol-call', id: 2, row: handle, scheme: 'mynet', onBehalfOf: 'load of mynet://hello', partition: 'space-a', deadlineMs: 1000,
  call: { fn: 'read', name: 'hello', mountId: 'm1', path: '/a', query: '', offset: 0, length: 16 }
})

/** The host's view of the rows, taken while the row was On, and the registry the answerer then reads, with the row's state as the person has it now. */
function rig (state: 'on' | 'ask' | 'off', chosen: (row: string, key: CallKey) => boolean = () => false, revoked = false, protocolState?: 'off' | 'idle') {
  const first = entriesOf()
  const protocol = first.find((entry) => entry.type === 'protocol')
  const entries = protocolState === undefined || protocol === undefined ? first : accepted(setState(first, { id: protocol.id, key: protocol.key }, protocolState))
  const row = entries.find((entry) => entry.type === 'data-gathering')
  if (row === undefined) throw new Error('the declaration brought no row')
  const handle = rowSourcesOf(sourceOf(first)).find((each) => each.row === row.id)?.handle ?? ''
  expect(handle).not.toBe('')
  const now = state === 'on' ? entries : accepted(setState(entries, { id: row.id, key: row.key }, state))
  const sources = [sourceOf(now, revoked ? () => 'revoked' : undefined)]
  let mounts = 0
  const call = vi.fn(async () => ({ mountId: `m${String(++mounts)}`, identity: 'mynet:hello', problem: null, detail: null }))
  const answerer = createProtocolAnswerer({
    call,
    providerOf: (given, scheme, scope, key) => protocolProviderOf(sources, given, scheme, scope, undefined, (row) => chosen(row, key)),
    rowOf: (given, scheme, key) => protocolRowOf(sources, given, scheme, undefined, (row) => chosen(row, key))
  })
  return { handle, answerer, call, sources, rowId: row.id }
}

describe('a mount for a row the person switched Off', () => {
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

describe('the choice that runs an Off row is the site\'s own', () => {
  const SALT = '0123456789abcdef'.repeat(2)
  const SITE_A = 'https://a.example'
  const SITE_B = 'https://b.example'
  const keyOf = (origin: string, route: FetchRoute = 'direct'): string => partitionStoreKey(SALT, partitionOnRoute(route, origin))

  /** An Off row, and the store of choices main reads: only a call whose key is one of the sites that chose the row runs it. */
  function choosing () {
    const store = new LoadChoicesStore(null, () => true)
    const rigged = rig('off', (row, key) => chosenForCall((of) => store.choosingOrigins(of), () => SALT, key)(row))
    return { ...rigged, store }
  }

  it('does not run the row for the load of site B when only site A chose it', async () => {
    const { handle, answerer, call, store, rowId } = choosing()
    expect(store.setFrom(SITE_A, rowId)).toBe(true)
    expect(await answerer.answer(mount(handle, keyOf(SITE_B)), 1)).toEqual({ ok: false, code: 'denied' })
    expect(call).not.toHaveBeenCalled()
  })

  it('runs the row for the load of the site that chose it, and for no one once the choice is taken back', async () => {
    const { handle, answerer, call, store, rowId } = choosing()
    expect(await answerer.answer(mount(handle, keyOf(SITE_A)), 1), 'before the choice').toEqual({ ok: false, code: 'denied' })
    expect(store.setFrom(SITE_A, rowId)).toBe(true)
    expect(await answerer.answer(mount(handle, keyOf(SITE_A)), 1)).toMatchObject({ ok: true })
    expect(store.setFrom(SITE_A, undefined)).toBe(true)
    expect(await answerer.answer(mount(handle, keyOf(SITE_A)), 1), 'after the choice is taken back').toEqual({ ok: false, code: 'denied' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('does not run the row for a key that names no site: a key made at random, as a spelling asked before a mount carries, or one that is not a key', async () => {
    const { handle, answerer, call, store, rowId } = choosing()
    expect(store.setFrom(SITE_A, rowId)).toBe(true)
    for (const partition of [randomBytes(32).toString('base64url'), '', SITE_A, 'space-a']) {
      expect(await answerer.answer(mount(handle, partition), 1), partition).toEqual({ ok: false, code: 'denied' })
    }
    expect(call).not.toHaveBeenCalled()
  })

  it('does not run the row for the same site on another route, unless that route\'s own key is the one the call carries', async () => {
    const { handle, answerer, call, store, rowId } = choosing()
    expect(store.setFrom(SITE_A, rowId)).toBe(true)
    expect(await answerer.answer(mount(handle, keyOf(SITE_A), 'nym'), 1), 'the direct key on a tunnel').toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount(handle, keyOf(SITE_A, 'nym')), 1), 'the tunnel key on the direct route').toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount(handle, keyOf(SITE_A, 'socks5'), 'nym'), 1), 'the key of another tunnel').toEqual({ ok: false, code: 'denied' })
    expect(call).not.toHaveBeenCalled()
    expect(await answerer.answer(mount(handle, keyOf(SITE_A, 'nym'), 'nym'), 1), 'the key of that tunnel').toMatchObject({ ok: true })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('reads the origins from the store at each call, so a second site that chooses the row is answered and the first still is', async () => {
    const { handle, answerer, store, rowId } = choosing()
    expect(store.setFrom(SITE_A, rowId)).toBe(true)
    expect(await answerer.answer(mount(handle, keyOf(SITE_B)), 1)).toEqual({ ok: false, code: 'denied' })
    expect(store.setFrom(SITE_B, rowId)).toBe(true)
    expect(await answerer.answer(mount(handle, keyOf(SITE_B)), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(mount(handle, keyOf(SITE_A)), 1)).toMatchObject({ ok: true })
  })
})
