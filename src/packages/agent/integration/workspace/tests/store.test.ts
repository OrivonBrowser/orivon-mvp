import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { MAX_CHECKPOINTS, MAX_FILE_BYTES, MAX_HISTORY_BYTES, MAX_WORKSPACE_FILES } from '../bounds.js'
import { openWorkspaceStore } from '../store.js'
import type { WorkspaceStore } from '../store.js'

const step = (task: string, number: number) => ({ task, step: number, note: `note of ${task}` })
const put = (text: string) => () => ({ ok: true as const, text })

async function opened (factory = new IDBFactory()): Promise<{ store: WorkspaceStore, factory: IDBFactory, clock: { now: number } }> {
  const clock = { now: 1000 }
  return { store: await openWorkspaceStore(factory, () => { clock.now += 1; return clock.now }), factory, clock }
}

async function versionsHeld (factory: IDBFactory): Promise<number> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open('orivon-agent-workspace')
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error as Error) }
  })
  const count = await new Promise<number>((resolve) => {
    const request = database.transaction('versions').objectStore('versions').count()
    request.onsuccess = () => { resolve(request.result) }
  })
  database.close()
  return count
}

describe('the workspace of the agent, in the IndexedDB of its own session', () => {
  it('writes a file, lists it with its bytes, and reads it back', async () => {
    const { store } = await opened()
    expect(await store.files()).toEqual([])
    const result = await store.change('site/index.html', put('<h1>Hi</h1>'), step('t1', 1))
    expect(result).toMatchObject({ ok: true, changed: true, created: true, bytes: 11 })
    expect(await store.files()).toEqual([{ path: 'site/index.html', bytes: 11 }])
    expect(await store.read('site/index.html')).toBe('<h1>Hi</h1>')
    expect(await store.read('missing.txt')).toBeUndefined()
    expect(await store.readAll()).toEqual([{ path: 'site/index.html', text: '<h1>Hi</h1>' }])
  })

  it('keeps what it kept across a reopen of the same database', async () => {
    const { store, factory } = await opened()
    await store.change('a.txt', put('one'), step('t1', 1))
    const again = await openWorkspaceStore(factory, () => 5)
    expect(await again.read('a.txt')).toBe('one')
    expect((await again.checkpoints()).length).toBe(1)
  })

  it('replaces a file by its path, and changes nothing when the text is the same', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('one'), step('t1', 1))
    expect(await store.change('a.txt', put('one'), step('t1', 2))).toMatchObject({ ok: true, changed: false })
    expect((await store.checkpoints()).length).toBe(1)
    expect(await store.change('a.txt', put('two'), step('t1', 2))).toMatchObject({ ok: true, changed: true, created: false })
    expect(await store.read('a.txt')).toBe('two')
    expect(await store.files()).toEqual([{ path: 'a.txt', bytes: 3 }])
  })

  it('hands the current text to the change, so an edit is made on what is there now', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('hello world'), step('t1', 1))
    const seen: Array<string | undefined> = []
    await store.change('a.txt', (current) => { seen.push(current); return { ok: true, text: `${current ?? ''}!` } }, step('t1', 2))
    expect(seen).toEqual(['hello world'])
    expect(await store.read('a.txt')).toBe('hello world!')
  })

  it('writes nothing, takes no checkpoint and says why when the change is refused', async () => {
    const { store } = await opened()
    const result = await store.change('a.txt', () => ({ ok: false, words: 'No.' }), step('t1', 1))
    expect(result).toEqual({ ok: false, reason: 'refused', words: 'No.' })
    expect(await store.files()).toEqual([])
    expect(await store.checkpoints()).toEqual([])
  })

  it('refuses a write past a bound with words, and writes nothing and takes no checkpoint', async () => {
    const { store } = await opened()
    const big = await store.change('big.txt', put('x'.repeat(MAX_FILE_BYTES + 1)), step('t1', 1))
    expect(big).toMatchObject({ ok: false, reason: 'file-too-big' })
    expect(await store.files()).toEqual([])
    expect(await store.checkpoints()).toEqual([])
    for (let index = 0; index < MAX_WORKSPACE_FILES; index += 1) await store.change(`f${String(index)}.txt`, put('x'), step('t1', 1))
    expect(await store.change('more.txt', put('x'), step('t1', 1))).toMatchObject({ ok: false, reason: 'too-many-files' })
    expect((await store.files()).length).toBe(MAX_WORKSPACE_FILES)
  })

  it('takes one checkpoint before the first change of a step, and none for the rest of that step', async () => {
    const { store } = await opened()
    expect(await store.change('a.txt', put('1'), step('t1', 1))).toMatchObject({ checkpointed: true })
    expect(await store.change('b.txt', put('2'), step('t1', 1))).toMatchObject({ checkpointed: false })
    expect(await store.change('a.txt', put('3'), step('t1', 1))).toMatchObject({ checkpointed: false })
    expect((await store.checkpoints()).length).toBe(1)
    expect(await store.change('a.txt', put('4'), step('t1', 2))).toMatchObject({ checkpointed: true })
    expect(await store.change('c.txt', put('5'), step('t2', 1))).toMatchObject({ checkpointed: true })
    expect((await store.checkpoints()).length).toBe(3)
  })

  it('takes the checkpoint at the first change that really changes something, not at a refused or empty one', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('1'), step('t1', 1))
    await store.change('a.txt', put('1'), step('t1', 2))
    await store.change('a.txt', () => ({ ok: false, words: 'No.' }), step('t1', 2))
    expect((await store.checkpoints()).length).toBe(1)
    expect(await store.change('a.txt', put('2'), step('t1', 2))).toMatchObject({ checkpointed: true })
    expect((await store.checkpoints()).length).toBe(2)
  })

  it('lists checkpoints newest first, by task and step, with what each step changed', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('1'), step('t1', 1))
    await store.change('b.txt', put('2'), step('t1', 1))
    await store.change('a.txt', put('3'), step('t1', 2))
    await store.change('c.txt', put('4'), step('t1', 2))
    const list = await store.checkpoints()
    expect(list.map((each) => [each.kind, each.task, each.step])).toEqual([['step', 't1', 2], ['step', 't1', 1]])
    expect(list[1]).toMatchObject({ added: 2, changed: 0, removed: 0, note: 'note of t1' })
    expect(list[1]?.paths.added).toEqual(['a.txt', 'b.txt'])
    expect(list[0]).toMatchObject({ added: 1, changed: 1, removed: 0 })
  })

  it('puts the files back as they were before a step, removes the ones added since, and keeps what it replaced as a checkpoint', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('one'), step('t1', 1))
    await store.change('a.txt', put('two'), step('t1', 2))
    await store.change('b.txt', put('new'), step('t1', 2))
    const before = (await store.checkpoints()).find((each) => each.step === 2)
    expect(before).toBeDefined()
    const result = await store.restore(before?.seq as number)
    expect(result).toMatchObject({ ok: true, files: 1 })
    expect(await store.read('a.txt')).toBe('one')
    expect(await store.read('b.txt')).toBeUndefined()
    const list = await store.checkpoints()
    expect(list[0]).toMatchObject({ kind: 'restore', added: 0, changed: 1, removed: 1 })
    expect(list.length).toBe(3)
  })

  it('undoes a restore by restoring the checkpoint the restore took', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('one'), step('t1', 1))
    await store.change('a.txt', put('two'), step('t1', 2))
    const first = (await store.checkpoints()).at(-1)
    await store.restore(first?.seq as number)
    expect(await store.files()).toEqual([])
    const taken = (await store.checkpoints()).find((each) => each.kind === 'restore')
    await store.restore(taken?.seq as number)
    expect(await store.read('a.txt')).toBe('two')
  })

  it('takes a new checkpoint for a change after a restore, even in the step the restore came in', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('one'), step('t1', 1))
    await store.change('a.txt', put('two'), step('t1', 2))
    const first = (await store.checkpoints()).at(-1)
    await store.restore(first?.seq as number)
    expect(await store.change('a.txt', put('three'), step('t1', 2))).toMatchObject({ ok: true, checkpointed: true })
  })

  it('says a restore to the state it is in changes nothing, and takes no checkpoint', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('one'), step('t1', 1))
    const before = (await store.checkpoints())[0]
    await store.restore(before?.seq as number)
    const count = (await store.checkpoints()).length
    expect(await store.restore(before?.seq as number)).toEqual({ ok: false, reason: 'same' })
    expect((await store.checkpoints()).length).toBe(count)
    expect((await store.usage()).restores).toBe(1)
  })

  it('refuses a restore to a checkpoint that is gone', async () => {
    const { store } = await opened()
    expect(await store.restore(99)).toEqual({ ok: false, reason: 'gone' })
  })

  it('keeps no more than the most checkpoints, and drops the oldest first', async () => {
    const { store } = await opened()
    for (let index = 1; index <= MAX_CHECKPOINTS + 5; index += 1) await store.change('a.txt', put(String(index)), step('t1', index))
    const list = await store.checkpoints()
    expect(list.length).toBe(MAX_CHECKPOINTS)
    expect(list[0]?.step).toBe(MAX_CHECKPOINTS + 5)
    expect(list.at(-1)?.step).toBe(6)
  })

  it('keeps the bytes only checkpoints hold within their bound, and forgets the versions nothing names', async () => {
    const { store, factory } = await opened()
    const big = (seed: number): string => String.fromCharCode(97 + seed).repeat(MAX_FILE_BYTES)
    for (let index = 0; index < 16; index += 1) {
      for (let file = 0; file < 8; file += 1) await store.change(`f${String(file)}.txt`, put(big(index % 26) + String(index)), step('t1', index + 1))
    }
    const usage = await store.usage()
    expect(usage.checkpoints).toBeLessThan(16)
    expect(await versionsHeld(factory)).toBeLessThanOrEqual(8 + Math.ceil(MAX_HISTORY_BYTES / MAX_FILE_BYTES) + 8)
  })

  it('counts the files and bytes it holds, the checkpoints, the restores and the calls by tool and outcome', async () => {
    const { store } = await opened()
    await store.change('a.txt', put('hello'), step('t1', 1))
    await store.change('b.txt', put('hey'), step('t1', 1))
    await store.restore((await store.checkpoints())[0]?.seq as number)
    await store.count('write_file', 'ok')
    await store.count('write_file', 'ok')
    await store.count('read_file', 'error')
    const usage = await store.usage()
    expect(usage).toMatchObject({ files: 0, bytes: 0, checkpoints: 2, restores: 1 })
    expect(usage.calls.write_file).toEqual({ ok: 2, error: 0 })
    expect(usage.calls.read_file).toEqual({ ok: 0, error: 1 })
    expect(usage.calls.edit_file).toEqual({ ok: 0, error: 0 })
  })

  it('tells its listeners after a change and a restore, and not after a refusal', async () => {
    const { store } = await opened()
    let told = 0
    const stop = store.onChange(() => { told += 1 })
    await store.change('a.txt', put('1'), step('t1', 1))
    await store.change('a.txt', put('1'), step('t1', 1))
    await store.change('a.txt', () => ({ ok: false, words: 'No.' }), step('t1', 1))
    expect(told).toBe(1)
    await store.restore((await store.checkpoints())[0]?.seq as number)
    expect(told).toBe(2)
    stop()
    await store.change('a.txt', put('2'), step('t1', 2))
    expect(told).toBe(2)
  })

  it('stamps a checkpoint with the time it was taken', async () => {
    const { store, clock } = await opened()
    await store.change('a.txt', put('1'), step('t1', 1))
    expect((await store.checkpoints())[0]?.at).toBeGreaterThan(1000)
    expect(clock.now).toBeGreaterThan(1000)
  })
})

describe('what a restore would do, told with each checkpoint', () => {
  it('counts the files a restore removes, brings back and reverts, from the files there are now', async () => {
    const { store } = await opened()
    await store.change('keep.txt', put('1'), step('t1', 1))
    await store.change('change.txt', put('old'), step('t1', 1))
    await store.change('gone.txt', put('x'), step('t1', 1))
    await store.change('change.txt', put('new'), step('t1', 2))
    await store.change('added.txt', put('y'), step('t1', 2))
    const second = (await store.checkpoints()).find((each) => each.step === 2)
    expect(second?.effect).toEqual({ removed: 1, restored: 0, reverted: 1 })
    const first = (await store.checkpoints()).find((each) => each.step === 1)
    expect(first?.effect).toEqual({ removed: 4, restored: 0, reverted: 0 })
    await store.restore(first?.seq as number)
    const undo = (await store.checkpoints()).find((each) => each.kind === 'restore')
    expect(undo?.effect).toEqual({ removed: 0, restored: 4, reverted: 0 })
  })
})
