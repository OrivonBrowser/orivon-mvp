// What the node's page lets go of for a space the browser retired: a node that cannot be asked leaves the space pending in the page's own storage, and it is let go of when the node is held or
// healthy, or at the page's next start.
import { describe, expect, it } from 'vitest'
import { createForget, forgetHandler, storeEmptiedAfter } from '../forget.js'
import type { ForgetDeps } from '../forget.js'
import { MAX_KEPT_SPACES, createKeptSpaces } from '../kept-spaces.js'
import { memoryList } from './memory-list.test-helpers.js'

const SPACE = 'a'.repeat(43)
const OTHER = 'b'.repeat(43)

/** A node that holds `pins` for each space and answers only while `up`. */
function node (held: Record<string, string[]>) {
  const state = { up: true, forgot: [] as string[], forgotAll: 0, unpinned: [] as string[] }
  const keeps = {
    pins: async (space: string) => state.up ? { ok: true as const, pins: (held[space] ?? []).map((cid) => ({ cid })) } : { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' },
    pin: async (space: string, cid: string) => {
      if (!state.up) return { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' }
      held[space] = (held[space] ?? []).filter((each) => each !== cid)
      state.unpinned.push(cid)
      return { ok: true as const, pin: { cid } }
    }
  }
  const reader = { forget: (space: string) => { state.forgot.push(space) }, forgetAll: () => { state.forgotAll++ } }
  return { state, keeps: keeps as unknown as ForgetDeps['keeps'], reader, held }
}

const storage = (): ReturnType<typeof memoryList> => memoryList()
const noStore = async (): Promise<void> => {}
const spaceNumber = (at: number): string => String(at).padStart(43, '0')

describe('a retirement the node page hears while the node cannot be asked', () => {
  it('lets go of the pins once the node answers: when its health check passes again', async () => {
    const held = node({ [SPACE]: ['cid1', 'cid2'] })
    held.state.up = false
    const pending = storage()
    const forget = createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending })
    await forget.hear([SPACE])
    expect(held.held[SPACE]).toEqual(['cid1', 'cid2'])
    expect(held.state.forgot).toEqual([SPACE])
    expect(pending.stored).toEqual([SPACE])
    held.state.up = true
    await forget.retry()
    expect(held.held[SPACE]).toEqual([])
    expect(held.state.unpinned).toEqual(['cid1', 'cid2'])
    expect(pending.stored).toEqual([])
  })

  it('is let go of at the next start of the page, from what the page wrote down', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    held.state.up = false
    const pending = storage()
    await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending }).hear([SPACE, OTHER])
    expect(pending.stored).toEqual([SPACE, OTHER])
    held.state.up = true
    // A new page over the same storage: nothing was told to it, and it asks again as soon as the node is held.
    await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending }).retry()
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [] })
    expect(pending.stored).toEqual([])
  })

  it('tells how many spaces are still pending as it writes and reads them, and nothing when the list cannot be read', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    held.state.up = false
    const pending = storage()
    const counts: number[] = []
    const forget = createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending, counted: (count) => { counts.push(count) } })
    await forget.hear([SPACE, OTHER])
    expect(counts.at(-1)).toBe(2)
    held.state.up = true
    await forget.retry()
    expect(counts.at(-1)).toBe(0)
    const seen = counts.length
    pending.breakReads = true
    await forget.retry()
    expect(counts).toHaveLength(seen)
  })

  it('keeps a space pending when the node let go of some pins and failed on one, and does not hold up the others', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    const real = held.keeps.pin
    let failing = true
    const keeps = { pins: held.keeps.pins, pin: async (space: string, cid: string, release: boolean) => failing && space === SPACE ? { ok: false as const, failure: 'unavailable' as const, reason: 'x' } : await real(space, cid, release) } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ emptyStore: noStore, keeps, reader: held.reader, pending })
    await forget.hear([SPACE, OTHER])
    expect(held.held[OTHER]).toEqual([])
    expect(pending.stored).toEqual([SPACE])
    failing = false
    await forget.retry()
    expect(held.held[SPACE]).toEqual([])
    expect(pending.stored).toEqual([])
  })

  it('counts a space as let go of only when it left the list: a storage that cannot be written beside a node that cannot be asked for another space ends the sweep, and the space stays pending', async () => {
    const asked: Record<string, number> = {}
    let up = false
    const keeps = {
      pins: async (space: string) => {
        asked[space] = (asked[space] ?? 0) + 1
        if (asked[space] > 30) throw new Error('the sweep never ended')
        return space === SPACE || up ? { ok: true as const, pins: [] } : { ok: false as const, failure: 'unavailable' as const, reason: 'the node is down' }
      },
      pin: async () => ({ ok: false as const, failure: 'unavailable' as const, reason: 'x' })
    } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ emptyStore: noStore, keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending })
    expect(await forget.record([SPACE, OTHER])).toBe(true)
    pending.breakWrites = true
    await forget.retry()
    expect(asked[SPACE]).toBe(1)
    expect(pending.stored).toEqual([SPACE, OTHER])
    pending.breakWrites = false
    up = true
    await forget.retry()
    expect(pending.stored).toEqual([])
  })

  it('lists again until the node lists none, so a list cut short at the most it holds is not the end', async () => {
    const lists = [['a', 'b'], ['c'], []]
    const unpinned: string[] = []
    const keeps = {
      pins: async () => ({ ok: true as const, pins: (lists.shift() ?? []).map((cid) => ({ cid })) }),
      pin: async (_space: string, cid: string) => { unpinned.push(cid); return { ok: true as const, pin: { cid } } }
    } as unknown as ForgetDeps['keeps']
    const pending = storage()
    await createForget({ emptyStore: noStore, keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending }).hear([SPACE])
    expect(unpinned).toEqual(['a', 'b', 'c'])
    expect(lists).toEqual([])
    expect(pending.stored).toEqual([])
  })

  it('stops when a round lets go of nothing, and takes the space as let go of: a list that names pins the node says it does not hold cannot be emptied by asking again', async () => {
    let lists = 0
    const keeps = {
      pins: async () => { lists++; return { ok: true as const, pins: [{ cid: 'ghost' }] } },
      pin: async () => ({ ok: false as const, failure: 'not-found' as const, reason: 'no such pin' })
    } as unknown as ForgetDeps['keeps']
    const pending = storage()
    await createForget({ emptyStore: noStore, keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending }).hear([SPACE])
    expect(lists).toBe(1)
    expect(pending.stored).toEqual([])
  })

  it('lets go of each of the spaces it is told of, the shared one and a profile\'s, and of no other space\'s pins', async () => {
    const held = node({ [SPACE]: ['shared'], [OTHER]: ['in-nym'], [spaceNumber(7)]: ['theirs'] })
    const pending = storage()
    await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending }).hear([SPACE, OTHER])
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [], [spaceNumber(7)]: ['theirs'] })
    expect(held.state.unpinned.sort()).toEqual(['in-nym', 'shared'])
    expect(pending.stored).toEqual([])
  })

  it('lets go of a space it is told of while it is still letting go of another, which a sweep that had read its list already would leave', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => { open = resolve })
    let asking: () => void = () => {}
    const sweeping = new Promise<void>((resolve) => { asking = resolve })
    let first = true
    const keeps = {
      pins: async (space: string) => { if (first) { first = false; asking(); await gate }; return await held.keeps.pins(space) },
      pin: held.keeps.pin
    } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ emptyStore: noStore, keeps, reader: held.reader, pending })
    const firstHeard = forget.hear([SPACE])
    // The sweep for the first space is waiting for the node when the browser tells the second space: the browser tells the spaces of one Delete one partition at a time.
    await sweeping
    const secondHeard = forget.hear([OTHER])
    open()
    await Promise.all([firstHeard, secondHeard])
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [] })
    expect(pending.stored).toEqual([])
  })

  it('treats a space the node refuses to keep in as let go of, and runs on when its storage cannot be written', async () => {
    const keeps = { pins: async () => ({ ok: false as const, failure: 'refused' as const, reason: 'no such space' }), pin: async () => ({ ok: false as const, failure: 'refused' as const, reason: 'x' }) } as unknown as ForgetDeps['keeps']
    const pending = storage()
    await createForget({ emptyStore: noStore, keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending }).hear([SPACE])
    expect(pending.stored).toEqual([])
    const broken = memoryList()
    broken.breakReads = true
    broken.breakWrites = true
    await expect(createForget({ emptyStore: noStore, keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending: broken }).hear([SPACE])).resolves.toBeUndefined()
  })
})

