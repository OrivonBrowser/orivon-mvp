import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { MAX_FILE_BYTES, MAX_WORKSPACE_FILES } from '../bounds.js'
import { openWorkspaceStore } from '../store.js'
import type { WorkspaceStore } from '../store.js'

const step = (task: string, number: number) => ({ task, step: number, note: `note of ${task}` })
const put = (text: string) => () => ({ ok: true as const, text })

async function opened (factory = new IDBFactory()): Promise<{ store: WorkspaceStore, factory: IDBFactory }> {
  let now = 1000
  return { store: await openWorkspaceStore(factory, () => { now += 1; return now }), factory }
}

const pathsOf = async (store: WorkspaceStore): Promise<string[]> => (await store.files()).map((file) => file.path)

describe('replacing a folder of the workspace whole', () => {
  it('writes the files named, removes the ones under the folder that are not, and leaves everything else alone', async () => {
    const { store } = await opened()
    await store.change('site/src/main.js', put('code'), step('t1', 1))
    await store.change('site/dist/old.js', put('old'), step('t1', 1))
    await store.change('site/dist/stale.css', put('stale'), step('t1', 1))
    await store.change('site/dist-notes.txt', put('not under dist'), step('t1', 1))
    await store.change('other/dist/keep.js', put('other site'), step('t1', 1))
    const result = await store.replaceFolder('site/dist', [{ path: 'site/dist/main.js', text: 'bundle' }, { path: 'site/dist/index.html', text: '<p>hi</p>' }], step('t2', 1))
    expect(result).toEqual({ ok: true, changed: true, checkpointed: true, written: 2, removed: 2 })
    expect(await pathsOf(store)).toEqual(['other/dist/keep.js', 'site/dist-notes.txt', 'site/dist/index.html', 'site/dist/main.js', 'site/src/main.js'])
    expect(await store.read('site/dist/main.js')).toBe('bundle')
  })

  it('takes the checkpoint before it writes, holding the folder as it was', async () => {
    const { store } = await opened()
    await store.change('site/dist/old.js', put('old'), step('t1', 1))
    await store.replaceFolder('site/dist', [{ path: 'site/dist/main.js', text: 'bundle' }], step('t2', 1))
    const [newest] = await store.checkpoints()
    expect(newest).toMatchObject({ kind: 'step', task: 't2', step: 1, added: 1, removed: 1 })
    expect(newest?.paths).toEqual({ added: ['site/dist/main.js'], changed: [], removed: ['site/dist/old.js'] })
    const restored = await store.restore(newest?.seq ?? 0)
    expect(restored.ok).toBe(true)
    expect(await pathsOf(store)).toEqual(['site/dist/old.js'])
    expect(await store.read('site/dist/old.js')).toBe('old')
  })

  it('takes one checkpoint for a step however many changes the step makes', async () => {
    const { store } = await opened()
    await store.replaceFolder('site', [{ path: 'site/a.txt', text: 'a' }], step('t1', 1))
    await store.replaceFolder('site/dist', [{ path: 'site/dist/a.js', text: 'a' }], step('t1', 1))
    expect((await store.checkpoints()).length).toBe(1)
  })

  it('changes nothing, and takes no checkpoint, when the folder already holds exactly these files', async () => {
    const { store } = await opened()
    const files = [{ path: 'site/dist/a.js', text: 'a' }, { path: 'site/dist/b.css', text: 'b' }]
    await store.replaceFolder('site/dist', files, step('t1', 1))
    const before = (await store.checkpoints()).length
    expect(await store.replaceFolder('site/dist', files, step('t2', 1))).toEqual({ ok: true, changed: false, checkpointed: false, written: 0, removed: 0 })
    expect((await store.checkpoints()).length).toBe(before)
  })

  it('keeps the version of a file whose text did not change, so the checkpoint names only what changed', async () => {
    const { store } = await opened()
    await store.replaceFolder('site/dist', [{ path: 'site/dist/a.js', text: 'a' }, { path: 'site/dist/b.js', text: 'b' }], step('t1', 1))
    await store.replaceFolder('site/dist', [{ path: 'site/dist/a.js', text: 'a' }, { path: 'site/dist/b.js', text: 'b2' }], step('t2', 1))
    const [newest] = await store.checkpoints()
    expect(newest).toMatchObject({ added: 0, changed: 1, removed: 0 })
    expect(newest?.paths.changed).toEqual(['site/dist/b.js'])
  })

  it('empties a folder when it is given no files', async () => {
    const { store } = await opened()
    await store.replaceFolder('site', [{ path: 'site/a.txt', text: 'a' }], step('t1', 1))
    expect(await store.replaceFolder('site', [], step('t2', 1))).toMatchObject({ ok: true, changed: true, removed: 1 })
    expect(await pathsOf(store)).toEqual([])
  })

  it('writes nothing, takes no checkpoint and says which file does not fit when one is over a bound', async () => {
    const { store } = await opened()
    await store.change('site/dist/old.js', put('old'), step('t1', 1))
    const before = (await store.checkpoints()).length
    const result = await store.replaceFolder('site/dist', [{ path: 'site/dist/ok.js', text: 'fine' }, { path: 'site/dist/big.js', text: 'x'.repeat(MAX_FILE_BYTES + 1) }], step('t2', 1))
    expect(result).toMatchObject({ ok: false, reason: 'file-too-big', path: 'site/dist/big.js' })
    expect(await pathsOf(store)).toEqual(['site/dist/old.js'])
    expect((await store.checkpoints()).length).toBe(before)
  })

  it('counts the files it leaves outside the folder against the bound on the number of files', async () => {
    const { store } = await opened()
    for (let at = 0; at < MAX_WORKSPACE_FILES - 1; at += 1) await store.change(`f/${String(at)}.txt`, put('x'), step('t1', 1))
    const result = await store.replaceFolder('site', [{ path: 'site/a.txt', text: 'a' }, { path: 'site/b.txt', text: 'b' }], step('t2', 1))
    expect(result).toMatchObject({ ok: false, reason: 'too-many-files' })
    expect((await store.files()).length).toBe(MAX_WORKSPACE_FILES - 1)
  })

  it('refuses names that clash with each other or with a file outside the folder', async () => {
    const { store } = await opened()
    await store.change('site', put('a file named like the folder'), step('t1', 1))
    expect(await store.replaceFolder('site', [{ path: 'site/a.txt', text: 'a' }], step('t2', 1))).toMatchObject({ ok: false, reason: 'file-in-the-way' })
    const clash = await store.replaceFolder('other', [{ path: 'other/A.txt', text: 'a' }, { path: 'other/a.txt', text: 'b' }], step('t2', 1))
    expect(clash).toMatchObject({ ok: false, reason: 'case-clash' })
  })

  it('tells its listeners after a change, and not after a refusal or a replace that changed nothing', async () => {
    const { store } = await opened()
    let told = 0
    store.onChange(() => { told += 1 })
    await store.replaceFolder('site', [{ path: 'site/a.txt', text: 'a' }], step('t1', 1))
    await store.replaceFolder('site', [{ path: 'site/a.txt', text: 'a' }], step('t2', 1))
    await store.replaceFolder('site', [{ path: 'site/b.txt', text: 'x'.repeat(MAX_FILE_BYTES + 1) }], step('t3', 1))
    expect(told).toBe(1)
  })
})

