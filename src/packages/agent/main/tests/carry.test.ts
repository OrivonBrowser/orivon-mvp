import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { idbCountStorage } from '../../integration/codes/counts.js'
import { openConversationStore } from '../../integration/store.js'
import { openWorkspaceStore } from '../../integration/workspace/store.js'
import { AGENT_CARRY_STATE, agentCarry, MERGED_STORES } from '../carry.js'
import type { AgentCarryDeps } from '../carry.js'
import { readDatabases, writeDatabases } from '../carry-pages.js'

vi.mock('electron', () => ({ session: {}, WebContentsView: class {} }))

const SECRET = 'a private sentence nobody else reads'
const conversation = (id: string, text: string = SECRET) => ({ id, title: text, createdAt: 1, updatedAt: 1, messages: [{ role: 'user' as const, text, at: 1 }] })

/** An old profile made with the agent's own stores: two conversations, a file changed twice and counts. */
async function seeded (): Promise<IDBFactory> {
  const factory = new IDBFactory()
  const conversations = await openConversationStore(factory)
  await conversations.save(conversation('a'))
  await conversations.save(conversation('b'))
  const workspace = await openWorkspaceStore(factory, () => 5)
  await workspace.change('site/index.html', () => ({ ok: true, text: 'one' }), { task: 't', step: 1, note: 'first' })
  await workspace.change('site/index.html', () => ({ ok: true, text: SECRET }), { task: 't', step: 2, note: 'second' })
  await workspace.count('write_file', 'ok')
  await workspace.tally('builds', 'built')
  await idbCountStorage(factory).save({ calls: { LLM_0_1: { ok: 2, error: 0 } } } as never)
  return factory
}

/** What the agent's own stores answer from `factory`. */
async function held (factory: IDBFactory): Promise<unknown> {
  const conversations = await openConversationStore(factory)
  const workspace = await openWorkspaceStore(factory, () => 9)
  return {
    list: await conversations.list(),
    first: await conversations.get('a'),
    files: await workspace.readAll(),
    checkpoints: await workspace.checkpoints(),
    tallies: await workspace.tallies(),
    usage: await workspace.usage(),
    codes: await idbCountStorage(factory).load()
  }
}

const read = async (factory: IDBFactory): Promise<string> => {
  const answer = await readDatabases(factory)
  if (!answer.ok) throw new Error('not read')
  return answer.text
}

describe('the pages that read and write the agent\'s databases', () => {
  it('move everything the agent\'s own stores hold, and a second write changes nothing', async () => {
    const old = await seeded()
    const into = new IDBFactory()
    const text = await read(old)
    expect(await writeDatabases(text, MERGED_STORES, into)).toBe('written')
    expect(await held(into)).toEqual(await held(old))
    expect(await writeDatabases(text, MERGED_STORES, into)).toBe('written')
    expect(await read(into)).toBe(text)
  })

  it('keeps a conversation the new address already holds beside the moved ones', async () => {
    const into = new IDBFactory()
    await (await openConversationStore(into)).save(conversation('z', 'made at the new address'))
    expect(await writeDatabases(await read(await seeded()), MERGED_STORES, into)).toBe('written')
    expect((await (await openConversationStore(into)).list()).map((each) => each.id).sort()).toEqual(['a', 'b', 'z'])
  })

  it('writes nothing at all when the new workspace holds other files', async () => {
    const into = new IDBFactory()
    await (await openWorkspaceStore(into)).change('mine.txt', () => ({ ok: true, text: 'kept' }), { task: 'n', step: 1, note: '' })
    expect(await writeDatabases(await read(await seeded()), MERGED_STORES, into)).toBe('conflict')
    expect(await (await openConversationStore(into)).list()).toEqual([])
    expect(await (await openWorkspaceStore(into)).read('mine.txt')).toBe('kept')
  })

  it('writes nothing over a conversation of the same id that differs', async () => {
    const into = new IDBFactory()
    await (await openConversationStore(into)).save(conversation('a', 'another'))
    expect(await writeDatabases(await read(await seeded()), MERGED_STORES, into)).toBe('conflict')
    expect((await (await openConversationStore(into)).get('a'))?.title).toBe('another')
  })

  it('reads nothing when a record holds what JSON cannot carry', async () => {
    const old = await seeded()
    await (await openConversationStore(old)).save({ ...conversation('c'), when: new Date(0) } as never)
    expect(await readDatabases(old)).toEqual({ ok: false })
  })

  it('use nothing outside their own body, since a page is sent their source', async () => {
    const old = await seeded()
    const into = new IDBFactory()
    const reader = new Function(`return (${readDatabases.toString()})`)() as typeof readDatabases
    const writer = new Function(`return (${writeDatabases.toString()})`)() as typeof writeDatabases
    const answer = await reader(old)
    expect(answer.ok && await writer(answer.text, MERGED_STORES, into)).toBe('written')
    expect(await held(into)).toEqual(await held(old))
  })
})

