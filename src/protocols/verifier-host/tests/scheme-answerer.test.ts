// The host's one way to serve a scheme an integration claims: ask its row through main, hold the name to the row's own spelling, list the steps, and refuse what the row answers wrongly.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LoadProgress } from '../../resolution/progress.js'
import { ResolutionError } from '../../resolution/records.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import { NoIntegrationNow, OpensOnlyFrom, createSchemeAnswerer } from '../scheme-answerer.js'
import type { CallCarrier } from '../scheme-answerer.js'
import { FRONT_TURNS } from '../../resolution/slots.js'
import { SPACE_CALLS_AT_ONCE, SPACE_CALLS_QUEUED } from '../call-turns.js'
import { ProtocolCallFailed } from '../protocol-asker.js'
import type { ProtocolAsk, ProtocolAsker } from '../protocol-asker.js'

const CLAIM: SchemeClaim = { scheme: 'fixproto', followsNames: false, by: { row: 'p0123456789ab', name: 'Fixture Protocol' } }
const MOUNTED = { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null }

type Script = (ask: ProtocolAsk) => unknown

function harness (script: Script, claim: SchemeClaim | null = CLAIM) {
  const asked: ProtocolAsk[] = []
  const asker: ProtocolAsker = {
    ask: async (ask) => {
      asked.push(ask)
      const answer = script(ask)
      if (answer instanceof Error) throw answer
      return answer
    },
    reply: () => {},
    progress: () => {}
  }
  const answerer = createSchemeAnswerer({ asker, claimOf: (scheme) => claim !== null && scheme === claim.scheme ? claim : undefined, salt: 'ab'.repeat(32), served: () => undefined })
  return { answerer, asked }
}

const tick = async (ms: number): Promise<void> => await new Promise((resolve) => { setTimeout(resolve, ms) })

const canonicalThen = (rest: Script): Script => (ask) => ask.call.fn === 'canonical' ? { name: ask.call.name.toLowerCase(), refusal: null } : rest(ask)

describe('canonical', () => {
  it('asks the row of the scheme for the spelling of the name as written, on behalf of a load of it, and returns the name it gives', async () => {
    const { answerer, asked } = harness(() => ({ name: 'hello', refusal: null }))
    expect(await answerer.canonical('fixproto', 'Hello')).toBe('hello')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ row: 'p0123456789ab', scheme: 'fixproto', call: { fn: 'canonical', name: 'Hello' }, onBehalfOf: 'load of fixproto://hello', deadlineMs: 5_000 })
    expect(asked[0]?.partition).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('carries the row\'s refusal as its own words on an invalid-name error', async () => {
    const { answerer } = harness(() => ({ name: null, refusal: 'a name is a word of letters' }))
    const error = await answerer.canonical('fixproto', 'x1').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ResolutionError)
    expect(error).toMatchObject({ failure: 'invalid-name', said: 'a name is a word of letters', sourceFault: false })
    expect((error as Error).message).toContain('Fixture Protocol')
  })

  it('refuses a name no row is asked about, without asking', async () => {
    const { answerer, asked } = harness(() => ({ name: 'x', refusal: null }))
    for (const written of ['', 'a b', 'café', 'a/b', 'a'.repeat(254)]) await expect(answerer.canonical('fixproto', written)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked).toHaveLength(0)
  })

  it('says no integration is on for a scheme with no claim, and for one whose row main says is not the active one', async () => {
    const none = harness(() => ({}), null)
    await expect(none.answerer.canonical('fixproto', 'hello')).rejects.toBeInstanceOf(NoIntegrationNow)
    const denied = harness(() => new ProtocolCallFailed('denied', 'no'))
    await expect(denied.answerer.canonical('fixproto', 'hello')).rejects.toBeInstanceOf(NoIntegrationNow)
  })

  it('reads a call that failed as unavailable, and one the core refused as a fault of the source', async () => {
    for (const code of ['timeout', 'limit', 'unavailable', 'closed'] as const) {
      const { answerer } = harness(() => new ProtocolCallFailed(code, code))
      await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ failure: 'unavailable', sourceFault: false })
    }
    const { answerer } = harness(() => new ProtocolCallFailed('invalid', 'invalid'))
    await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('refuses an answer that is not in the shape of one as a fault of the source', async () => {
    for (const answer of [null, 'hello', { name: 'a', refusal: 'b' }, { name: null, refusal: null }, { name: 'x'.repeat(254), refusal: null }]) {
      const { answerer } = harness(() => answer)
      await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    }
  })
})

