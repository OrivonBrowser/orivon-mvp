import { describe, expect, it, vi } from 'vitest'
import { FUTURE_TOLERANCE_SECONDS, MAX_CHECKPOINT_AGE_SECONDS, slotTimestamp } from '../checkpoint.js'
import { BACKOFF_STEPS_MS, CheckpointFetcher, FIRST_BACKOFF_MS, HURRY_FLOOR_MS, MAX_BACKOFF_MS, MAX_EPOCHS_BACK, MalformedAnswer, NotFoundAnswer, RateLimited, SLOTS_PER_EPOCH, fetchAgreedCheckpoint } from '../checkpoint-fetch.js'
import { GRACE_MS, readHeader } from '../checkpoint-answers.js'
import type { BeaconGet, FetchOutcome } from '../checkpoint-fetch.js'
import { BEACON_HEDGE_MS } from '../light-client/pace.js'

const A = 'https://a.example'
const B = 'https://b.example'
const ROOT = '0x' + 'a'.repeat(64)
const OTHER = '0x' + 'b'.repeat(64)
const SLOT = 15_400_000
const NOW = slotTimestamp(SLOT) + 3600

function header (root = ROOT, slot: number | string = SLOT, extra: Record<string, unknown> = {}): unknown {
  return { execution_optimistic: false, finalized: true, data: { root, canonical: true, header: { message: { slot: String(slot) } } }, ...extra }
}

/** What a server answers about a slot's block root: a root, `'none'` for a slot with no block (a 404), or an Error to throw. */
type RootAnswers = (server: string, slot: number) => string | 'none' | Error
/** What the consensus server answers to a bootstrap request for a root: the slot of its header, `'missing'` for a 404, or an Error to throw. */
type BootstrapAnswers = (root: string) => number | 'missing' | Error

interface World { readonly roots?: RootAnswers, readonly bootstraps?: BootstrapAnswers, readonly seen?: string[] }

/** The newest epoch's first slot holds ROOT, and the bootstrap of ROOT is served from that slot. */
const SERVED: Required<Pick<World, 'roots' | 'bootstraps'>> = {
  roots: (_server, slot) => slot === SLOT ? ROOT : 'none',
  bootstraps: (root) => root === ROOT ? SLOT : 'missing'
}

/** Each server answers with what the table holds for its finalized header: a body, or an Error to throw. Block roots and bootstraps come from `world`. */
function servers (table: Record<string, unknown>, world: World = SERVED): (url: string) => Promise<unknown> {
  const { roots = SERVED.roots, bootstraps = SERVED.bootstraps } = world
  return async (url) => {
    world.seen?.push(url)
    const server = Object.keys(table).find((s) => url.startsWith(s))
    if (server === undefined) throw new Error(`unexpected ${url}`)
    const path = url.slice(server.length)
    const [, last = ''] = /\/([^/]+)$/.exec(path) ?? []
    const answer = path === '/eth/v1/beacon/headers/finalized'
      ? table[server]
      : path.includes('/headers/')
        ? headerAnswer(roots(server, Number(last)), Number(last))
        : path.endsWith('/root') ? rootAnswer(roots(server, Number(path.split('/')[5]))) : bootstrapAnswer(bootstraps(last))
    if (answer instanceof Error) throw answer
    return answer
  }
}

function headerAnswer (answer: string | Error, slot: number): unknown {
  if (answer === 'none') return new NotFoundAnswer('404')
  return answer instanceof Error ? answer : header(answer, slot)
}

/** As a checkpoint server writes it: no `0x`. */
function rootAnswer (answer: string | Error): unknown {
  if (answer === 'none') return new NotFoundAnswer('404')
  return answer instanceof Error ? answer : { data: { root: answer.replace(/^0x/, '') } }
}

function bootstrapAnswer (answer: number | 'missing' | Error): unknown {
  if (answer === 'missing') return new NotFoundAnswer('404')
  return answer instanceof Error ? answer : { version: 'fulu', data: { header: { beacon: { slot: String(answer) } } } }
}

describe('readHeader', () => {
  it('reads the root and slot of a finalized header', () => {
    expect(readHeader(header())).toEqual({ root: ROOT, slot: SLOT, finalized: true })
  })

  it('accepts a server that leaves out the finalized flag, which the request itself asked for', () => {
    expect(readHeader({ data: { root: ROOT, canonical: true, header: { message: { slot: String(SLOT) } } } })).toEqual({ root: ROOT, slot: SLOT })
  })

  it.each([
    ['null', null],
    ['an array', []],
    ['no data', {}],
    ['a short root', header('0xabc')],
    ['an upper-case root', header('0x' + 'A'.repeat(64))],
    ['a missing slot', { data: { root: ROOT, header: { message: {} } } }],
    ['a non-numeric slot', header(ROOT, 'soon')],
    ['a zero slot', header(ROOT, 0)],
    ['a negative slot', header(ROOT, '-5')],
    ['a fractional slot', header(ROOT, '1.5')]
  ])('calls %s malformed', (_name, body) => {
    expect(readHeader(body)).toBe('malformed')
  })

  it.each([
    ['optimistic', header(ROOT, SLOT, { execution_optimistic: true })],
    ['off the canonical chain', { finalized: true, data: { root: ROOT, canonical: false, header: { message: { slot: String(SLOT) } } } }]
  ])('refuses a header %s', (_name, body) => {
    expect(readHeader(body)).toBe('not-finalized')
  })
})