describe('a clear of cached data the node page hears', () => {
  const keptIn = (spaces: string[] = []) => { const box = memoryList(spaces); return { box, kept: createKeptSpaces(box) } }
  /** A store the clear empties, and how many times it was asked to. */
  const store = () => { const state = { emptied: 0 }; return { state, emptyStore: async () => { state.emptied++ } } }

  it('empties the node\'s store whatever the page listed, drops the blocks its reader kept for any space, and writes both lists empty', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid2', 'cid3'] })
    const { box, kept } = keptIn()
    await kept.note(SPACE)
    const pending = storage()
    const { state, emptyStore } = store()
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept, emptyStore }).hear([], true)
    expect(state.emptied).toBe(1)
    expect(held.state.forgotAll).toBe(1)
    // The pins go with the store: none is asked for one by one.
    expect(held.state.unpinned).toEqual([])
    expect(pending.stored).toEqual([])
    expect(box.stored).toEqual([])
  })

  it('drops the names sites read, and keeps the clear owed when their storage refuses', async () => {
    const held = node({})
    const { kept } = keptIn()
    const { emptyStore } = store()
    let cleared = 0
    const clearWith = async (clear: () => void): Promise<boolean> => await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), kept, emptyStore, sequences: { clear } }).record([], true)
    expect(await clearWith(() => { cleared++ })).toBe(true)
    expect(cleared).toBe(1)
    expect(await clearWith(() => { throw new Error('refused') })).toBe(false)
  })

  it('does not need the node to answer: the store is emptied while the node is down, and nothing is left pending for it', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    held.state.up = false
    const { box, kept } = keptIn([SPACE])
    const pending = memoryList([OTHER])
    const { state, emptyStore } = store()
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending, kept, emptyStore }).record([], true)).toBe(true)
    expect(state.emptied).toBe(1)
    expect(pending.stored).toEqual([])
    expect(box.stored).toEqual([])
  })

  it('is never refused for the size of the lists: with the node held off, 3,000 spaces kept and 1,200 pending, the store is emptied and both lists are written empty', async () => {
    const held = node({})
    held.state.up = false
    const { box, kept } = keptIn(Array.from({ length: 3000 }, (_, at) => spaceNumber(at)))
    const pending = memoryList(Array.from({ length: 1200 }, (_, at) => spaceNumber(10_000 + at)))
    const { state, emptyStore } = store()
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending, kept, emptyStore }).record([], true)).toBe(true)
    expect(state.emptied).toBe(1)
    expect(pending.stored).toEqual([])
    expect(box.stored).toEqual([])
  })

  it('does it in order: the reader\'s blocks, then the store, then the two lists, and nothing before the store can throw', async () => {
    const held = node({})
    const order: string[] = []
    const listed = (name: string, list: ReturnType<typeof memoryList>) => ({ read: list.read, write: async (spaces: readonly string[]) => { order.push(`${name} ${String(spaces.length)}`); await list.write(spaces) } })
    const kept = createKeptSpaces(listed('kept', memoryList([SPACE])))
    const reader = { forget: () => {}, forgetAll: () => { order.push('reader'); throw new Error('gone') } }
    const emptyStore = async (): Promise<void> => { order.push('store') }
    expect(await createForget({ keeps: held.keeps, reader, pending: listed('pending', storage()), kept, emptyStore }).record([], true)).toBe(true)
    expect(order).toEqual(['reader', 'store', 'pending 0', 'kept 0'])
  })

  it('says false and leaves both lists as they were when the store could not be emptied, so the browser keeps owing the clear', async () => {
    const held = node({})
    const { box, kept } = keptIn([SPACE])
    const pending = memoryList([OTHER])
    const emptyStore = async (): Promise<void> => { throw new Error('a file of the store is locked') }
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending, kept, emptyStore }).record([], true)).toBe(false)
    expect(pending.stored).toEqual([OTHER])
    expect(box.stored).toEqual([SPACE])
  })

  it('writes the list of kept spaces empty though it could not be read, since what it named went with the store, and keeps in a space again afterwards', async () => {
    const held = node({})
    const box = memoryList([SPACE])
    box.breakReads = true
    const kept = createKeptSpaces(box)
    expect(await kept.note(OTHER)).toBe(false)
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), kept, emptyStore: noStore }).record([], true)).toBe(true)
    expect(box.stored).toEqual([])
    box.breakReads = false
    expect(await kept.note(OTHER)).toBe(true)
  })

  it('drops a space the browser retired from the list, so the list holds only spaces still to be told', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid2'] })
    const { box, kept } = keptIn([SPACE, OTHER])
    await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), kept, emptyStore: noStore }).hear([SPACE])
    expect(box.stored).toEqual([OTHER])
    expect(held.state.forgotAll).toBe(0)
  })
})

