// What the node's page lets go of for a space the browser retired: a node that cannot be asked leaves the space pending in the page's own storage, and it is let go of when the node is held or
// healthy, or at the page's next start.
import { describe, expect, it } from 'vitest'
import { createForget } from '../forget.js'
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

describe('a retirement the node page hears while the node cannot be asked', () => {
  it('lets go of the pins once the node answers: when its health check passes again', async () => {
    const held = node({ [SPACE]: ['cid1', 'cid2'] })
    held.state.up = false
    const pending = storage()
    const forget = createForget({ keeps: held.keeps, reader: held.reader, pending })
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
    await createForget({ keeps: held.keeps, reader: held.reader, pending }).hear([SPACE, OTHER])
    expect(pending.stored).toEqual([SPACE, OTHER])
    held.state.up = true
    // A new page over the same storage: nothing was told to it, and it asks again as soon as the node is held.
    await createForget({ keeps: held.keeps, reader: held.reader, pending }).retry()
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [] })
    expect(pending.stored).toEqual([])
  })

  it('keeps a space pending when the node let go of some pins and failed on one, and does not hold up the others', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid9'] })
    const real = held.keeps.pin
    let failing = true
    const keeps = { pins: held.keeps.pins, pin: async (space: string, cid: string, release: boolean) => failing && space === SPACE ? { ok: false as const, failure: 'unavailable' as const, reason: 'x' } : await real(space, cid, release) } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ keeps, reader: held.reader, pending })
    await forget.hear([SPACE, OTHER])
    expect(held.held[OTHER]).toEqual([])
    expect(pending.stored).toEqual([SPACE])
    failing = false
    await forget.retry()
    expect(held.held[SPACE]).toEqual([])
    expect(pending.stored).toEqual([])
  })

  it('treats a space the node refuses to keep in as let go of, and runs on when its storage cannot be written', async () => {
    const keeps = { pins: async () => ({ ok: false as const, failure: 'refused' as const, reason: 'no such space' }), pin: async () => ({ ok: false as const, failure: 'refused' as const, reason: 'x' }) } as unknown as ForgetDeps['keeps']
    const pending = storage()
    await createForget({ keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending }).hear([SPACE])
    expect(pending.stored).toEqual([])
    const broken = memoryList()
    broken.breakReads = true
    broken.breakWrites = true
    await expect(createForget({ keeps, reader: { forget: () => {}, forgetAll: () => {} }, pending: broken }).hear([SPACE])).resolves.toBeUndefined()
  })
})

describe('a clear of cached data the node page hears', () => {
  const keptIn = (spaces: string[] = []) => { const box = memoryList(spaces); return { box, kept: createKeptSpaces(box) } }

  it('lets go of the pins of every space the page asked the node to keep something in, one the browser never named, and the blocks its reader kept for any', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid2', 'cid3'] })
    const { box, kept } = keptIn()
    await kept.note(SPACE)
    await kept.note(OTHER)
    const pending = storage()
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).hear([], true)
    expect(held.held).toEqual({ [SPACE]: [], [OTHER]: [] })
    expect(held.state.forgotAll).toBe(1)
    expect(pending.stored).toEqual([])
    expect(box.stored).toEqual([])
  })

  it('leaves the spaces pending when the node cannot be asked, and lets go of them when it can, with the list already emptied', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    held.state.up = false
    const { box, kept } = keptIn([SPACE])
    const pending = storage()
    const forget = createForget({ keeps: held.keeps, reader: held.reader, pending, kept })
    await forget.hear([], true)
    expect(pending.stored).toEqual([SPACE])
    expect(box.stored).toEqual([])
    held.state.up = true
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).retry()
    expect(held.held[SPACE]).toEqual([])
    expect(pending.stored).toEqual([])
  })

  it('drops a space the browser retired from the list, so the list holds only spaces still to be told', async () => {
    const held = node({ [SPACE]: ['cid1'], [OTHER]: ['cid2'] })
    const { box, kept } = keptIn([SPACE, OTHER])
    await createForget({ keeps: held.keeps, reader: held.reader, pending: storage(), kept }).hear([SPACE])
    expect(box.stored).toEqual([OTHER])
    expect(held.state.forgotAll).toBe(0)
  })
})

describe('the spaces the page asked the node to keep something in', () => {
  const spaceNumber = (at: number): string => String(at).padStart(43, '0')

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

  it('lets go of the pins of the first space at a clear when a 4,097th was refused', async () => {
    const held = node({ [SPACE]: ['cid1'] })
    const box = memoryList()
    const kept = createKeptSpaces(box)
    await kept.note(SPACE)
    for (let at = 1; at < MAX_KEPT_SPACES; at++) await kept.note(spaceNumber(at))
    expect(await kept.note(OTHER)).toBe(false)
    const pending = storage()
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).record([], true)).toBe(true)
    expect(pending.stored).toContain(SPACE)
    await createForget({ keeps: held.keeps, reader: held.reader, pending, kept }).retry()
    expect(held.held[SPACE]).toEqual([])
    expect(held.state.unpinned).toEqual(['cid1'])
    expect(box.stored).toEqual([])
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
    await kept.clear()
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
    await expect(Promise.all([kept.note(SPACE), kept.release([SPACE]), kept.clear(), kept.all()])).resolves.toBeDefined()
    expect(await kept.note(SPACE)).toBe(false)
  })
})

describe('the spaces the node page writes down before the browser stops owing them', () => {
  it('records them and says so, listing nothing it did not write', async () => {
    const held = node({})
    const pending = storage()
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending }).record([SPACE, OTHER])).toBe(true)
    expect(pending.stored).toEqual([SPACE, OTHER])
  })

  it('says false, and forgets nothing it listed, when the storage cannot take them', async () => {
    const held = node({})
    const kept = createKeptSpaces(memoryList([SPACE]))
    const broken = memoryList()
    broken.breakWrites = true
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending: broken, kept }).record([], true)).toBe(false)
    expect(await kept.all()).toEqual([SPACE])
  })

  it('says false when the list would pass its bound, rather than dropping the oldest unsaid', async () => {
    const held = node({})
    const full = Array.from({ length: 4096 }, (_, at) => `s${String(at)}`)
    const pending = memoryList(full)
    expect(await createForget({ keeps: held.keeps, reader: held.reader, pending }).record([SPACE])).toBe(false)
    expect(pending.stored).toEqual(full)
  })

  it('says false, and writes nothing over the list, when the list cannot be read', async () => {
    const held = node({})
    const pending = memoryList([OTHER])
    pending.breakReads = true
    const forget = createForget({ keeps: held.keeps, reader: held.reader, pending })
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
    const forget = createForget({ keeps: held.keeps, reader: held.reader, pending })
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
    const held = node({ [SPACE]: ['cid1'] })
    const real = held.keeps.pin
    let gate: (() => void) | undefined
    const keeps = { pins: held.keeps.pins, pin: async (space: string, cid: string, release: boolean) => { await new Promise<void>((resolve) => { gate = resolve }); return await real(space, cid, release) } } as unknown as ForgetDeps['keeps']
    const pending = storage()
    const forget = createForget({ keeps, reader: held.reader, pending })
    await forget.record([SPACE])
    const sweeping = forget.retry()
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    expect(await forget.record([OTHER])).toBe(true)
    gate?.()
    await sweeping
    expect(pending.stored).toEqual([OTHER])
  })
})