describe('replacing a folder only when it is empty', () => {
  it('writes into a folder that holds nothing, and into one that does not exist yet', async () => {
    const { store } = await opened()
    await store.change('other.txt', put('x'), step('t1', 1))
    const result = await store.replaceFolder('site', [{ path: 'site/index.html', text: 'hi' }], step('t2', 1), { emptyOnly: true })
    expect(result).toMatchObject({ ok: true, changed: true, written: 1, removed: 0 })
    expect(await pathsOf(store)).toEqual(['other.txt', 'site/index.html'])
  })

  it('is refused when the folder holds a file anywhere below it, and changes nothing, not even a checkpoint', async () => {
    const { store } = await opened()
    await store.change('site/deep/er/note.txt', put('mine'), step('t1', 1))
    const before = (await store.checkpoints()).length
    const result = await store.replaceFolder('site', [{ path: 'site/index.html', text: 'hi' }], step('t2', 1), { emptyOnly: true })
    expect(result).toMatchObject({ ok: false, reason: 'not-empty', path: 'site' })
    expect(await pathsOf(store)).toEqual(['site/deep/er/note.txt'])
    expect((await store.checkpoints()).length).toBe(before)
  })

  it('is refused, with words, when a file has the folder\'s name', async () => {
    const { store } = await opened()
    await store.change('site', put('a file'), step('t1', 1))
    const result = await store.replaceFolder('site', [{ path: 'site/index.html', text: 'hi' }], step('t2', 1), { emptyOnly: true })
    expect(result.ok).toBe(false)
    expect(await pathsOf(store)).toEqual(['site'])
  })

  it('lets only one of two calls at the same moment write', async () => {
    const { store } = await opened()
    const [one, other] = await Promise.all([
      store.replaceFolder('site', [{ path: 'site/one.html', text: '1' }], step('t1', 1), { emptyOnly: true }),
      store.replaceFolder('site', [{ path: 'site/other.html', text: '2' }], step('t2', 1), { emptyOnly: true })
    ])
    expect([one.ok, other.ok].filter(Boolean)).toHaveLength(1)
    expect(await pathsOf(store)).toHaveLength(1)
  })
})

describe('the tallies the store keeps', () => {
  it('count by group and name, and keep counting after a reopen and after a restore', async () => {
    const { store, factory } = await opened()
    await store.tally('builds', 'ok')
    await store.tally('builds', 'ok')
    await store.tally('builds', 'time')
    await store.tally('templates', 'app')
    await store.change('a.txt', put('a'), step('t1', 1))
    await store.change('a.txt', put('b'), step('t2', 1))
    const [newest] = await store.checkpoints()
    await store.restore(newest?.seq ?? 0)
    const again = await openWorkspaceStore(factory, () => 9)
    expect(await again.tallies()).toEqual({ builds: { ok: 2, time: 1 }, templates: { app: 1 } })
  })

  it('say nothing for a store that has counted nothing', async () => {
    const { store } = await opened()
    expect(await store.tallies()).toEqual({})
  })
})