describe('the spaces the page asked the node to keep something in', () => {

  it('writes a space down once, however often it is asked for', async () => {
    const list = memoryList()
    const kept = createKeptSpaces(list)
    for (let at = 0; at < 100; at++) expect(await kept.note(SPACE)).toBe(true)
    expect(list.writes).toBe(1)
    expect(await kept.all()).toEqual([SPACE])
  })

  it('holds at most the bound, refuses the space past it, and lets go of none to make room', async () => {
    const list = memoryList()
    const kept = createKeptSpaces(list)
    expect(await kept.note(SPACE)).toBe(true)
    for (let at = 1; at < MAX_KEPT_SPACES; at++) expect(await kept.note(spaceNumber(at))).toBe(true)
    expect(await kept.all()).toHaveLength(MAX_KEPT_SPACES)
    expect(await kept.note(OTHER)).toBe(false)
    expect(await kept.all()).toHaveLength(MAX_KEPT_SPACES)
    expect((await kept.all())[0]).toBe(SPACE)
    expect(await kept.all()).not.toContain(OTHER)
    // A space already listed is still one the page may keep in, and a retired one makes room.
    expect(await kept.note(SPACE)).toBe(true)
    await kept.release([spaceNumber(1)])
    expect(await kept.note(OTHER)).toBe(true)
  })

  it('empties the store of the first space at a clear when a 4,097th was refused, and the list is empty after it', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    const box = memoryList()
    const kept = createKeptSpaces(box)
    await kept.note(SPACE)
    for (let at = 1; at < MAX_KEPT_SPACES; at++) await kept.note(spaceNumber(at))
    expect(await kept.note(OTHER)).toBe(false)
    const pending = storage()
    let emptied = 0
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending, kept, emptyStore: async () => { emptied++ } }).record([], true)).toBe(true)
    expect(emptied).toBe(1)
    expect(pending.stored).toEqual([])
    expect(box.stored).toEqual([])
    expect(await kept.note(OTHER)).toBe(true)
  })

  it('refuses a space the storage could not write down, and lists it once the storage takes it', async () => {
    const list = memoryList()
    list.breakWrites = true
    const kept = createKeptSpaces(list)
    expect(await kept.note(SPACE)).toBe(false)
    expect(await kept.all()).toEqual([])
    list.breakWrites = false
    expect(await kept.note(SPACE)).toBe(true)
    expect(list.stored).toEqual([SPACE])
  })

  it('says a space is listed only once it is committed, and lists none a failed commit left out', async () => {
    const list = memoryList()
    list.hold = true
    const kept = createKeptSpaces(list)
    let said: boolean | undefined
    const noting = kept.note(SPACE).then((answer) => { said = answer })
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    expect(list.held).toHaveLength(1)
    expect(said).toBeUndefined()
    expect(list.stored).toEqual([])
    list.held[0]?.(true)
    await noting
    expect(said).toBe(true)
    expect(list.stored).toEqual([SPACE])
    const failing = kept.note(OTHER)
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    list.held[1]?.(false)
    expect(await failing).toBe(false)
    expect(await kept.all()).toEqual([SPACE])
  })

  it('writes the spaces of calls made together one after another, none over another', async () => {
    const list = memoryList()
    const kept = createKeptSpaces(list)
    const answers = await Promise.all([SPACE, OTHER, spaceNumber(3)].map(async (space) => await kept.note(space)))
    expect(answers).toEqual([true, true, true])
    expect(list.stored).toEqual([SPACE, OTHER, spaceNumber(3)])
  })

  it('refuses every space while the list cannot be read, writes nothing over it, and lists again once it can be read', async () => {
    const list = memoryList([OTHER])
    list.breakReads = true
    const kept = createKeptSpaces(list)
    expect(await kept.note(SPACE)).toBe(false)
    await kept.release([OTHER])
    expect(list.writes).toBe(0)
    expect(list.stored).toEqual([OTHER])
    list.breakReads = false
    expect(await kept.note(SPACE)).toBe(true)
    expect(list.stored).toEqual([OTHER, SPACE])
  })

  it('runs on with a storage that can neither be read nor written, and never throws', async () => {
    const list = memoryList()
    list.breakReads = true
    list.breakWrites = true
    const kept = createKeptSpaces(list)
    await expect(Promise.all([kept.note(SPACE), kept.release([SPACE]), kept.empty(), kept.all()])).resolves.toBeDefined()
    expect(await kept.note(SPACE)).toBe(false)
  })
})