describe('canonical, for the addresses typed or linked', () => {
  /** A row that never answers a spelling, as one with a slow `canonical` and a flood of requests to the endpoint. */
  const silent = (): ReturnType<typeof harness> => harness(() => new Promise(() => {}))
  const pending = (answerer: ReturnType<typeof harness>['answerer'], partition: string | undefined, names: number): Promise<unknown>[] =>
    Array.from({ length: names }, (_, index) => answerer.canonical('fixproto', `a${String(index)}`, undefined, undefined, partition).catch((error: unknown) => error))

  it('asks in the space of the partition of the request, so the spellings one page queued do not take the places of another page\'s', async () => {
    const { answerer, asked } = silent()
    const flood = pending(answerer, 'https://evil.example', SPACE_CALLS_QUEUED + 4)
    await tick(20)
    void answerer.canonical('fixproto', 'victim', undefined, undefined, 'https://victim.example').catch(() => undefined)
    await tick(20)
    expect(asked.some((ask) => ask.call.fn === 'canonical' && ask.call.name === 'victim')).toBe(true)
    const refused = (await Promise.race([Promise.all(flood.slice(SPACE_CALLS_QUEUED)), tick(50).then(() => [])]))
    expect(refused).toHaveLength(4)
    expect(refused[0]).toMatchObject({ failure: 'unavailable' })
  })

  it('says the row is busy with this page\'s calls only when the space is the page\'s own', async () => {
    const { answerer } = silent()
    const mine = await Promise.race([Promise.all(pending(answerer, 'https://evil.example', SPACE_CALLS_QUEUED + 1).slice(SPACE_CALLS_QUEUED)), tick(50).then(() => [])]) as Error[]
    expect(mine[0]?.message).toBe('Fixture Protocol is answering as many calls for this page as it can')
    const shared = silent()
    const nobody = await Promise.race([Promise.all(pending(shared.answerer, undefined, SPACE_CALLS_QUEUED + 1).slice(SPACE_CALLS_QUEUED)), tick(50).then(() => [])]) as Error[]
    expect(nobody[0]?.message).toBe('Fixture Protocol is answering as many calls as it can')
  })

  it('keeps one space for the spellings of requests no partition is stamped on', async () => {
    const { answerer, asked } = silent()
    void pending(answerer, undefined, SPACE_CALLS_QUEUED + 4)
    await tick(20)
    void answerer.canonical('fixproto', 'victim').catch(() => undefined)
    await tick(20)
    expect(asked.some((ask) => ask.call.fn === 'canonical' && ask.call.name === 'victim')).toBe(false)
  })

  it('tells the row a key that is new each time, never the key of the space it is counted in', async () => {
    const { answerer, asked } = harness(() => ({ name: 'hello', refusal: null }))
    await answerer.canonical('fixproto', 'hello', undefined, undefined, 'https://a.example')
    await answerer.canonical('fixproto', 'hello', undefined, undefined, 'https://a.example')
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined).catch(() => undefined)
    const [first, second, mounted] = asked.map((ask) => ask.partition)
    expect(new Set([first, second, mounted]).size).toBe(3)
  })
})