describe('fetchAgreedCheckpoint', () => {
  it('returns the checkpoint, its slot time and the servers when they agree exactly', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header() }), [A, B], A, NOW)).toEqual({
      ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A, B] }
    })
  })

  it('refuses when the servers name different roots', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(ROOT), [B]: header(OTHER) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'disagree' })
  })

  it('refuses when they name the same root with different slots', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(ROOT, SLOT), [B]: header(ROOT, SLOT + 1) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'disagree' })
  })

  it('refuses when one is unreachable, never settling for the other alone', async () => {
    const get = servers({ [A]: header(), [B]: header() })
    const down = async (url: string): Promise<unknown> => {
      if (url.startsWith(B)) throw new Error('ECONNREFUSED')
      return await get(url)
    }
    expect(await fetchAgreedCheckpoint(down, [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'unreachable', silent: [{ server: B }] })
  })

  it('refuses when both are unreachable', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: new Error('x'), [B]: new Error('y') }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'unreachable' })
  })

  it('takes nothing from a server that only answers with something else, so the other is alone', async () => {
    for (const answer of [new MalformedAnswer('not json'), { data: 1 }]) {
      const get = servers({ [A]: header(), [B]: answer })
      const nonsense = async (url: string): Promise<unknown> => {
        if (url.startsWith(B) && !url.endsWith('/finalized')) throw new MalformedAnswer('not json')
        return await get(url)
      }
      expect(await fetchAgreedCheckpoint(nonsense, [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'malformed', silent: [{ server: B }] })
    }
  })

  it('accepts a server that flags the agreed block not finalized when another flags it finalized (Lodestar does)', async () => {
    const lodestar = header(ROOT, SLOT, { finalized: false })
    const result = await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: lodestar }), [A, B], A, NOW)
    expect(result.ok).toBe(true)
    expect((await fetchAgreedCheckpoint(servers({ [A]: lodestar, [B]: header() }), [A, B], A, NOW)).ok).toBe(true)
  })

  it('refuses a flagged-open header when the other server leaves the flag out', async () => {
    const bare = { data: { root: ROOT, canonical: true, header: { message: { slot: String(SLOT) } } } }
    expect(await fetchAgreedCheckpoint(servers({ [A]: bare, [B]: header(ROOT, SLOT, { finalized: false }) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'not-finalized' })
  })

  it('refuses a header that is not finalized, even when both say so', async () => {
    const open = header(ROOT, SLOT, { finalized: false })
    expect(await fetchAgreedCheckpoint(servers({ [A]: open, [B]: open }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'not-finalized' })
  })

  it('refuses a checkpoint dated beyond the tolerance after this computer\'s clock', async () => {
    const clock = slotTimestamp(SLOT) - FUTURE_TOLERANCE_SECONDS - 1
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header() }), [A, B], A, clock)).toMatchObject({ ok: false, problem: 'future' })
  })

  it('accepts a checkpoint dated within the tolerance after the clock', async () => {
    const clock = slotTimestamp(SLOT) - FUTURE_TOLERANCE_SECONDS
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header() }), [A, B], A, clock)).toMatchObject({ ok: true })
  })

  it('refuses a checkpoint older than the limit itself', async () => {
    const clock = slotTimestamp(SLOT) + MAX_CHECKPOINT_AGE_SECONDS + 1
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header() }), [A, B], A, clock)).toMatchObject({ ok: false, problem: 'too-old' })
  })

  it('accepts a checkpoint exactly at the limit', async () => {
    const clock = slotTimestamp(SLOT) + MAX_CHECKPOINT_AGE_SECONDS
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header() }), [A, B], A, clock)).toMatchObject({ ok: true })
  })

  it('needs two servers at least and asks nobody with fewer', async () => {
    let asked = 0
    const get = async (): Promise<unknown> => { asked += 1; return header() }
    expect(await fetchAgreedCheckpoint(get, [A], A, NOW)).toMatchObject({ ok: false, problem: 'too-few-servers' })
    expect(await fetchAgreedCheckpoint(get, [A, A], A, NOW)).toMatchObject({ ok: false, problem: 'too-few-servers' })
    expect(asked).toBe(0)
  })

  it('with three servers that all answer, refuses when any one differs', async () => {
    const C = 'https://c.example'
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header(), [C]: header(OTHER) }), [A, B, C], A, NOW)).toMatchObject({ ok: false, problem: 'disagree' })
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(), [B]: header(), [C]: header() }), [A, B, C], A, NOW)).toMatchObject({ ok: true })
  })

  it('asks every server for its finalized header at once', async () => {
    const started: string[] = []
    const releases: Array<() => void> = []
    const answer = servers({ [A]: header(), [B]: header() })
    const get = async (url: string): Promise<unknown> => {
      started.push(url)
      if (url.endsWith('/headers/finalized')) await new Promise<void>((resolve) => releases.push(resolve))
      return await answer(url)
    }
    const pending = fetchAgreedCheckpoint(get, [A, B], A, NOW)
    await Promise.resolve()
    expect(started).toEqual([`${A}/eth/v1/beacon/headers/finalized`, `${B}/eth/v1/beacon/headers/finalized`])
    releases.forEach((release) => { release() })
    expect(await pending).toMatchObject({ ok: true })
  })
})