describe('the spaces the node page writes down before the browser stops owing them', () => {
  it('records them and says so, listing nothing it did not write', async () => {
    const held = node({})
    const pending = storage()
    expect(await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending }).record([SPACE, OTHER])).toBe(true)
    expect(pending.stored).toEqual([SPACE, OTHER])
  })

  it('says false, and forgets nothing it listed, when the storage cannot take them', async () => {
    const held = node({})
    const kept = createKeptSpaces(memoryList([SPACE]))
    const broken = memoryList()
    broken.breakWrites = true
    expect(await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending: broken, kept }).record([], true)).toBe(false)
    expect(await kept.all()).toEqual([SPACE])
  })

  it('says false when the list would pass its bound, rather than dropping the oldest unsaid', async () => {
    const held = node({})
    const full = Array.from({ length: 4096 }, (_, at) => `s${String(at)}`)
    const pending = memoryList(full)
    expect(await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending }).record([SPACE])).toBe(false)
    expect(pending.stored).toEqual(full)
  })

  it('says false, and writes nothing over the list, when the list cannot be read', async () => {
    const held = node({})
    const pending = memoryList([OTHER])
    pending.breakReads = true
    const forget = createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending })
    expect(await forget.record([SPACE])).toBe(false)
    expect(pending.writes).toBe(0)
    pending.breakReads = false
    expect(await forget.record([SPACE])).toBe(true)
    expect(pending.stored).toEqual([OTHER, SPACE])
  })

  it('says so only once they are committed: a write that has not committed leaves the browser owing them, and one that failed says false', async () => {
    const held = node({})
    const pending = memoryList()
    pending.hold = true
    const forget = createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending })
    let said: boolean | undefined
    const recording = forget.record([SPACE]).then((answer) => { said = answer })
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    expect(pending.held).toHaveLength(1)
    expect(said).toBeUndefined()
    expect(pending.stored).toEqual([])
    pending.held[0]?.(true)
    await recording
    expect(said).toBe(true)
    expect(pending.stored).toEqual([SPACE])
    const lost = forget.record([OTHER])
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    pending.held[1]?.(false)
    expect(await lost).toBe(false)
    expect(pending.stored).toEqual([SPACE])
  })

  it('keeps a space recorded while another is let go of, which the sweep would otherwise write over', async () => {
    // The node cannot let go of the second space's pin, so it stays pending whatever the sweep that follows the record does: what the first sweep wrote must not have lost it.
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    const real = held.keeps.pin
    let gate: (() => void) | undefined
    const keeps = { pins: held.keeps.pins, pin: async (space: string, cid: string, release: boolean) => { if (space === OTHER) return { ok: false as const, failure: 'unavailable' as const, reason: 'x' }; await new Promise<void>((resolve) => { gate = resolve }); return await real(space, cid, release) } } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ emptyStore: noStore, keeps, reader: held.reader, pending })
    await forget.record([SPACE])
    const sweeping = forget.retry()
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    expect(await forget.record([OTHER])).toBe(true)
    gate?.()
    await sweeping
    expect(pending.stored).toEqual([OTHER])
  })
})