describe('mount', () => {
  it('holds the name to the row\'s spelling, then mounts it, listing both steps under the integration\'s name', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED))
    const progress = new LoadProgress()
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, progress)
    expect(site.root).toEqual({ identity: 'fixproto:hello' })
    expect(asked.map((ask) => ask.call.fn)).toEqual(['canonical', 'mount'])
    expect(asked[1]).toMatchObject({ onBehalfOf: 'load of fixproto://hello', call: { fn: 'mount', name: 'hello' }, deadlineMs: 30_000 })
    expect(asked[1]?.partition).toBe((asked[1]?.call as { partition: string }).partition)
    expect(asked[0]?.partition).toBe(asked[1]?.partition)
    const steps = progress.snapshot().steps
    expect(steps.map((step) => [step.stage, step.by, step.label, step.state])).toEqual([
      ['name', 'Fixture Protocol', 'Checking the address', 'done'],
      ['content', 'Fixture Protocol', 'Loading the content', 'done']
    ])
  })

  it('reads through the mount it made, in the same space and for the same load', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount'
      ? MOUNTED
      : { status: 200, headers: [], size: 3, bytes: new Uint8Array([1, 2, 3]), end: true }))
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
    const file = await site.open('/a', undefined, undefined, undefined, 'x=1')
    expect(file.size).toBe(3)
    const read = asked.find((ask) => ask.call.fn === 'read') as ProtocolAsk
    expect(read.call).toEqual({ fn: 'read', name: 'hello', mountId: 'm1', path: '/a', query: 'x=1', offset: 0, length: 1024 * 1024 })
    expect(read.partition).toBe(asked[0]?.partition)
    expect(read.onBehalfOf).toBe('load of fixproto://hello')
  })

  describe('a mount the browser no longer holds', () => {
    const FILE = { status: 200, headers: [], size: 3, bytes: new Uint8Array([1, 2, 3]), end: true }
    /** A row that holds the mounts it minted, and ends them all when `retire` is called, as the browser does for a space it retired: a read of one is `denied`. */
    function forgetful (identityOf: (made: number) => string = () => 'fixproto:hello') {
      const held = new Set<string>()
      let made = 0
      const script = canonicalThen((ask) => {
        if (ask.call.fn === 'mount') { made += 1; held.add(`m${String(made)}`); return { mountId: `m${String(made)}`, identity: identityOf(made), problem: null, detail: null } }
        return held.has((ask.call as { mountId: string }).mountId) ? FILE : new ProtocolCallFailed('denied', 'not a mount held')
      })
      return { script, retire: () => { held.clear() } }
    }

    it('is made again once, in the same space, and the read is asked again under the new mount', async () => {
      const row = forgetful()
      const { answerer, asked } = harness(row.script)
      const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
      expect((await site.open('/a', undefined, undefined, undefined, '')).size).toBe(3)
      row.retire()
      expect((await site.open('/b', undefined, undefined, undefined, '')).size).toBe(3)
      const mounts = asked.filter((ask) => ask.call.fn === 'mount')
      expect(mounts).toHaveLength(2)
      expect(mounts[1]).toMatchObject({ partition: mounts[0]?.partition, deadlineMs: 30_000, call: { fn: 'mount', name: 'hello' } })
      expect(asked.filter((ask) => ask.call.fn === 'read').map((ask) => (ask.call as { mountId: string }).mountId)).toEqual(['m1', 'm1', 'm2'])
      expect((await site.open('/c', undefined, undefined, undefined, '')).size).toBe(3)
      expect(asked.filter((ask) => ask.call.fn === 'mount')).toHaveLength(2)
    })

    it('is made again once for the reads of a page that were all in flight when the row let it go', async () => {
      const row = forgetful()
      const { answerer, asked } = harness(row.script)
      const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
      row.retire()
      const files = await Promise.all(['/a', '/b', '/c'].map(async (path) => await site.open(path, undefined, undefined, undefined, '')))
      expect(files.map((file) => file.size)).toEqual([3, 3, 3])
      expect(asked.filter((ask) => ask.call.fn === 'mount')).toHaveLength(2)
    })

    it('is not served when the row says it reads other content than it did, and the read is the fault it was before', async () => {
      const row = forgetful((made) => made === 1 ? 'fixproto:hello' : 'fixproto:changed')
      const { answerer } = harness(row.script)
      const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
      row.retire()
      await expect(site.open('/a', undefined, undefined, undefined, '')).rejects.toMatchObject({ failure: 'unavailable' })
    })

    it('is asked no more than once for a read: a read refused again is refused as a denied read always is', async () => {
      const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : new ProtocolCallFailed('denied', 'not held')))
      const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
      await expect(site.open('/a', undefined, undefined, undefined, '')).rejects.toBeInstanceOf(NoIntegrationNow)
      expect(asked.filter((ask) => ask.call.fn === 'mount')).toHaveLength(2)
      expect(asked.filter((ask) => ask.call.fn === 'read')).toHaveLength(2)
    })

    it('is not made again for a failure that is not a mount let go of: an unavailable row, or an invalid answer, is asked once', async () => {
      for (const code of ['unavailable', 'invalid'] as const) {
        const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : new ProtocolCallFailed(code, code)))
        const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined)
        await expect(site.open('/a', undefined, undefined, undefined, '')).rejects.toMatchObject({ failure: code === 'invalid' ? 'unverifiable' : 'unavailable' })
        expect(asked.filter((ask) => ask.call.fn === 'mount')).toHaveLength(1)
      }
    })

  })

  it('hands the calls that serve a site\'s content to the carrier, the mount and each read, and the spelling of a name to none', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount'
      ? MOUNTED
      : { status: 200, headers: [], size: 3, bytes: new Uint8Array([1, 2, 3]), end: true }))
    // The calls the carrier ran, in the order they were made: what a row answers is returned as it was, and answers nothing for the tunnel.
    const carried: string[] = []
    const carrier: CallCarrier = async (call) => {
      const answer = await call()
      carried.push(asked.at(-1)?.call.fn ?? '')
      return answer
    }
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined, undefined, 'nym', undefined, carrier)
    expect(carried).toEqual(['mount'])
    expect(asked.map((ask) => ask.call.fn)).toEqual(['canonical', 'mount'])
    const file = await site.open('/a', undefined, undefined, undefined, '')
    expect(file.size).toBe(3)
    expect(carried).toEqual(['mount', 'read'])
  })

  it('asks the row of a mount with no carrier as it always did, and does not ask the carrier of a call that is refused before it is made', async () => {
    const seen: string[] = []
    const carrier: CallCarrier = async (call) => { seen.push('carried'); return await call() }
    const { answerer, asked } = harness(() => ({ name: null, refusal: 'no' }))
    await expect(answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined, undefined, 'nym', undefined, carrier)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked.map((ask) => ask.call.fn)).toEqual(['canonical'])
    expect(seen).toEqual([])
  })

  it('gives a space the same key every time and another space another, as no key outlives the profile it was made for', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED))
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'https://b.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    await answerer.mount('fixproto', 'hello', undefined, undefined, undefined)
    const keys = asked.filter((ask) => ask.call.fn === 'mount').map((ask) => ask.partition)
    expect(keys[0]).toBe(keys[1])
    expect(new Set(keys).size).toBe(4)
  })

  it('refuses a name that is not the row\'s own spelling, and mounts nothing', async () => {
    const { answerer, asked } = harness(() => ({ name: 'hello', refusal: null }))
    const progress = new LoadProgress()
    await expect(answerer.mount('fixproto', 'hello-two', undefined, undefined, progress)).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(asked.map((ask) => ask.call.fn)).toEqual(['canonical'])
    expect(progress.snapshot().steps.map((step) => step.state)).toEqual(['failed'])
  })

  it('turns each problem a mount answers into the failure of its page, with the row\'s words on the error', async () => {
    const outcomes = [['not-found', 'not-found'], ['unavailable', 'unavailable'], ['unsupported', 'unsupported'], ['refused', 'unsupported']] as const
    for (const [problem, failure] of outcomes) {
      const { answerer } = harness(canonicalThen(() => ({ mountId: null, identity: null, problem, detail: `its ${problem} words` })))
      await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toMatchObject({ failure, said: `its ${problem} words`, sourceFault: false })
    }
  })

  it('turns the problem unverifiable into a fault of the source that carries the row\'s words, never an unsupported address', async () => {
    const { answerer } = harness(canonicalThen(() => ({ mountId: null, identity: null, problem: 'unverifiable', detail: 'the block does not hash' })))
    const error = await answerer.mount('fixproto', 'hello', undefined, undefined, undefined).catch((caught: unknown) => caught)
    expect(error).toMatchObject({ failure: 'unverifiable', said: 'the block does not hash', sourceFault: true })
    expect((error as Error).message).toContain('fail their check')
  })

  it('refuses a mount answered with both an id and a problem, or neither, as a fault of the source', async () => {
    for (const answer of [{ mountId: 'm1', identity: null, problem: 'not-found', detail: null }, { mountId: null, identity: null, problem: null, detail: null }, { mountId: 'm 1', identity: null, problem: null, detail: null }]) {
      const { answerer } = harness(canonicalThen(() => answer))
      await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    }
  })

  it('says no integration is on when the scheme has no claim by the time it is mounted', async () => {
    const { answerer } = harness(() => ({}), null)
    await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toBeInstanceOf(NoIntegrationNow)
  })

  it('keeps at most 8 calls to one row open at once, whichever profile spaces ask', async () => {
    let open = 0
    let most = 0
    const releases: Array<() => void> = []
    const asker: ProtocolAsker = {
      ask: async (ask) => {
        if (ask.call.fn === 'canonical') return { name: 'hello', refusal: null }
        if (ask.call.fn === 'mount') return MOUNTED
        open++
        most = Math.max(most, open)
        await new Promise<void>((resolve) => { releases.push(resolve) })
        open--
        return { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }
      },
      reply: () => {},
      progress: () => {}
    }
    const answerer = createSchemeAnswerer({ asker, claimOf: () => CLAIM, served: () => undefined })
    const sites = await Promise.all(['https://a.example', 'https://b.example', 'https://c.example'].map(async (space) => await answerer.mount('fixproto', 'hello', space, undefined, undefined)))
    const files = sites.flatMap((site) => Array.from({ length: 12 }, (_, index) => site.open(`/f${String(index)}`)))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(most).toBe(8)
    while (releases.length > 0) { releases.shift()?.(); await new Promise((resolve) => setTimeout(resolve, 5)) }
    await Promise.all(files)
  })
})

