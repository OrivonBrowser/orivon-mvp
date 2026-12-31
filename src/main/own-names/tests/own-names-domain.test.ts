import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_FORMS } from '../../../protocols/name-forms.js'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import { OwnNameStore } from '../own-name-store.js'
import { ownNamesDomain } from '../own-names-domain.js'

let dir: string
let store: OwnNameStore
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'orivon-own-names-domain-'))
  store = new OwnNameStore(join(dir, 'own-names.json'), { newId: () => 'n-1' })
  await store.load()
})
afterEach(async () => { NAME_FORMS.set([]); await rm(dir, { recursive: true, force: true }) })

const caller = { page: 'settings' } as InternalCaller
const call = async (command: unknown, isPrivate = false): Promise<any> => await ownNamesDomain(store, { isPrivate }).handle(command, caller)
const git = { name: 'My GitHub', written: '~{name}', opens: 'https://github.com/{name}' }

describe('ownNamesDomain', () => {
  it('is for the Settings page only', () => {
    expect(ownNamesDomain(store, { isPrivate: false }).pages).toEqual(['settings'])
  })

  it('lists the person\'s own and a sample of each kind the integrations bring', async () => {
    NAME_FORMS.set([{ namespace: '.example', sign: '@', places: ['between', 'before'], row: 'pkg:one', by: 'Places' }])
    store.add(git)
    expect(await call({ type: 'list' }, true)).toEqual({
      names: [{ id: 'n-1', ...git }],
      kinds: [{ sample: 'name@place, @place', by: 'Places', row: 'pkg:one' }],
      isPrivate: true
    })
  })

  it('adds, edits and removes, answering why it did not', async () => {
    expect(await call({ type: 'add', ...git })).toEqual({ ok: true })
    expect(await call({ type: 'update', id: 'n-1', ...git, written: '{name}' })).toEqual({ ok: false, field: 'written', reason: 'sign' })
    expect(await call({ type: 'update', id: 'n-1', ...git, name: 'Git' })).toEqual({ ok: true })
    expect(await call({ type: 'remove', id: 'n-1' })).toEqual({ ok: true })
    expect(store.all()).toEqual([])
  })

  it('refuses a field that is no string or far too long, and an unknown command', async () => {
    expect(await call({ type: 'add', ...git, opens: 3 })).toEqual({ ok: false, reason: 'required' })
    expect(await call({ type: 'add', ...git, opens: 'x'.repeat(5000) })).toEqual({ ok: false, reason: 'required' })
    expect(await call({ type: 'update', ...git })).toEqual({ ok: false, reason: 'not-found' })
    expect(await call({ type: 'remove', id: 'x'.repeat(100) })).toEqual({ ok: false, reason: 'not-found' })
    expect(await call({ type: 'nothing' })).toBeUndefined()
    expect(await call(null)).toBeUndefined()
  })

  it('shows what a draft would open, with a value in each placeholder', async () => {
    expect(await call({ type: 'example', ...git, name: '' })).toEqual({ written: '~bob', opens: 'https://github.com/bob' })
    expect(await call({ type: 'example', ...git, written: '{name}@{place}', opens: 'https://{place}.example/{name}' }))
      .toEqual({ written: 'bob@place', opens: 'https://place.example/bob' })
    expect(await call({ type: 'example', ...git, opens: 'javascript:{name}' })).toBeNull()
  })
})