describe('fetchAgreedCheckpoint chooses a block the light client can bootstrap from', () => {
  const EPOCH = SLOTS_PER_EPOCH
  const ROOT_BEFORE = '0x' + 'c'.repeat(64)
  // A head on an epoch boundary would name that slot's own block, so it is put a slot past it.
  const both = (slot: number): Record<string, unknown> => { const head = slot % EPOCH === 0 ? slot + 1 : slot; return { [A]: header(OTHER, head), [B]: header(OTHER, head) } }
  const rootsAt = (table: Record<number, string>): RootAnswers => (_server, slot) => table[slot] ?? 'none'
  const served = (table: Record<string, number>): BootstrapAnswers => (root) => table[root] ?? 'missing'

  it('takes the first slot of the finalized head\'s epoch, not the head itself', async () => {
    const seen: string[] = []
    const result = await fetchAgreedCheckpoint(servers(both(SLOT + 31), { seen, roots: rootsAt({ [SLOT]: ROOT }), bootstraps: served({ [ROOT]: SLOT }) }), [A, B], A, NOW)
    expect(result).toEqual({ ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A, B] } })
    expect(seen.some((url) => url.endsWith(`/headers/${String(SLOT + 31)}`))).toBe(false)
  })

  it('steps back an epoch when the newest epoch\'s first slot holds no block', async () => {
    const world = { roots: rootsAt({ [SLOT - EPOCH]: ROOT_BEFORE }), bootstraps: served({ [ROOT_BEFORE]: SLOT - EPOCH }) }
    expect(await fetchAgreedCheckpoint(servers(both(SLOT + 31), world), [A, B], A, NOW)).toMatchObject({ ok: true, checkpoint: { root: ROOT_BEFORE, slot: SLOT - EPOCH } })
  })

  it('steps back when the consensus server has no bootstrap for the newest block, the failure of a block it will not start from', async () => {
    const world = { roots: rootsAt({ [SLOT]: ROOT, [SLOT - EPOCH]: ROOT_BEFORE }), bootstraps: served({ [ROOT_BEFORE]: SLOT - EPOCH }) }
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), world), [A, B], A, NOW)).toMatchObject({ ok: true, checkpoint: { root: ROOT_BEFORE, slot: SLOT - EPOCH } })
  })

  it('steps back when the bootstrap it serves is for a block at another slot than the epoch\'s first', async () => {
    const world = { roots: rootsAt({ [SLOT]: ROOT, [SLOT - EPOCH]: ROOT_BEFORE }), bootstraps: served({ [ROOT]: SLOT - 1, [ROOT_BEFORE]: SLOT - EPOCH }) }
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), world), [A, B], A, NOW)).toMatchObject({ ok: true, checkpoint: { root: ROOT_BEFORE } })
  })

  it('gives up after the epochs it may step back through, asking each once', async () => {
    const seen: string[] = []
    const result = await fetchAgreedCheckpoint(servers(both(SLOT), { seen, roots: () => 'none', bootstraps: () => 'missing' }), [A, B], A, NOW)
    expect(result).toMatchObject({ ok: false, problem: 'no-bootstrap' })
    expect(seen.filter((url) => /\/headers\/\d+$/.test(url) && url.startsWith(A))).toHaveLength(MAX_EPOCHS_BACK)
  })

  it('finds a block as far back as the last epoch it may try', async () => {
    const last = SLOT - (MAX_EPOCHS_BACK - 1) * EPOCH
    const world = { roots: rootsAt({ [last]: ROOT_BEFORE }), bootstraps: served({ [ROOT_BEFORE]: last }) }
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), world), [A, B], A, NOW)).toMatchObject({ ok: true, checkpoint: { slot: last } })
    const beyond = { roots: rootsAt({ [last - EPOCH]: ROOT_BEFORE }), bootstraps: served({ [ROOT_BEFORE]: last - EPOCH }) }
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), beyond), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'no-bootstrap' })
  })

  it('asks only the consensus server for a bootstrap, and the others only for the root', async () => {
    const seen: string[] = []
    await fetchAgreedCheckpoint(servers(both(SLOT), { seen }), [A, B], A, NOW)
    expect(seen.filter((url) => url.includes('/bootstrap/'))).toEqual([`${A}/eth/v1/beacon/light_client/bootstrap/${ROOT}`])
    expect(seen).toContain(`${B}/eth/v1/beacon/headers/${String(SLOT)}`)
  })

  it('takes the consensus server to be the one asked first, wherever the list puts it', async () => {
    const seen: string[] = []
    const result = await fetchAgreedCheckpoint(servers(both(SLOT), { seen }), [A, B], B, NOW)
    expect(result).toMatchObject({ ok: true, checkpoint: { servers: [B, A] } })
    expect(seen.filter((url) => url.includes('/bootstrap/'))).toEqual([`${B}/eth/v1/beacon/light_client/bootstrap/${ROOT}`])
  })

  it('also wants a consensus server outside the list to agree', async () => {
    const C = 'https://c.example'
    const all = { ...both(SLOT), [C]: header(OTHER, SLOT) }
    expect(await fetchAgreedCheckpoint(servers(all), [A, B], C, NOW)).toMatchObject({ ok: true, checkpoint: { servers: [C, A, B] } })
    const odd = { roots: (server: string, slot: number) => server === A && slot === SLOT ? OTHER : ROOT }
    expect(await fetchAgreedCheckpoint(servers(all, { ...SERVED, ...odd }), [A, B], C, NOW)).toMatchObject({ ok: false, problem: 'disagree' })
  })

  it('refuses when another server names a different root at that slot', async () => {
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, roots: (server, slot) => server === B ? OTHER : SERVED.roots(server, slot) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'disagree' })
  })

  it('takes no slot that only one server names', async () => {
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, roots: (server, slot) => server === B ? 'none' : SERVED.roots(server, slot) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'no-bootstrap' })
  })

  it('refuses, rather than stepping back, when a server cannot be reached or answers nonsense', async () => {
    const down = (server: string): RootAnswers => (s, slot) => s === server ? new Error('ECONNRESET') : SERVED.roots(s, slot)
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, roots: down(B) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'unreachable' })
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, roots: down(A) }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'unreachable' })
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, bootstraps: () => new Error('503') }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'unreachable' })
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, bootstraps: () => new MalformedAnswer('not json') }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'malformed' })
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), { ...SERVED, roots: () => new MalformedAnswer('not json') }), [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'malformed' })
  })

  it('refuses a bootstrap without a slot, and a root that is not one', async () => {
    const get = servers(both(SLOT))
    const noSlot = async (url: string): Promise<unknown> => url.includes('/bootstrap/') ? { data: {} } : await get(url)
    expect(await fetchAgreedCheckpoint(noSlot, [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'malformed' })
    const badRoot = async (url: string): Promise<unknown> => /\/headers\/\d+$/.test(url) ? header('0xabc') : await get(url)
    expect(await fetchAgreedCheckpoint(badRoot, [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'malformed' })
  })

  it('refuses a checkpoint past the age limit even when the head is inside it', async () => {
    const clock = slotTimestamp(SLOT - EPOCH) + MAX_CHECKPOINT_AGE_SECONDS + 1
    const world = { roots: rootsAt({ [SLOT - EPOCH]: ROOT_BEFORE }), bootstraps: served({ [ROOT_BEFORE]: SLOT - EPOCH }) }
    expect(await fetchAgreedCheckpoint(servers(both(SLOT), world), [A, B], A, clock)).toMatchObject({ ok: false, problem: 'too-old' })
  })

  it('passes over a root it was told the consensus server has no bootstrap for, to the epoch before', async () => {
    const seen: string[] = []
    const world = { seen, roots: rootsAt({ [SLOT]: ROOT, [SLOT - EPOCH]: ROOT_BEFORE }), bootstraps: served({ [ROOT]: SLOT, [ROOT_BEFORE]: SLOT - EPOCH }) }
    const result = await fetchAgreedCheckpoint(servers(both(SLOT), world), [A, B], A, NOW, { unserved: new Set([ROOT]) })
    expect(result).toMatchObject({ ok: true, checkpoint: { root: ROOT_BEFORE, slot: SLOT - EPOCH } })
    expect(seen.some((url) => url.includes(`/bootstrap/${ROOT}`))).toBe(false)
  })

  it('finds nothing when every root it walks to is one it was told to pass over', async () => {
    const result = await fetchAgreedCheckpoint(servers(both(SLOT)), [A, B], A, NOW, { unserved: new Set([ROOT]) })
    expect(result).toMatchObject({ ok: false, problem: 'no-bootstrap' })
  })

  it('refuses a header at the slot flagged optimistic as not finalized, the way the head is', async () => {
    const get = servers(both(SLOT))
    const wrap = async (url: string): Promise<unknown> => url.startsWith(B) && url.endsWith(`/headers/${String(SLOT)}`) ? header(ROOT, SLOT, { execution_optimistic: true }) : await get(url)
    expect(await fetchAgreedCheckpoint(wrap, [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'not-finalized' })
  })

  it('takes a header that is not the one at the slot asked as no answer', async () => {
    const get = servers(both(SLOT))
    const wrap = async (url: string): Promise<unknown> => url.startsWith(B) && url.endsWith(`/headers/${String(SLOT)}`) ? header(ROOT, SLOT + 1) : await get(url)
    expect(await fetchAgreedCheckpoint(wrap, [A, B], A, NOW)).toMatchObject({ ok: false, problem: 'malformed', silent: [{ server: B }] })
  })

  it('gives up when the whole attempt outlasts its deadline, and asks no further once it has', async () => {
    vi.useFakeTimers()
    try {
      const started: string[] = []
      const answer = servers(both(SLOT), { roots: () => 'none', bootstraps: () => 'missing' })
      const get = async (url: string): Promise<unknown> => {
        started.push(url)
        if (/\/headers\/\d+$/.test(url)) await new Promise<void>((resolve) => setTimeout(resolve, 6_000))
        return await answer(url)
      }
      const pending = fetchAgreedCheckpoint(get, [A, B], A, NOW, { deadlineMs: 20_000 })
      await vi.advanceTimersByTimeAsync(20_000)
      expect(await pending).toMatchObject({ ok: false, problem: 'unreachable' })
      const askedAtDeadline = started.length
      await vi.advanceTimersByTimeAsync(60_000)
      expect(started).toHaveLength(askedAtDeadline)
      expect(started.filter((url) => /\/headers\/\d+$/.test(url))).toHaveLength(8)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('with one server standing alone (minServers 1)', () => {
  const alone = { minServers: 1 } as const

  it('takes the head, the block root and the bootstrap of that server alone, and names no other', async () => {
    const seen: string[] = []
    const outcome = await fetchAgreedCheckpoint(servers({ [A]: header() }, { ...SERVED, seen }), [A], A, NOW, alone)
    expect(outcome).toEqual({ ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A] } })
    expect(seen.every((url) => url.startsWith(A))).toBe(true)
    expect(seen.some((url) => url.includes('/bootstrap/'))).toBe(true)
  })

  it('still asks for a server and refuses none, a repeated one counted once, and does not let a second server in by default', async () => {
    const get = servers({ [A]: header() })
    expect(await fetchAgreedCheckpoint(get, [], A, NOW, alone)).toEqual({ ok: false, problem: 'too-few-servers' })
    expect(await fetchAgreedCheckpoint(get, [A, A], A, NOW, alone)).toMatchObject({ ok: true })
    expect(await fetchAgreedCheckpoint(get, [A, A], A, NOW)).toEqual({ ok: false, problem: 'too-few-servers' })
  })

  it('holds that server to every check a pair is held to but its own finalized flag: reachable, not optimistic or off the canonical chain, young, and a block it will bootstrap', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: new Error('down') }), [A], A, NOW, alone)).toMatchObject({ ok: false, problem: 'unreachable' })
    expect(await fetchAgreedCheckpoint(servers({ [A]: header(ROOT, SLOT, { execution_optimistic: true }) }), [A], A, NOW, alone)).toEqual({ ok: false, problem: 'not-finalized' })
    expect(await fetchAgreedCheckpoint(servers({ [A]: header() }), [A], A, slotTimestamp(SLOT) + MAX_CHECKPOINT_AGE_SECONDS + 1, alone)).toEqual({ ok: false, problem: 'too-old' })
    expect(await fetchAgreedCheckpoint(servers({ [A]: header() }, { ...SERVED, bootstraps: () => 'missing' }), [A], A, NOW, alone)).toEqual({ ok: false, problem: 'no-bootstrap' })
  })
})