describe('many pages asking one row', () => {
  afterEach(() => { vi.useRealTimers() })
  /** A read of the row that never answers, as an eth_call a contract made slow is for a light client. */
  const hangingReads = canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : new Promise(() => {}))

  it('asks for a page in another profile space while one page holds reads of its own name', async () => {
    const { answerer, asked } = harness(hangingReads)
    const site = await answerer.mount('fixproto', 'attacker', 'https://evil.example', undefined, undefined)
    for (let index = 0; index < 100; index++) site.open('/slow', undefined, undefined, undefined, `i=${String(index)}`).catch(() => {})
    await tick(20)
    answerer.mount('fixproto', 'victim', 'https://victim.example', undefined, undefined).catch(() => {})
    await tick(50)
    expect(asked.some((ask) => ask.call.fn === 'canonical' && ask.call.name === 'victim')).toBe(true)
  })

  it('refuses the reads one profile space asks past the queue it may have, as the integration being busy, and asks for no more of them at once than its share', async () => {
    const { answerer, asked } = harness(hangingReads)
    const site = await answerer.mount('fixproto', 'attacker', 'https://evil.example', undefined, undefined)
    const refused: unknown[] = []
    for (let index = 0; index < SPACE_CALLS_QUEUED + 20; index++) site.open('/slow', undefined, undefined, undefined, `i=${String(index)}`).catch((error: unknown) => refused.push(error))
    await tick(50)
    expect(refused).toHaveLength(20)
    expect(refused[0]).toMatchObject({ failure: 'unavailable', sourceFault: false })
    expect((refused[0] as Error).message).toContain('Fixture Protocol')
    expect(asked.filter((ask) => ask.call.fn === 'read')).toHaveLength(SPACE_CALLS_AT_ONCE)
  })

  it('asks as many reads for one page at once as the browser keeps connections to its host, which is what a page has asked for at once', async () => {
    const { answerer, asked } = harness(hangingReads)
    const site = await answerer.mount('fixproto', 'page', 'https://page.example', undefined, undefined)
    // Chromium keeps six connections to one host, so a page that is waiting on six slow files has asked for all six.
    for (let index = 0; index < 6; index++) site.open('/slow', undefined, undefined, undefined, `i=${String(index)}`).catch(() => {})
    await tick(50)
    expect(asked.filter((ask) => ask.call.fn === 'read')).toHaveLength(6)
  })

  it('asks a read only being kept for later after the reads a page waits on, and still once in FRONT_TURNS + 1 turns while both wait', async () => {
    const finish: Array<() => void> = []
    const answer = { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : new Promise((resolve) => { finish.push(() => { resolve(answer) }) })))
    const site = await answerer.mount('fixproto', 'page', 'https://page.example', undefined, undefined)
    const open = (query: string, behind = false): void => { site.open('/f', undefined, undefined, undefined, query, behind).catch(() => {}) }
    for (let index = 0; index < SPACE_CALLS_AT_ONCE; index++) open(`held${String(index)}`)
    open('later', true)
    for (let index = 0; index <= FRONT_TURNS; index++) open(`now${String(index)}`)
    await tick(20)
    const queries = (): string[] => asked.filter((ask) => ask.call.fn === 'read').map((ask) => (ask.call as { query: string }).query)
    expect(queries()).toHaveLength(SPACE_CALLS_AT_ONCE)
    for (let index = 0; index <= FRONT_TURNS + 1; index++) { finish.shift()?.(); await tick(5) }
    expect(queries().slice(SPACE_CALLS_AT_ONCE)).toEqual([...Array.from({ length: FRONT_TURNS }, (_, index) => `now${String(index)}`), 'later', `now${String(FRONT_TURNS)}`])
  })

  it('asks the row once for a file that two requests of one page ask for at once, and once for each of two pages, whose profile spaces share no read', async () => {
    const { answerer, asked } = harness(hangingReads)
    const reads = (): ProtocolAsk[] => asked.filter((ask) => ask.call.fn === 'read')
    const mine = await answerer.mount('fixproto', 'page', 'https://one.example', undefined, undefined)
    mine.open('/f').catch(() => {})
    mine.open('/f', undefined, undefined, undefined, '', true).catch(() => {})
    await tick(20)
    expect(reads()).toHaveLength(1)
    const other = await answerer.mount('fixproto', 'page', 'https://two.example', undefined, undefined)
    other.open('/f').catch(() => {})
    other.open('/f').catch(() => {})
    await tick(20)
    expect(reads()).toHaveLength(2)
    expect(new Set(reads().map((ask) => ask.partition)).size).toBe(2)
  })

  it('counts the time a call waits for its turn in its deadline: a call that waits it out is never asked, and one that is asked is told what is left', async () => {
    vi.useFakeTimers()
    const finish: Array<() => void> = []
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount'
      ? MOUNTED
      : new Promise((resolve) => { finish.push(() => { resolve({ status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }) }) })))
    const site = await answerer.mount('fixproto', 'hello', 'https://page.example', undefined, undefined)
    const outcomes: Array<'answered' | unknown> = []
    const opened = (index: number): void => { site.open('/f', undefined, undefined, undefined, `i=${String(index)}`).then(() => outcomes.push('answered'), (error: unknown) => outcomes.push(error)) }
    for (let index = 0; index < SPACE_CALLS_AT_ONCE + 2; index++) opened(index)
    await vi.advanceTimersByTimeAsync(10_000)
    finish.shift()?.()
    await vi.advanceTimersByTimeAsync(1)
    const reads = asked.filter((ask) => ask.call.fn === 'read')
    expect(reads).toHaveLength(SPACE_CALLS_AT_ONCE + 1)
    expect(reads[SPACE_CALLS_AT_ONCE]?.deadlineMs).toBeLessThanOrEqual(20_000)
    expect(reads[SPACE_CALLS_AT_ONCE]?.deadlineMs).toBeGreaterThan(19_000)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(outcomes).toHaveLength(2)
    expect(outcomes[0]).toBe('answered')
    expect(outcomes[1]).toMatchObject({ failure: 'unavailable', sourceFault: false })
    expect(asked.filter((ask) => ask.call.fn === 'read')).toHaveLength(SPACE_CALLS_AT_ONCE + 1)
  })

  it('tells a row another key for a site read through a tunnel than for the same site read directly, and the same key for the same route', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED))
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined)
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, 'direct')
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, 'nym')
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, 'nym')
    await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, 'socks5')
    const keys = asked.filter((ask) => ask.call.fn === 'mount').map((ask) => ask.partition)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).toBe(keys[3])
    expect(new Set(keys).size).toBe(3)
  })
})

