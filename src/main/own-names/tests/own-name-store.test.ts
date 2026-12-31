import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_OWN_NAMES, OwnNameStore, ownNameOffers } from '../own-name-store.js'

let dir: string
let file: string
let ids: number
const store = (options: { readOnly?: boolean } = {}): OwnNameStore => new OwnNameStore(file, { ...options, newId: () => `n-${String(++ids)}` })
const git = { name: 'My GitHub', written: '~{name}', opens: 'https://github.com/{name}' }

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orivon-own-names-')); file = join(dir, 'own-names.json'); ids = 0 })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('OwnNameStore', () => {
  it('keeps what is added, edited and removed across a restart, and says when it changed', async () => {
    const first = store()
    await first.load()
    const changed = vi.fn()
    first.onChange(changed)
    expect(first.add(git)).toEqual({ ok: true })
    expect(first.add({ ...git, written: '!{name}' })).toEqual({ ok: true })
    expect(first.update('n-1', { ...git, name: 'Git' })).toEqual({ ok: true })
    expect(first.remove('n-2')).toEqual({ ok: true })
    expect(changed).toHaveBeenCalledTimes(4)
    await first.flush()

    const second = store()
    await second.load()
    expect(second.all()).toEqual([{ id: 'n-1', ...git, name: 'Git' }])
  })

  it('refuses a broken draft, an unknown id and one past the limit', async () => {
    const kept = store()
    await kept.load()
    expect(kept.add({ ...git, written: 'x' })).toMatchObject({ ok: false, field: 'written' })
    expect(kept.update('n-9', git)).toEqual({ ok: false, reason: 'not-found' })
    expect(kept.remove('n-9')).toEqual({ ok: false, reason: 'not-found' })
    for (let at = 0; at < MAX_OWN_NAMES; at++) kept.add(git)
    expect(kept.add(git)).toEqual({ ok: false, reason: 'limit' })
  })

  it('writes nothing in a private session', async () => {
    const kept = store({ readOnly: true })
    await kept.load()
    expect(kept.add(git)).toEqual({ ok: false, reason: 'private' })
    expect(kept.update('n-1', git)).toEqual({ ok: false, reason: 'private' })
    expect(kept.remove('n-1')).toEqual({ ok: false, reason: 'private' })
    await kept.flush()
    await expect(readFile(file)).rejects.toThrow()
  })

  it('drops an entry it would not have written, and starts empty from a corrupt file', async () => {
    await writeFile(file, JSON.stringify({ version: 1, names: [{ id: 'a', ...git }, { id: 'a', ...git }, { id: 'b', ...git, written: 'x' }, null] }))
    const kept = store()
    await kept.load()
    expect(kept.all()).toEqual([{ id: 'a', ...git }])
    await writeFile(file, '{')
    const corrupt = store()
    await corrupt.load()
    expect(corrupt.all()).toEqual([])
  })
})

describe('ownNameOffers', () => {
  it('offers each way of writing the text fits, under the name the person gave', async () => {
    const kept = store()
    await kept.load()
    kept.add(git)
    kept.add({ name: 'Other', written: '~{name}', opens: '{name}.eth' })
    kept.add({ name: 'No', written: '!{name}', opens: '{name}.eth' })
    expect(ownNameOffers(kept)(' \uff5ebob ')).toEqual([
      { title: '~bob', url: 'https://github.com/bob', by: 'My GitHub', icon: null },
      { title: '~bob', url: 'https://bob.eth/', by: 'Other', icon: null }
    ])
    expect(ownNameOffers(kept)('bob')).toEqual([])
  })
})