describe('the finalized flag of the one server that stands alone', () => {
  const alone = { minServers: 1 } as const
  const lodestar = header(ROOT, SLOT, { finalized: false })

  it('is not judged: a node that sets it false on the block it names as finalized gives the checkpoint', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: lodestar }), [A], A, NOW, alone)).toEqual({ ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A] } })
  })

  it('still has the age bound apply to the block it names', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: lodestar }), [A], A, slotTimestamp(SLOT) + MAX_CHECKPOINT_AGE_SECONDS + 1, alone)).toEqual({ ok: false, problem: 'too-old' })
  })

  it('is still weighed when a second server votes beside it: two servers that both say false refuse, as without the option', async () => {
    expect(await fetchAgreedCheckpoint(servers({ [A]: lodestar, [B]: lodestar }), [A, B], A, NOW, alone)).toEqual({ ok: false, problem: 'not-finalized' })
  })
})

describe('fetchAgreedCheckpoint with a consensus server that sends nothing', () => {
  const C = 'https://c.example'
  const never = async (): Promise<never> => await new Promise<never>(() => {})
  const bootstrapsAsked = (seen: readonly string[]): string[] => seen.filter((url) => url.includes('/bootstrap/')).map((url) => new URL(url).origin)
  const agreeing = (seen: string[]): BeaconGet => servers({ [A]: header(), [B]: header(), [C]: header() }, { ...SERVED, seen })

  it('asks it last for a bootstrap when it gave no head', async () => {
    vi.useFakeTimers()
    try {
      const seen: string[] = []
      const answers = agreeing(seen)
      const outcome = fetchAgreedCheckpoint(async (url, heard) => url.startsWith(A) ? await never() : await answers(url, heard), [A, B, C], A, NOW, { bootstrapFallbacks: [B] })
      await vi.advanceTimersByTimeAsync(GRACE_MS)
      expect(await outcome).toMatchObject({ ok: true })
      expect(bootstrapsAsked(seen)).toEqual([B])
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for none of a server it was told was unreachable, once the others have answered', async () => {
    const seen: string[] = []
    const answers = agreeing(seen)
    const outcome = await fetchAgreedCheckpoint(async (url, heard) => url.startsWith(A) ? await never() : await answers(url, heard), [A, B, C], A, NOW, { bootstrapFallbacks: [B], laggards: new Set([A]) })
    expect(outcome).toMatchObject({ ok: true })
    expect(bootstrapsAsked(seen)).toEqual([B])
  })

  it('asks the next for the bootstrap beside one that has sent nothing for the hedge\'s time', async () => {
    vi.useFakeTimers()
    try {
      const seen: string[] = []
      const answers = agreeing(seen)
      const outcome = fetchAgreedCheckpoint(async (url, heard) => url.startsWith(A) && url.includes('/bootstrap/') ? await never() : await answers(url, heard), [A, B, C], A, NOW, { bootstrapFallbacks: [B] })
      await vi.advanceTimersByTimeAsync(BEACON_HEDGE_MS)
      expect(await outcome).toMatchObject({ ok: true })
      expect(bootstrapsAsked(seen)).toEqual([B])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('CheckpointFetcher', () => {
  const success: FetchOutcome = { ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A, B] } }
  const failure: FetchOutcome = { ok: false, problem: 'disagree' }

  function fetcher (outcomes: Array<FetchOutcome | Error | Promise<FetchOutcome>>, backoff?: { firstMs: number, maxMs: number }): { fetcher: CheckpointFetcher, clock: { now: number }, runs: () => number } {
    const clock = { now: 1_000_000 }
    let runs = 0
    const instance = new CheckpointFetcher({
      run: async () => {
        const next = outcomes[runs++]
        if (next instanceof Error) throw next
        return await next!
      },
      now: () => clock.now,
      ...(backoff !== undefined && { backoff })
    })
    return { fetcher: instance, clock, runs: () => runs }
  }

  it('shares one attempt among callers while it is in flight', async () => {
    let release: (outcome: FetchOutcome) => void = () => {}
    const { fetcher: f, runs } = fetcher([new Promise<FetchOutcome>((resolve) => { release = resolve })])
    const first = f.renew()
    const second = f.renew()
    expect(f.mayAttempt()).toBe(false)
    release(success)
    expect(await first).toBe(await second)
    expect(runs()).toBe(1)
  })

  it('does not ask again within the wait after a failure, and answers with the same reason', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, success])
    expect(await f.renew()).toEqual(failure)
    expect(f.mayAttempt()).toBe(false)
    clock.now += FIRST_BACKOFF_MS - 1
    expect(await f.renew()).toEqual(failure)
    expect(runs()).toBe(1)
    expect(f.lastProblem()).toBe('disagree')
  })

  it('asks again once the wait has passed, and forgets the failure after a success', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, success])
    await f.renew()
    clock.now += FIRST_BACKOFF_MS
    expect(f.mayAttempt()).toBe(true)
    expect(await f.renew()).toEqual(success)
    expect(runs()).toBe(2)
    expect(f.lastProblem()).toBeUndefined()
    expect(f.mayAttempt()).toBe(true)
  })

  it('waits 10 s, 30 s, 1 min, 5 min and then 15 min after failures in a row', async () => {
    const { fetcher: f, clock } = fetcher(Array.from({ length: 7 }, () => failure))
    const waits: number[] = []
    for (let i = 0; i < 7; i++) {
      await f.renew()
      const before = clock.now
      while (!f.mayAttempt()) clock.now += 1000
      waits.push(clock.now - before)
    }
    expect(BACKOFF_STEPS_MS).toEqual([10_000, 30_000, 60_000, 300_000, 900_000])
    expect(waits).toEqual([10_000, 30_000, 60_000, 300_000, 900_000, 900_000, 900_000])
  })

  it('ends a wait at once when hurried, but starts no two attempts within the floor', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, failure, failure, failure, success])
    await f.renew()
    clock.now += FIRST_BACKOFF_MS
    await f.renew()
    clock.now += HURRY_FLOOR_MS - 1
    f.hurry()
    expect(f.mayAttempt()).toBe(false)
    clock.now += 1
    f.hurry()
    expect(f.mayAttempt()).toBe(true)
    await f.renew()
    expect(runs()).toBe(3)
    // The hurry kept the count of failures: the wait after this one is the third step.
    clock.now += 60_000 - 1
    expect(f.mayAttempt()).toBe(false)
  })

  it('counts a run that throws as unreachable', async () => {
    const { fetcher: f } = fetcher([new Error('boom')])
    expect(await f.renew()).toMatchObject({ ok: false, problem: 'unreachable' })
    expect(f.mayAttempt()).toBe(false)
  })

  it('forgets a failure and its wait when reset, and starts the wait again from the first', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, failure, failure])
    await f.renew()
    clock.now += FIRST_BACKOFF_MS
    await f.renew()
    expect(f.lastProblem()).toBe('disagree')
    f.reset()
    expect(f.lastProblem()).toBeUndefined()
    expect(f.mayAttempt()).toBe(true)
    await f.renew()
    expect(runs()).toBe(3)
    clock.now += FIRST_BACKOFF_MS
    expect(f.mayAttempt()).toBe(true)
  })

  it('ends the wait when the clock is set back past any wait there is', async () => {
    const { fetcher: f, clock } = fetcher([failure, failure])
    await f.renew()
    clock.now -= MAX_BACKOFF_MS
    expect(f.mayAttempt()).toBe(true)
  })

  it('leaves no failure behind from an attempt that began before a reset', async () => {
    let release: (outcome: FetchOutcome) => void = () => {}
    const { fetcher: f } = fetcher([new Promise<FetchOutcome>((resolve) => { release = resolve })])
    const attempt = f.renew()
    f.reset()
    release(failure)
    expect(await attempt).toEqual(failure)
    expect(f.lastProblem()).toBeUndefined()
    expect(f.mayAttempt()).toBe(true)
  })

  it('waits the time it was given after a failure, doubling to the longest, instead of the ordinary wait', async () => {
    const { fetcher: f, clock, runs } = fetcher([failure, failure, failure, success], { firstMs: 10_000, maxMs: 25_000 })
    await f.renew()
    clock.now += 9_999
    expect(f.mayAttempt()).toBe(false)
    clock.now += 1
    expect(f.mayAttempt()).toBe(true)
    await f.renew()
    clock.now += 19_999
    expect(f.mayAttempt()).toBe(false)
    clock.now += 1
    await f.renew()
    clock.now += 24_999
    expect(f.mayAttempt(), 'the third wait is cut to the longest').toBe(false)
    clock.now += 1
    expect(f.mayAttempt()).toBe(true)
    expect(runs()).toBe(3)
  })
})