describe('the move of the agent\'s kept data', () => {
  let folder = ''
  beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'agent-carry-')) })
  afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

  async function rig (over: Partial<AgentCarryDeps> = {}) {
    const old = await seeded()
    const into = new IDBFactory()
    const refused: string[] = []
    const said: string[] = []
    const cleared = vi.fn(async () => {})
    const written = vi.fn(async (text: string, merged: readonly string[]) => await writeDatabases(text, merged, into))
    const deps: AgentCarryDeps = {
      folder,
      hasOld: async () => true,
      readOld: async () => await readDatabases(old),
      writeNew: written,
      readNew: async () => await readDatabases(into),
      clearOld: cleared,
      refuse: (why) => { refused.push(why) },
      say: (line) => { said.push(line) },
      ...over
    }
    return { old, into, deps, refused, said, cleared, written }
  }
  const state = (): unknown => JSON.parse(readFileSync(join(folder, AGENT_CARRY_STATE), 'utf8'))

  it('clears the old data once the new address holds it, and a later start changes nothing', async () => {
    const { deps, into, old, cleared, written, refused, said } = await rig()
    const run = agentCarry(deps)
    await Promise.all([run(), run()])
    await run()
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(await held(into)).toEqual(await held(old))
    expect(state()).toEqual({ state: 'done' })
    await agentCarry(deps)()
    expect(written).toHaveBeenCalledTimes(1)
    expect(cleared).toHaveBeenCalledTimes(1)
    expect(refused).toEqual([])
    expect(said.join(' ')).not.toContain(SECRET)
  })

  it.each([
    ['the old data cannot be read', { readOld: async () => ({ ok: false as const }) }, 'old-unreadable'],
    ['the read throws', { readOld: async () => { throw new Error(SECRET) } }, 'old-unreadable'],
    ['the new address holds something else', { writeNew: async () => 'conflict' as const }, 'new-not-empty'],
    ['the write fails', { writeNew: async () => { throw new Error(SECRET) } }, 'new-unwritten'],
    ['the new page does not hold it all', { writeNew: async () => 'written' as const }, 'new-incomplete']
  ])('keeps the old data and says so when %s', async (_name, over, why) => {
    const { deps, refused, said, cleared } = await rig(over)
    await agentCarry(deps)()
    expect(cleared).not.toHaveBeenCalled()
    expect(refused).toEqual([why])
    expect(said).toEqual([])
    expect(() => state()).toThrow()
  })

  it('tries again at the next start after a failure', async () => {
    const { deps, cleared } = await rig()
    await agentCarry({ ...deps, writeNew: async () => 'failed' })()
    await agentCarry(deps)()
    expect(cleared).toHaveBeenCalledTimes(1)
  })

  it('only clears, without writing again, when the new address was already seen to hold it', async () => {
    const { deps, written, refused } = await rig()
    await agentCarry({ ...deps, clearOld: async () => { throw new Error('busy') } })()
    expect(refused).toEqual(['old-not-cleared'])
    expect(state()).toEqual({ state: 'held' })
    await agentCarry(deps)()
    expect(written).toHaveBeenCalledTimes(1)
    expect(state()).toEqual({ state: 'done' })
  })

  it('does nothing in a profile that never ran the agent', async () => {
    const { deps, written, cleared } = await rig({ hasOld: async () => false })
    await agentCarry(deps)()
    expect(written).not.toHaveBeenCalled()
    expect(cleared).not.toHaveBeenCalled()
  })

  it('leaves everything when its state file is not one it wrote', async () => {
    writeFileSync(join(folder, AGENT_CARRY_STATE), 'nonsense')
    const { deps, refused, cleared } = await rig()
    await agentCarry(deps)()
    expect(refused).toEqual(['state-unreadable'])
    expect(cleared).not.toHaveBeenCalled()
  })

  it('is not made at all in a private session', async () => {
    const { agentCarryFor } = await import('../carry-lend.js')
    const to = { origin: 'https://agent.orivon.eth', declarationId: 'agent' }
    expect(agentCarryFor({ folder, isPrivate: true, to })).toBeUndefined()
    expect(agentCarryFor({ folder: undefined, isPrivate: false, to })).toBeUndefined()
    expect(agentCarryFor({ folder, isPrivate: false, to })).toBeDefined()
  })
})