describe('what the node page gives the browser to call at a retirement, and at a clear', () => {
  it('waits for the carry of an earlier node to end before the store is deleted, and deletes it whether the carry succeeded or failed', async () => {
    for (const ending of ['resolves', 'rejects'] as const) {
      const events: string[] = []
      let end: () => void = () => {}
      const carry = new Promise<void>((resolve, reject) => { end = ending === 'resolves' ? resolve : () => { reject(new Error('the carry failed')) } })
      const empty = storeEmptiedAfter(carry, async () => { events.push('deleted') })
      const emptied = empty()
      await Promise.resolve()
      expect(events).toEqual([])
      end()
      await emptied
      expect(events, ending).toEqual(['deleted'])
    }
  })

  it('deletes the store at a clear the browser calls, whatever the lists hold, and answers once the lists are empty', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    held.state.up = false
    const pending = storage()
    const events: string[] = []
    const forget = createForget({ emptyStore: storeEmptiedAfter(Promise.resolve(), async () => { events.push('deleted') }), keeps: held.keeps, reader: held.reader, pending })
    await forget.record([SPACE])
    const handler = forgetHandler(forget)
    await expect(handler([], true)).resolves.toBeUndefined()
    expect(events).toEqual(['deleted'])
    expect(held.state.forgotAll).toBe(1)
    expect(pending.stored).toEqual([])
  })

  it('throws, so the browser keeps owing it, when the store could not be deleted at a clear or the spaces could not be written down', async () => {
    const held = node({})
    const failing = createForget({ emptyStore: storeEmptiedAfter(Promise.resolve(), async () => { throw new Error('the store is locked') }), keeps: held.keeps, reader: held.reader, pending: storage() })
    await expect(forgetHandler(failing)([], true)).rejects.toThrow('the clear could not be finished')
    const unwritable = storage()
    unwritable.breakWrites = true
    const refusing = createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending: unwritable })
    await expect(forgetHandler(refusing)([SPACE])).rejects.toThrow('the retired spaces could not be written down')
  })
})