describe('fetchAgreedCheckpoint by the servers\' time', () => {
  const HOUR = 3600
  /** The finalized head is thirteen minutes old by real time. */
  const REAL_NOW = slotTimestamp(SLOT) + 780

  /** As `servers`, each server's `Date` header being its own entry of `clocks`, in seconds. */
  function dated (clocks: Record<string, number>, localNow: number, world: World = SERVED): BeaconGet {
    const get = servers({ [A]: header(), [B]: header() }, world)
    return async (url, heard) => {
      const server = Object.keys(clocks).find((s) => url.startsWith(s))
      if (server !== undefined) heard?.({ serverMs: clocks[server]! * 1000, sentAt: localNow * 1000, receivedAt: localNow * 1000 })
      return await get(url)
    }
  }

  async function fetchAt (localNow: number, clocks: Record<string, number> = { [A]: REAL_NOW, [B]: REAL_NOW }): Promise<{ outcome: FetchOutcome, leads: number[] }> {
    const leads: number[] = []
    const outcome = await fetchAgreedCheckpoint(dated(clocks, localNow), [A, B], A, localNow, { onLead: ({ ms }) => leads.push(ms) })
    return { outcome, leads }
  }

  it('uses the checkpoint when this computer\'s clock is an hour behind the servers\'', async () => {
    const { outcome, leads } = await fetchAt(REAL_NOW - HOUR)
    expect(outcome).toMatchObject({ ok: true, checkpoint: { root: ROOT, slot: SLOT } })
    expect(leads).toEqual([HOUR * 1000 + 500])
  })

  it('uses a checkpoint a clock ahead would call too old', async () => {
    const real = slotTimestamp(SLOT) + MAX_CHECKPOINT_AGE_SECONDS - HOUR
    const { outcome } = await fetchAt(real + 20 * HOUR, { [A]: real, [B]: real })
    expect(outcome).toMatchObject({ ok: true })
  })

  it.each([['ahead of', 15 * 24 * HOUR], ['behind', -15 * 24 * HOUR]])('says how far off a clock fifteen days %s the servers\' is, past what is made up for', async (_side, off) => {
    const { outcome, leads } = await fetchAt(REAL_NOW + off)
    expect(outcome).toMatchObject({ ok: false, problem: 'clock-off', leadMs: -off * 1000 })
    expect(leads).toEqual([])
  })

  it('does not let servers move the age limit past the cap: an old head with a date a month back is refused', async () => {
    const real = slotTimestamp(SLOT) + 30 * 24 * HOUR
    const { outcome } = await fetchAt(real, { [A]: REAL_NOW, [B]: REAL_NOW })
    expect(outcome).toMatchObject({ ok: false, problem: 'clock-off' })
  })

  it.each([
    ['disagree on the time', { [A]: REAL_NOW, [B]: REAL_NOW + 600 }],
    ['send no date', {}],
    ['are one with a date and one without', { [A]: REAL_NOW }]
  ])('judges by this computer\'s clock when the servers %s', async (_name, clocks) => {
    const { outcome, leads } = await fetchAt(REAL_NOW - HOUR, clocks as Record<string, number>)
    expect(outcome).toMatchObject({ ok: false, problem: 'future' })
    expect(leads).toEqual([])
  })
})

