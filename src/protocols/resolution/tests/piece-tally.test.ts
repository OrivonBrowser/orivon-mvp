import { describe, expect, it } from 'vitest'
import { PieceTally, REPORT_INTERVAL_MS, hostOf } from '../piece-tally.js'

const BLOCKS = { one: 'block', many: 'blocks' } as const

function tallyOn (sourceOf: (answeredBy: string | undefined) => string = () => 'a.gateway') {
  let clock = 0
  const lines: string[] = []
  const tally = new PieceTally((line) => { lines.push(line) }, BLOCKS, sourceOf, () => clock)
  return { tally, lines, advance: (ms: number) => { clock += ms } }
}

describe('PieceTally', () => {
  it('says the first piece at once, in the singular', () => {
    const { tally, lines } = tallyOn()
    tally.add(512)
    expect(lines).toEqual(['a.gateway: 512 B, 1 block checked'])
  })

  it('holds what comes inside the interval back, and says it when the interval has passed', () => {
    const { tally, lines, advance } = tallyOn()
    tally.add(1024)
    advance(REPORT_INTERVAL_MS - 1)
    tally.add(1024)
    tally.add(1024)
    expect(lines).toHaveLength(1)
    advance(1)
    tally.add(1024)
    expect(lines.at(-1)).toBe('a.gateway: 4 KB, 4 blocks checked')
    expect(lines).toHaveLength(2)
  })

  it('says what was held back when asked to flush, once', () => {
    const { tally, lines } = tallyOn()
    tally.add(100)
    tally.add(100)
    tally.flush()
    tally.flush()
    expect(lines).toEqual(['a.gateway: 100 B, 1 block checked', 'a.gateway: 200 B, 2 blocks checked'])
  })

  it('says nothing more when nothing was checked since its last line', () => {
    const { tally, lines, advance } = tallyOn()
    tally.add(0)
    advance(1000)
    tally.flush()
    tally.flush()
    expect(lines).toHaveLength(1)
  })

  it('names the source that sent the last piece, by the address it was given', () => {
    const { tally, lines, advance } = tallyOn((answered) => answered === undefined ? 'public gateways' : hostOf(answered) ?? 'public gateways')
    tally.add(1)
    tally.answeredBy('https://b.gateway/ipfs/bafy?token=secret')
    advance(1000)
    tally.add(1)
    expect(lines).toEqual(['public gateways: 1 B, 1 block checked', 'b.gateway: 2 B, 2 blocks checked'])
  })

  it('cuts a long source name so the count at the end of the line stays', () => {
    const { tally, lines } = tallyOn(() => 'x'.repeat(200))
    tally.add(1)
    expect(lines[0]).toMatch(/^x+\.\.\.: 1 B, 1 block checked$/)
    expect(lines[0]!.length).toBeLessThan(80)
  })
})

describe('PieceTally with a known total', () => {
  function plannedOn (total: number) {
    let clock = 0
    const lines: Array<{ readonly line: string, readonly fraction: number | undefined }> = []
    const tally = new PieceTally((line, fraction) => { lines.push({ line, fraction }) }, BLOCKS, () => 'a.gateway', () => clock)
    tally.plan(total)
    return { tally, lines, advance: (ms: number) => { clock += ms } }
  }

  it('says how many of the total were checked, with the fraction done', () => {
    const { tally, lines, advance } = plannedOn(4)
    tally.add(1024)
    advance(REPORT_INTERVAL_MS)
    tally.add(1024)
    expect(lines).toEqual([
      { line: 'a.gateway: 1 KB, 1 of 4 blocks checked', fraction: 0.25 },
      { line: 'a.gateway: 2 KB, 2 of 4 blocks checked', fraction: 0.5 }
    ])
  })

  it('says a total of one in the singular, and never a fraction past 1', () => {
    const { tally, lines } = plannedOn(1)
    tally.add(10)
    tally.add(10)
    tally.flush()
    expect(lines.map((each) => each.line)).toEqual(['a.gateway: 10 B, 1 of 1 block checked', 'a.gateway: 20 B, 2 of 1 block checked'])
    expect(lines.every((each) => each.fraction === 1)).toBe(true)
  })

  it('says what was done to the pieces in the noun it is given', () => {
    const lines: string[] = []
    const tally = new PieceTally((line) => { lines.push(line) }, { ...BLOCKS, done: 'read' }, () => 'a.gateway', () => 0)
    tally.plan(3)
    tally.add(10)
    expect(lines).toEqual(['a.gateway: 10 B, 1 of 3 blocks read'])
  })

  it('says no fraction when no total was planned', () => {
    const { tally, lines } = tallyOn()
    tally.add(1)
    expect(lines).toEqual(['a.gateway: 1 B, 1 block checked'])
  })
})

describe('hostOf', () => {
  it('keeps the host and port and nothing after or before them', () => {
    expect(hostOf('https://user:pass@gw.example:8443/ipfs/x?token=1#f')).toBe('gw.example:8443')
    expect(hostOf('http://127.0.0.1:5001')).toBe('127.0.0.1:5001')
  })

  it('is undefined for text that is not an address', () => {
    expect(hostOf('not an address')).toBeUndefined()
    expect(hostOf('')).toBeUndefined()
  })
})
