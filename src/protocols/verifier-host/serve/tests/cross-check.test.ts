import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { GatheredFile, MountedSite } from '../../../resolution/providers.js'
import { setMode } from '../../../resolution/load-order.js'
import type { LoadRow } from '../../../resolution/load-order.js'
import { MAX_CROSS_CHECK_DIFFERED, MAX_CROSS_CHECK_PATH, MAX_CROSS_CHECKS, MAX_SOURCE_MESSAGE } from '../../protocol.js'
import { CrossCheck, MAX_CONCURRENT_COMPARES, SECOND_SOURCE_RETRY_MS, secondCandidateOf } from '../cross-check.js'
import { MAX_BUFFERED_BYTES } from '../buffer-budget.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

/** The row of the Swarm package, an installed-style row; a profile that holds it has it On after the IPFS package's node row. */
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
const WITH_SWARM: readonly LoadRow[] = DEFAULT_WITH_IPFS.flatMap((row) => row.id === NODE_ROW_ID ? [row, { id: SWARM_ROW, mode: 'on' as const }] : [row])

const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex')
const record = (cid: string): NameRecord => ({ type: 'contenthash', pointer: ipfsContent(cid), provenance: { via: 'fixture' } })

async function* bodyOf (...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield part
}

const fileOf = (text: string): GatheredFile => ({ servedPath: '/x', size: text.length, body: bodyOf(new TextEncoder().encode(text)) })

/** A second source holding `files` by path, counting what it was asked. */
function second (files: Record<string, string>, extra: Partial<MountedSite> = {}) {
  const asked: string[] = []
  const site: MountedSite = {
    gatherer: 'second',
    root: undefined,
    pointers: [],
    ddoc: () => ({ status: 'met', refusals: [] }),
    open: async (path) => {
      asked.push(path)
      const text = files[path]
      if (text === undefined) throw new ResolutionError('not-found', `${path} is not in the second source`)
      return fileOf(text)
    },
    ...extra
  }
  const mounts = { n: 0 }
  const source = { row: SWARM_ROW, mount: async () => { mounts.n++; return site } }
  return { source, asked, mounts }
}

/** Lets the background compares the check started run to their end. */
const settled = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)) }

const TIMEOUT = (): number => 5_000