describe('fetchAgreedCheckpoint with a clock days off', () => {
  const DAY = 86_400
  const REAL_NOW = slotTimestamp(SLOT) + 780
  const ONE = 'https://beacon.one.example'
  const TWO = 'https://beacon.two.example'

  const beacons = (localNow: number): BeaconGet => {
    const get = servers({ [ONE]: header(), [TWO]: header() }, SERVED)
    return async (url, heard) => {
      heard?.({ serverMs: REAL_NOW * 1000, sentAt: localNow * 1000, receivedAt: localNow * 1000, server: new URL(url).hostname })
      return await get(url)
    }
  }
  const third = (localNow: number, serverNow: number) => async () => ({ readings: [{ serverMs: serverNow * 1000, sentAt: localNow * 1000, receivedAt: localNow * 1000, server: 'rpc.three.example' }], asked: 1 })

  it.each([['behind', -30 * DAY], ['ahead', 30 * DAY]])('uses the checkpoint with the clock weeks %s when a third operator agrees', async (_side, off) => {
    const local = REAL_NOW + off
    const outcome = await fetchAgreedCheckpoint(beacons(local), [ONE, TWO], ONE, local, { otherClocks: third(local, REAL_NOW) })
    expect(outcome).toMatchObject({ ok: true })
  })

  it('does not move the age limit on the beacon servers\' word alone, or with the third server against them', async () => {
    const local = REAL_NOW + 30 * DAY
    for (const otherClocks of [undefined, third(local, local)]) {
      const outcome = await fetchAgreedCheckpoint(beacons(local), [ONE, TWO], ONE, local, otherClocks === undefined ? {} : { otherClocks })
      expect(outcome).toMatchObject({ ok: false, problem: 'clock-off' })
    }
  })

  it('says the date is wrong when both servers are refused for their certificates\' dates', async () => {
    const get: BeaconGet = async () => { throw new Error('net::ERR_CERT_DATE_INVALID') }
    await expect(fetchAgreedCheckpoint(get, [ONE, TWO], ONE, REAL_NOW)).resolves.toMatchObject({ ok: false, problem: 'wrong-date' })
  })

  it('says a program answers in the servers\' place when both are refused as signed by nobody trusted', async () => {
    const get: BeaconGet = async () => { throw new Error('net::ERR_CERT_AUTHORITY_INVALID') }
    await expect(fetchAgreedCheckpoint(get, [ONE, TWO], ONE, REAL_NOW)).resolves.toMatchObject({ ok: false, problem: 'certificate-refused' })
  })

  it('needs no other server when the checkpoint servers are three operators themselves', async () => {
    const local = REAL_NOW - 30 * DAY
    const third = 'https://root.three.example'
    const roots = beacons(local)
    const get: BeaconGet = async (url, heard) => {
      if (!url.startsWith(third)) return await roots(url, heard)
      heard?.({ serverMs: REAL_NOW * 1000, sentAt: local * 1000, receivedAt: local * 1000, server: 'root.three.example' })
      return { data: { root: ROOT.slice(2) } }
    }
    const otherClocks = vi.fn()
    expect(await fetchAgreedCheckpoint(get, [ONE, TWO], ONE, local, { rootOnly: [third], otherClocks })).toMatchObject({ ok: true })
    expect(otherClocks).not.toHaveBeenCalled()
  })
})