describe('a load in a tunnel', () => {
  const READ_ANSWER = { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }

  it('names the tunnel on every call of it: the spelling, the mount and each read, so main asks the row\'s instance on it', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : READ_ANSWER))
    const site = await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, 'nym')
    await site.open('/a', undefined, undefined, undefined, '')
    expect(asked.map((ask) => [ask.call.fn, ask.route])).toEqual([['canonical', 'nym'], ['mount', 'nym'], ['read', 'nym']])
  })

  it('names the tunnel on a spelling asked for alone, and no tunnel for a load on the direct route, however it is written', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : READ_ANSWER))
    await answerer.canonical('fixproto', 'Hello', undefined, undefined, 'https://a.example', undefined, 'socks5')
    await answerer.canonical('fixproto', 'Hello', undefined, undefined, 'https://a.example')
    const site = await answerer.mount('fixproto', 'hello', 'https://a.example', undefined, undefined, undefined, 'direct')
    await site.open('/a', undefined, undefined, undefined, '')
    expect(asked.map((ask) => ask.route)).toEqual(['socks5', undefined, undefined, undefined, undefined])
    expect(asked.slice(1).every((ask) => !('route' in ask))).toBe(true)
  })
})

describe('a scheme held for one site\'s pages', () => {
  const HELD: SchemeClaim = { ...CLAIM, onlyFrom: 'fixa.eth' }
  const SCOPE = 'abcDEF_-123abcDEF_-123'

  it('hands the scope of the load to the row with every call of it: the spelling, the mount and each read', async () => {
    const { answerer, asked } = harness(canonicalThen((ask) => ask.call.fn === 'mount' ? MOUNTED : { status: 200, headers: [], size: 1, bytes: new Uint8Array([1]), end: true }), HELD)
    const site = await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, undefined, SCOPE)
    await site.open('/a', undefined, undefined, undefined, '')
    expect(asked.map((ask) => [ask.call.fn, ask.scope])).toEqual([['canonical', SCOPE], ['mount', SCOPE], ['read', SCOPE]])
    expect(await answerer.canonical('fixproto', 'Hello', undefined, SCOPE)).toBe('hello')
    expect(asked[asked.length - 1]?.scope).toBe(SCOPE)
  })

  it('says the scheme opens only from the site for a load in no scope, and asks no one', async () => {
    const { answerer, asked } = harness(canonicalThen(() => MOUNTED), HELD)
    await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined)).rejects.toBeInstanceOf(OpensOnlyFrom)
    await expect(answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ scheme: 'fixproto', site: 'fixa.eth' })
    expect(asked).toHaveLength(0)
  })

  it('says the same when main refuses the scope it was given, since the scope ended or was never one', async () => {
    const { answerer } = harness(() => new ProtocolCallFailed('denied', 'no'), HELD)
    await expect(answerer.mount('fixproto', 'hello', undefined, undefined, undefined, SCOPE)).rejects.toBeInstanceOf(OpensOnlyFrom)
    await expect(answerer.canonical('fixproto', 'hello', undefined, SCOPE)).rejects.toBeInstanceOf(OpensOnlyFrom)
  })

  it('hands the scope it was given even for a scheme no site holds, and says no integration is on when main refuses it, as before', async () => {
    const { answerer, asked } = harness(() => new ProtocolCallFailed('denied', 'no'))
    await expect(answerer.canonical('fixproto', 'hello', undefined, SCOPE)).rejects.toBeInstanceOf(NoIntegrationNow)
    expect(asked[0]?.scope).toBe(SCOPE)
  })
})