describe('secondCandidateOf', () => {
  const ipfs = record('bafkqaaa')
  const candidates = [
    { row: NODE_ROW_ID, record: ipfs },
    { row: GATEWAYS_ROW_ID, record: ipfs },
    { row: SWARM_ROW, record: record('bafkqaab') }
  ]

  it('takes the next candidate after the row that served the page, on a different row the order has On', () => {
    expect(secondCandidateOf(NODE_ROW_ID, candidates, setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on'))?.row).toBe(GATEWAYS_ROW_ID)
  })

  it('never takes a row left on Ask, so a source the person has not said yes to is not asked for a byte', () => {
    expect(DEFAULT_WITH_IPFS.find((row) => row.id === GATEWAYS_ROW_ID)?.mode).toBe('ask')
    expect(secondCandidateOf(NODE_ROW_ID, candidates, WITH_SWARM)?.row).toBe(SWARM_ROW)
    expect(secondCandidateOf(NODE_ROW_ID, candidates, setMode(WITH_SWARM, SWARM_ROW, 'ask'))).toBeUndefined()
  })

  it('never takes a row that is Off, nor the row that served the page', () => {
    const order = setMode(setMode(WITH_SWARM, SWARM_ROW, 'off'), GATEWAYS_ROW_ID, 'off')
    expect(secondCandidateOf(NODE_ROW_ID, [...candidates, { row: NODE_ROW_ID, record: record('bafkqaac') }], order)).toBeUndefined()
  })

  it('looks only after the row that served, so a row tried before it and failed is not the second source', () => {
    const order = setMode(WITH_SWARM, GATEWAYS_ROW_ID, 'on')
    expect(secondCandidateOf(SWARM_ROW, candidates, order)).toBeUndefined()
    expect(secondCandidateOf(GATEWAYS_ROW_ID, candidates, order)?.row).toBe(SWARM_ROW)
  })

  it('has none when the site has one candidate', () => {
    expect(secondCandidateOf(NODE_ROW_ID, candidates.slice(0, 1), DEFAULT_WITH_IPFS)).toBeUndefined()
  })

  it('chooses among the rows the order holds whatever installed rows stand in it, which no candidate is made from', () => {
    const installed = [{ id: 'https://site.example#mine', mode: 'on' as const }]
    const order = [...installed, ...WITH_SWARM, ...installed.map((row) => ({ ...row, id: `${row.id}-after` }))]
    expect(secondCandidateOf(NODE_ROW_ID, candidates, order)?.row).toBe(SWARM_ROW)
    expect(secondCandidateOf(NODE_ROW_ID, candidates, setMode(order, SWARM_ROW, 'off'))).toBeUndefined()
  })
})

describe('CrossCheck', () => {
  it('counts a file whose bytes are the same in both sources, and reads nothing before the first file', async () => {
    const { source, mounts } = second({ '/app.js': 'console.log(1)' })
    const check = new CrossCheck(source, TIMEOUT)
    expect(mounts.n).toBe(0)
    expect(check.report()).toEqual({ with: SWARM_ROW, compared: 0, differed: [] })
    check.compare('/app.js', digestOf('console.log(1)'))
    await settled()
    expect(mounts.n).toBe(1)
    expect(check.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [] })
  })

  it('records the path of a file whose bytes differ, and goes on comparing the next', async () => {
    const { source } = second({ '/app.js': 'evil()', '/style.css': 'body{}' })
    const check = new CrossCheck(source, TIMEOUT)
    check.compare('/app.js', digestOf('console.log(1)'))
    check.compare('/style.css', digestOf('body{}'))
    await settled()
    expect(check.report()).toEqual({ with: SWARM_ROW, compared: 2, differed: [{ path: '/app.js' }] })
  })

  it('hashes a body that arrives in several chunks as one file', async () => {
    const parts = [new TextEncoder().encode('hel'), new TextEncoder().encode('lo')]
    const { source } = second({}, { open: async () => ({ servedPath: '/x', size: 5, body: bodyOf(...parts) }) })
    const check = new CrossCheck(source, TIMEOUT)
    check.compare('/a', digestOf('hello'))
    await settled()
    expect(check.report().differed).toEqual([])
    expect(check.report().compared).toBe(1)
  })

  it('compares a path once however often it is asked for', async () => {
    const { source, asked } = second({ '/app.js': 'x' })
    const check = new CrossCheck(source, TIMEOUT)
    for (let i = 0; i < 5; i++) check.compare('/app.js', digestOf('x'))
    await settled()
    check.compare('/app.js', digestOf('x'))
    await settled()
    expect(asked).toEqual(['/app.js'])
    expect(check.report().compared).toBe(1)
  })

  it('opens the same path on the second source, whole: never a range', async () => {
    const calls: unknown[][] = []
    const { source } = second({}, { open: async (...args) => { calls.push(args); return fileOf('x') } })
    const check = new CrossCheck(source, TIMEOUT)
    check.compare('/a/b.js', digestOf('x'))
    await settled()
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[0]).toBe('/a/b.js')
    expect(calls[0]?.[1]).toBeUndefined()
  })

  describe('which files it wants sent whole', () => {
    it('wants a file until it has been handed in, and no more after', async () => {
      const { source } = second({ '/a.js': 'a' })
      const check = new CrossCheck(source, TIMEOUT)
      expect(check.wants('/a.js')).toBe(true)
      check.compare('/a.js', digestOf('a'))
      expect(check.wants('/a.js')).toBe(false)
      await settled()
      expect(check.wants('/a.js')).toBe(false)
      expect(check.wants('/b.js')).toBe(true)
    })

    it('stops wanting a file that was passed over, and a path it would not keep', () => {
      const { source } = second({})
      const check = new CrossCheck(source, TIMEOUT)
      check.passOver('/huge.bin')
      expect(check.wants('/huge.bin')).toBe(false)
      expect(check.wants(`/${'a'.repeat(MAX_CROSS_CHECK_PATH)}`)).toBe(false)
    })

    it('wants nothing without a second source, or once it has taken all it can', () => {
      expect(new CrossCheck(undefined, TIMEOUT).wants('/a.js')).toBe(false)
      const { source } = second({})
      const full = new CrossCheck(source, TIMEOUT)
      for (let i = 0; i < MAX_CROSS_CHECKS; i++) full.compare(`/f${String(i)}`, digestOf('x'))
      expect(full.wants('/another.js')).toBe(false)
    })

    it('wants nothing while the second source that failed to mount waits to be asked again, and a file again after', async () => {
      const clock = { now: 1_000 }
      const mount = async (): Promise<MountedSite> => { throw new ResolutionError('unavailable', 'down') }
      const check = new CrossCheck({ row: SWARM_ROW, mount }, TIMEOUT, () => clock.now)
      check.compare('/a.js', digestOf('a'))
      await settled()
      expect(check.wants('/a.js')).toBe(false)
      clock.now += SECOND_SOURCE_RETRY_MS + 1
      expect(check.wants('/a.js')).toBe(true)
    })
  })

  describe('without a second source', () => {
    it('says so in its report and never reads anything', async () => {
      const check = new CrossCheck(undefined, TIMEOUT)
      check.compare('/app.js', digestOf('x'))
      await settled()
      expect(check.report()).toEqual({ compared: 0, differed: [] })
      expect('with' in check.report()).toBe(false)
    })
  })

  describe('its caps', () => {
    it(`runs at most ${String(MAX_CONCURRENT_COMPARES)} comparisons at once`, async () => {
      let running = 0
      let most = 0
      const open = async (): Promise<GatheredFile> => {
        running++
        most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        return fileOf('x')
      }
      const { source } = second({}, { open })
      const check = new CrossCheck(source, TIMEOUT)
      for (let i = 0; i < 10; i++) check.compare(`/f${String(i)}`, digestOf('x'))
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(most).toBe(MAX_CONCURRENT_COMPARES)
      expect(check.report().compared).toBe(10)
    })

    it(`compares at most ${String(MAX_CROSS_CHECKS)} files of one mount`, async () => {
      const opened = { n: 0 }
      const { source } = second({}, { open: async () => { opened.n++; return fileOf('x') } })
      const check = new CrossCheck(source, TIMEOUT)
      for (let i = 0; i < MAX_CROSS_CHECKS + 50; i++) check.compare(`/f${String(i)}`, digestOf('x'))
      for (let i = 0; i < 50 && check.report().compared < MAX_CROSS_CHECKS; i++) await settled()
      await settled()
      expect(check.report().compared).toBe(MAX_CROSS_CHECKS)
      expect(opened.n).toBe(MAX_CROSS_CHECKS)
    })

    it('does not compare a path longer than it keeps', async () => {
      const { source, asked } = second({})
      const check = new CrossCheck(source, TIMEOUT)
      check.compare(`/${'a'.repeat(MAX_CROSS_CHECK_PATH)}`, digestOf('x'))
      await settled()
      expect(asked).toEqual([])
      expect(check.report().compared).toBe(0)
    })

    it(`names at most ${String(MAX_CROSS_CHECK_DIFFERED)} paths that differ`, async () => {
      const { source } = second({}, { open: async () => fileOf('other') })
      const check = new CrossCheck(source, TIMEOUT)
      for (let i = 0; i < MAX_CROSS_CHECK_DIFFERED + 5; i++) check.compare(`/f${String(i)}`, digestOf('x'))
      for (let i = 0; i < 10; i++) await settled()
      expect(check.report().differed).toHaveLength(MAX_CROSS_CHECK_DIFFERED)
      expect(check.report().compared).toBe(MAX_CROSS_CHECK_DIFFERED + 5)
    })

    it('records as different a second-source file that is a listing or past the size a page is sent whole', async () => {
      const listing = second({}, { open: async () => ({ servedPath: '/d/', size: 3, listing: true as const, body: bodyOf(new Uint8Array(3)) }) })
      const big = second({}, { open: async () => ({ servedPath: '/big', size: MAX_BUFFERED_BYTES + 1, body: bodyOf(new Uint8Array(1)) }) })
      const lying = second({}, { open: async () => ({ servedPath: '/lie', size: 1, body: bodyOf(new Uint8Array(MAX_BUFFERED_BYTES), new Uint8Array(1)) }) })
      for (const { source } of [listing, big, lying]) {
        const check = new CrossCheck(source, TIMEOUT)
        check.compare('/x', digestOf('x'))
        for (let i = 0; i < 5; i++) await settled()
        expect(check.report().compared).toBe(1)
        expect(check.report().differed).toEqual([{ path: '/x' }])
      }
    })
  })

  describe('a failure in the background', () => {
    it('is recorded and never thrown to the caller', async () => {
      const mount = async (): Promise<MountedSite> => { throw new ResolutionError('unavailable', 'no node answered') }
      const check = new CrossCheck({ row: SWARM_ROW, mount }, TIMEOUT)
      expect(() => { check.compare('/app.js', digestOf('x')) }).not.toThrow()
      await settled()
      expect(check.report().failed).toBe('it did not load (no node answered)')
      expect(check.report().compared).toBe(0)
    })

    it('mounts a failing second source once for files handed in together', async () => {
      const mounts = { n: 0 }
      const mount = async (): Promise<MountedSite> => { mounts.n++; throw new ResolutionError('unavailable', 'down') }
      const check = new CrossCheck({ row: SWARM_ROW, mount }, TIMEOUT)
      for (let i = 0; i < 20; i++) check.compare(`/f${String(i)}`, digestOf('x'))
      for (let i = 0; i < 10; i++) await settled()
      expect(mounts.n).toBe(1)
    })

    it('records a file the second source does not have, and goes on with the rest', async () => {
      const { source } = second({ '/b.js': 'b' })
      const check = new CrossCheck(source, TIMEOUT)
      check.compare('/a.js', digestOf('a'))
      check.compare('/b.js', digestOf('b'))
      await settled()
      expect(check.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [], failed: 'it has no /a.js' })
    })

    it('keeps a reason within what main accepts from the host', async () => {
      const mount = async (): Promise<MountedSite> => { throw new Error('x'.repeat(MAX_SOURCE_MESSAGE * 3)) }
      const check = new CrossCheck({ row: SWARM_ROW, mount }, TIMEOUT)
      check.compare('/a', digestOf('x'))
      await settled()
      expect((check.report().failed ?? '').length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
    })

    it('does not ask a second source that failed to mount again until the retry delay has passed, and then does', async () => {
      const clock = { now: 1_000 }
      const mounts = { n: 0, up: false }
      const mount = async (): Promise<MountedSite> => {
        mounts.n++
        if (!mounts.up) throw new ResolutionError('unavailable', 'down')
        return second({ '/a.js': 'a' }).source.mount()
      }
      const check = new CrossCheck({ row: SWARM_ROW, mount }, TIMEOUT, () => clock.now)
      check.compare('/a.js', digestOf('a'))
      await settled()
      expect(mounts.n).toBe(1)
      check.compare('/a.js', digestOf('a'))
      check.compare('/b.js', digestOf('b'))
      await settled()
      expect(mounts.n).toBe(1)
      expect(check.report().failed).toBe('it did not load (down)')

      clock.now += SECOND_SOURCE_RETRY_MS + 1
      mounts.up = true
      check.compare('/a.js', digestOf('a'))
      await settled()
      expect(mounts.n).toBe(2)
      expect(check.report()).toEqual({ with: SWARM_ROW, compared: 1, differed: [] })
    })

    it('gives up on a second source that does not answer in time', async () => {
      const mount = async (signal: AbortSignal): Promise<MountedSite> => await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(signal.reason) }) })
      const check = new CrossCheck({ row: SWARM_ROW, mount }, () => 20)
      check.compare('/a.js', digestOf('a'))
      await new Promise((resolve) => setTimeout(resolve, 80))
      expect(check.report().failed).toBe('it did not load in time')
    })
  })
})