describe('fetchAgreedCheckpoint with two beacon servers and a checkpoint server', () => {
  const C = 'https://c.example'
  const EPOCH = SLOTS_PER_EPOCH
  const table = (a: unknown = header(), b: unknown = header()): Record<string, unknown> => ({ [A]: a, [B]: b, [C]: new Error('a checkpoint server has no head') })
  const down = new Error('ECONNREFUSED')

  /** `silent` answer nothing at all; `get` counts what was asked. */
  function world (silent: readonly string[] = [], over: World = SERVED, heads: Record<string, unknown> = table()): (url: string) => Promise<unknown> {
    const get = servers(heads, over)
    return async (url) => {
      if (silent.some((server) => url.startsWith(server))) throw down
      return await get(url)
    }
  }
  const fetch = async (get: (url: string) => Promise<unknown>): Promise<FetchOutcome> => await fetchAgreedCheckpoint(get, [A, B], A, NOW, { rootOnly: [C], bootstrapFallbacks: [B] })

  it('asks the checkpoint server for a root only, and names all three when all agree', async () => {
    const seen: string[] = []
    expect(await fetch(world([], { ...SERVED, seen }))).toEqual({ ok: true, checkpoint: { root: ROOT, slot: SLOT, timestamp: slotTimestamp(SLOT), servers: [A, B, C] } })
    expect(seen.filter((url) => url.startsWith(C))).toEqual([`${C}/eth/v1/beacon/blocks/${String(SLOT)}/root`])
    expect(seen.some((url) => url.startsWith(A) && url.endsWith('/root'))).toBe(false)
  })

  it.each([[A, [B, C]], [B, [A, C]], [C, [A, B]]])('uses the checkpoint when %s cannot be reached', async (silent, agreed) => {
    expect(await fetch(world([silent]))).toMatchObject({ ok: true, checkpoint: { root: ROOT, servers: agreed }, silent: [{ server: silent, problem: 'unreachable' }] })
  })

  it.each([[[A, B]], [[A, C]], [[B, C]]])('refuses when only one answers: %s silent', async (silent) => {
    expect(await fetch(world(silent))).toMatchObject({ ok: false, problem: 'unreachable' })
  })

  it.each([A, B, C])('refuses when %s names another root than the two that agree', async (liar) => {
    const roots: RootAnswers = (server, slot) => server === liar ? OTHER : SERVED.roots(server, slot)
    expect(await fetch(world([], { ...SERVED, roots }))).toMatchObject({ ok: false, problem: 'disagree' })
  })

  it('takes the older head\'s epoch when finality moved between the two heads', async () => {
    const seen: string[] = []
    const roots: RootAnswers = (_server, slot) => slot === SLOT ? ROOT : slot === SLOT + EPOCH ? OTHER : 'none'
    const outcome = await fetch(world([], { ...SERVED, roots, seen }, table(header(OTHER, SLOT + EPOCH), header(ROOT, SLOT))))
    expect(outcome).toMatchObject({ ok: true, checkpoint: { root: ROOT, slot: SLOT } })
    expect(seen.some((url) => url.endsWith(`/headers/${String(SLOT + EPOCH)}`))).toBe(false)
  })

  it('is not dragged back by a head further behind than the search goes', async () => {
    const stale = header(OTHER, SLOT - (MAX_EPOCHS_BACK + 1) * EPOCH)
    expect(await fetch(world([], SERVED, table(header(), stale)))).toMatchObject({ ok: true, checkpoint: { slot: SLOT } })
  })

  it('takes a second bootstrap server when the first does not answer for one', async () => {
    const get = world()
    const noFirst = async (url: string): Promise<unknown> => {
      if (url.startsWith(A) && url.includes('/bootstrap/')) throw down
      return await get(url)
    }
    expect(await fetch(noFirst)).toMatchObject({ ok: true })
  })

  it('waits out a 429 and asks that server again', async () => {
    vi.useFakeTimers()
    try {
      const get = world([C])
      let limited = 1
      const once = async (url: string): Promise<unknown> => {
        if (url.startsWith(B) && url.endsWith(`/headers/${String(SLOT)}`) && limited-- > 0) throw new RateLimited('429', 2_000)
        return await get(url)
      }
      const pending = fetch(once)
      await vi.advanceTimersByTimeAsync(2_000)
      expect(await pending).toMatchObject({ ok: true, checkpoint: { servers: [A, B] } })
    } finally {
      vi.useRealTimers()
    }
  })

  it('says a server is rate limiting when the wait it asks for does not fit the attempt', async () => {
    const get = world([C])
    const always = async (url: string): Promise<unknown> => {
      if (url.startsWith(B)) throw new RateLimited('429', 3_600_000)
      return await get(url)
    }
    expect(await fetch(always)).toMatchObject({ ok: false, problem: 'rate-limited' })
  })

  it('does not wait for a server that says nothing once two agree', async () => {
    vi.useFakeTimers()
    try {
      const get = world()
      const hung = async (url: string): Promise<unknown> => url.startsWith(B) ? await new Promise(() => {}) : await get(url)
      let outcome: FetchOutcome | undefined
      void fetch(hung).then((value) => { outcome = value })
      // The head waits one grace period for the other beacon server; a server that missed it is not waited for again.
      await vi.advanceTimersByTimeAsync(GRACE_MS)
      expect(outcome).toMatchObject({ ok: true, checkpoint: { servers: [A, C] }, silent: [{ server: B }] })
    } finally {
      vi.useRealTimers()
    }
  })

  it('hears a contradiction that arrives shortly after two agree', async () => {
    vi.useFakeTimers()
    try {
      const get = world([], { ...SERVED, roots: (server, slot) => server === C ? OTHER : SERVED.roots(server, slot) })
      const late = async (url: string): Promise<unknown> => {
        if (url.startsWith(C)) await new Promise<void>((resolve) => setTimeout(resolve, GRACE_MS - 1))
        return await get(url)
      }
      const pending = fetch(late)
      await vi.advanceTimersByTimeAsync(GRACE_MS)
      expect(await pending).toMatchObject({ ok: false, problem: 'disagree' })
    } finally {
      vi.useRealTimers()
    }
  })
})