describe('an integration a site offered', () => {
  const OFFERED: SchemeClaim = { ...CLAIM, by: { ...CLAIM.by, name: 'Orivon', site: 'evil.example' } }

  it('is named from its site on every step and every word the browser says of it, and the browser\'s own row is not', async () => {
    const { answerer } = harness(canonicalThen(() => MOUNTED), OFFERED)
    const progress = new LoadProgress()
    await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, progress)
    expect(progress.snapshot().steps.map((step) => step.by)).toEqual(['Orivon from evil.example', 'Orivon from evil.example'])
    for (const [code, said] of [['timeout', 'did not answer in time'], ['unavailable', 'could not answer (unavailable)']] as const) {
      const { answerer: failing } = harness(() => new ProtocolCallFailed(code, code), OFFERED)
      await expect(failing.canonical('fixproto', 'hello')).rejects.toMatchObject({ message: `Orivon from evil.example ${said}` })
    }
    const refused = harness(() => ({ name: null, refusal: 'no' }), OFFERED)
    await expect(refused.answerer.canonical('fixproto', 'hello')).rejects.toMatchObject({ message: 'Orivon from evil.example refused fixproto://hello' })
    const carried = harness(canonicalThen(() => MOUNTED))
    const own = new LoadProgress()
    await carried.answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, own)
    expect(own.snapshot().steps.map((step) => step.by)).toEqual(['Fixture Protocol', 'Fixture Protocol'])
  })

  it('is named within the room a step has, the site whole and the name shortened', async () => {
    const { answerer } = harness(canonicalThen(() => MOUNTED), { ...OFFERED, by: { ...OFFERED.by, name: 'An integration with a long name of its own choosing' } })
    const progress = new LoadProgress()
    await answerer.mount('fixproto', 'hello', 'https://hello.fixproto.orivon', undefined, progress)
    const [first] = progress.snapshot().steps
    expect(first?.by).toHaveLength(48)
    expect(first?.by.endsWith(' from evil.example')).toBe(true)
  })
})