describe('the copies of kept folders at a retirement and at a clear', () => {
  const copiesOf = (cleared = true) => { const told = { retired: [] as string[][], cleared: 0 }; return { told, copies: { retired: async (spaces: readonly string[]) => { told.retired.push([...spaces]) }, cleared: async () => { told.cleared++; return cleared } } } }

  it('tells the copies which spaces were retired once they are written down, and not when they could not be', async () => {
    const held = node({})
    const { told, copies } = copiesOf()
    const pending = storage()
    expect(await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending, copies }).record([SPACE, OTHER])).toBe(true)
    expect(told.retired).toEqual([[SPACE, OTHER]])
    pending.breakWrites = true
    expect(await createForget({ emptyStore: noStore, keeps: held.keeps, reader: held.reader, pending, copies }).record([SPACE])).toBe(false)
    expect(told.retired).toEqual([[SPACE, OTHER]])
  })

  it('has the copies write their list empty at a clear, after the store was deleted, and reports the clear as unfinished when they could not', async () => {
    const held = node({})
    const events: string[] = []
    const { told, copies } = copiesOf()
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), copies, emptyStore: async () => { events.push('deleted') } }).record([], true)).toBe(true)
    expect(told.cleared).toBe(1)
    expect(events).toEqual(['deleted'])
    const stuck = copiesOf(false)
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), copies: stuck.copies, emptyStore: noStore }).record([], true)).toBe(false)
    expect(stuck.told.cleared).toBe(1)
  })
})
