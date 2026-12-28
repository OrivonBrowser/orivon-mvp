import { runInThisContext } from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CLOCK_GRACE_MS, HELIOS_FRAME, MAX_BROAD_LEAD_MS, MAX_LEAD_MS, clockLead, correctedNow, heliosClockLead, installHeliosClock, judgeClock, measureClockLead, operatorOf, pinGnosisClock, readClocks, resetHeliosClock, setHeliosClockLead, watchClockJumps } from '../clock.js'
import type { ClockReading } from '../clock.js'

afterEach(() => { resetHeliosClock() })

/** A server whose clock is `ahead` ms in front of the local one, answered instantly at local time `at`. */
const reading = (ahead: number, at = 1_800_000_000_000): ClockReading => ({ serverMs: Math.floor((at + ahead) / 1000) * 1000, sentAt: at, receivedAt: at })

describe('clockLead', () => {
  it('is the median of several servers, with the half second a Date header drops', () => {
    // 60 s behind: each server's header is truncated to the second, so half a second is added back.
    expect(clockLead([reading(60_000), reading(60_100), reading(59_900)])).toBeGreaterThan(59_000)
    expect(clockLead([reading(60_000), reading(60_100), reading(59_900)])).toBeLessThan(61_000)
  })

  it('is 0 for servers that agree the clock is right: measured, and not off', () => {
    expect(clockLead([reading(0), reading(300), reading(-200)])).toBe(0)
    expect(clockLead([reading(1_000), reading(-1_000)])).toBe(0)
  })

  it('is negative for servers that agree the clock is ahead of theirs', () => {
    const lead = clockLead([reading(-90_000), reading(-90_100), reading(-89_900)])
    expect(lead).toBeLessThan(-89_000)
    expect(lead).toBeGreaterThan(-91_000)
  })

  it('is nothing from fewer than two servers: one server is not a reference', () => {
    expect(clockLead([])).toBeUndefined()
    expect(clockLead([reading(60_000)])).toBeUndefined()
  })

  it('is nothing when the servers disagree with each other and no majority agrees', () => {
    expect(clockLead([reading(60_000), reading(5 * 60_000)])).toBeUndefined()
    expect(clockLead([reading(60_000), reading(5 * 60_000), reading(20 * 60_000)])).toBeUndefined()
  })

  it('leaves out a server that is off by itself while a majority agrees', () => {
    const lead = clockLead([reading(60_000), reading(60_300), reading(59_800), reading(3 * 3_600_000)])
    expect(lead).toBeGreaterThan(59_000)
    expect(lead).toBeLessThan(61_000)
  })

  it('needs a majority of all the servers, not of the ones that agree: two of four is not enough', () => {
    expect(clockLead([reading(60_000), reading(60_300), reading(5 * 60_000), reading(20 * 60_000)])).toBeUndefined()
  })

  it('counts the majority over the servers asked, not the ones that answered', () => {
    const agreeing = [reading(60_000), reading(60_300)]
    expect(clockLead(agreeing, 4)).toBeUndefined()
    expect(clockLead(agreeing, 3)).toBeGreaterThan(59_000)
    expect(clockLead([...agreeing, reading(59_800)], 4)).toBeGreaterThan(59_000)
  })

  it('is nothing for a lead no mistake in a clock would explain', () => {
    expect(clockLead([reading(MAX_LEAD_MS + 60_000), reading(MAX_LEAD_MS + 60_000)])).toBeUndefined()
    expect(clockLead([reading(-MAX_LEAD_MS - 60_000), reading(-MAX_LEAD_MS - 60_000)])).toBeUndefined()
    expect(clockLead([reading(14 * 3_600_000), reading(14 * 3_600_000)])).toBeGreaterThan(13 * 3_600_000)
    expect(clockLead([reading(-14 * 3_600_000), reading(-14 * 3_600_000)])).toBeLessThan(-13 * 3_600_000)
  })

  it('takes the middle of the round trip as the moment the server answered', () => {
    const slow: ClockReading = { serverMs: 1_800_000_060_000, sentAt: 1_800_000_000_000, receivedAt: 1_800_000_004_000 }
    expect(clockLead([slow, slow])).toBe(58_500)
  })
})

describe('measureClockLead', () => {
  const at = Date.now()
  const answering = (ahead: Record<string, number | 'no-header' | 'down'>) => async (url: string): Promise<Response> => {
    const origin = new URL(url).origin
    const how = ahead[origin]
    if (how === 'down' || how === undefined) throw new Error('no route')
    return new Response(null, how === 'no-header' ? {} : { headers: { date: new Date(Math.floor((at + how) / 1000) * 1000).toUTCString() } })
  }

  it('asks each origin once with OPTIONS, which is not redirected, and reads their Date headers', async () => {
    const asked: string[] = []
    const fetch = async (url: string, init?: RequestInit): Promise<Response> => { asked.push(`${init?.method ?? 'GET'} ${url}`); return await answering({ 'https://a.example': 30_000, 'https://b.example': 30_000 })(url) }
    const lead = await measureClockLead(['https://a.example/beacon', 'https://b.example', 'https://b.example/other'], fetch, () => at)
    expect(asked.sort()).toEqual(['OPTIONS https://a.example/', 'OPTIONS https://b.example/'])
    expect(lead).toMatchObject({ broad: false })
    expect(lead?.ms).toBeGreaterThan(29_000)
  })

  it('ignores a server that is down or sends no Date header, and needs a majority of those asked to answer', async () => {
    const some = answering({ 'https://a.example': 30_000, 'https://b.example': 'no-header', 'https://c.example': 'down', 'https://d.example': 30_000, 'https://e.example': 30_000 })
    expect(await measureClockLead(['https://a.example', 'https://b.example', 'https://d.example', 'https://e.example'], some, () => at)).toMatchObject({ broad: true })
    expect(await measureClockLead(['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example'], some, () => at)).toBeUndefined()
    expect(await measureClockLead(['https://a.example', 'https://b.example', 'https://c.example'], some, () => at)).toBeUndefined()
    expect(await measureClockLead(['https://a.example', 'https://c.example'], some, () => at)).toBeUndefined()
  })
})

describe('judgeClock: a lead past a day, and a silent half of the servers', () => {
  const DAY = 86_400_000
  const at = 1_800_000_000_000
  const by = (server: string, ahead: number): ClockReading => ({ ...reading(ahead, at), server })
  const three = (ahead: number): ClockReading[] => [by('a.one.example', ahead), by('two.example', ahead + 100), by('three.example', ahead - 100)]

  it.each([['behind', 2 * DAY], ['ahead', -2 * DAY], ['weeks behind', 40 * DAY]])('accepts a clock days %s on the word of three operators', (_name, off) => {
    const lead = judgeClock(three(off), 3)
    expect(lead?.broad).toBe(true)
    expect(Math.abs((lead?.ms ?? 0) - off)).toBeLessThan(1_000)
  })

  it('refuses it from two operators, however many their servers', () => {
    const two = [by('a.one.example', 2 * DAY), by('b.one.example', 2 * DAY), by('two.example', 2 * DAY)]
    expect(judgeClock(two, 3)).toBeUndefined()
    expect(judgeClock([by('one.example', 2 * DAY), by('two.example', 2 * DAY)], 2)).toBeUndefined()
  })

  it('refuses it while any server that answered differs', () => {
    expect(judgeClock([...three(2 * DAY), by('four.example', 0)], 4)).toBeUndefined()
  })

  it('refuses it from servers it cannot name, and past what any certificate allows', () => {
    expect(judgeClock([reading(2 * DAY), reading(2 * DAY), reading(2 * DAY)], 3)).toBeUndefined()
    expect(judgeClock(three(MAX_BROAD_LEAD_MS + DAY), 3)).toBeUndefined()
  })

  it('takes three agreeing operators of six servers asked, where half stayed silent', () => {
    expect(clockLead(three(-90_000), 6)).toBeLessThan(-89_000)
    expect(judgeClock(three(-90_000), 6)?.broad).toBe(true)
  })

  it('does not take three answers of six from two operators, or with one against them', () => {
    expect(clockLead([by('a.one.example', 90_000), by('b.one.example', 90_000), by('two.example', 90_000)], 6)).toBeUndefined()
    expect(clockLead([...three(90_000), by('four.example', 0)], 8)).toBeUndefined()
  })

  it('keeps the majority rule for a person\'s own servers, up to a day', () => {
    expect(judgeClock([by('10.0.0.1', 3_600_000), by('10.0.0.2', 3_600_000)], 2)).toMatchObject({ broad: false })
    expect(MAX_LEAD_MS).toBe(DAY)
  })

  it('knows one operator by its registrable domain, and an address by itself', () => {
    expect(operatorOf('ethereum-rpc.publicnode.com')).toBe(operatorOf('ethereum-beacon-api.publicnode.com'))
    expect(operatorOf('eth.rpc.blxrbdn.com')).toBe('blxrbdn.com')
    expect(operatorOf('127.0.0.1')).toBe('127.0.0.1')
  })
})

describe('correctedNow', () => {
  it('is this computer\'s time, with the lead added where one is lent', () => {
    installHeliosClock()
    expect(Math.abs(correctedNow() - Date.now())).toBeLessThan(1_000)
    setHeliosClockLead(2 * 86_400_000)
    expect(correctedNow() - Date.now()).toBeGreaterThan(2 * 86_400_000 - 1_000)
  })
})

describe('the clock lent to Helios', () => {
  /** A function that reads the time from a file path inside the Helios package, as its WebAssembly glue does. */
  const fromHelios = runInThisContext('(function __wbg_now () { return Date.now() })', { filename: '/app/node_modules/@a16z/helios/dist/lib.mjs' }) as () => number
  const fromGnosis = runInThisContext('(function __wbg_now () { return Date.now() })', { filename: 'data:text/javascript;name=orivon-helios-gnosis;base64,AAAA' }) as () => number
  const fromElsewhere = runInThisContext('(function certificateValidFrom () { return Date.now() })', { filename: '/app/out/main/verifier-host.js' }) as () => number

  it('is read by Helios and by nothing else in the process', () => {
    installHeliosClock()
    setHeliosClockLead(120_000)
    const before = Date.now()
    expect(fromHelios() - before).toBeGreaterThan(119_000)
    expect(fromHelios() - before).toBeLessThan(121_000)
    expect(Math.abs(fromElsewhere() - before)).toBeLessThan(1_000)
    expect(Math.abs(Date.now() - before)).toBeLessThan(1_000)
  })

  it('is read by Helios on Windows, where the path of its frame has backslashes', () => {
    const onWindows = runInThisContext('(function __wbg_now () { return Date.now() })', { filename: 'C:\\Users\\a\\AppData\\Local\\Programs\\Orivon\\resources\\app.asar\\node_modules\\@a16z\\helios\\dist\\lib.mjs' }) as () => number
    installHeliosClock()
    setHeliosClockLead(120_000)
    expect(onWindows() - Date.now()).toBeGreaterThan(119_000)
  })

  it('is read as Gnosis Chain\'s when the glue is served from the page\'s own folder named for the build', () => {
    const served = runInThisContext('(function __wbg_now () { return Date.now() })', { filename: 'https://helios.orivon.eth/orivon-helios-gnosis/index.js' }) as () => number
    installHeliosClock()
    setHeliosClockLead(-7_200_000, 'gnosis')
    expect(served() - Date.now()).toBeLessThan(-7_100_000)
    setHeliosClockLead(0, 'gnosis')
  })

  it('changes nothing while no lead is set', () => {
    installHeliosClock()
    expect(Math.abs(fromHelios() - Date.now())).toBeLessThan(1_000)
  })

  it('is installed once, and again if something replaced Date.now', () => {
    const untouched = Date.now
    installHeliosClock()
    const first = Date.now
    installHeliosClock()
    expect(Date.now).toBe(first)
    const replaced = (): number => 5
    Date.now = replaced
    try {
      installHeliosClock()
      expect(Date.now).not.toBe(replaced)
      setHeliosClockLead(1_000_000)
      expect(fromHelios()).toBe(5 + 1_000_000)
      expect(fromElsewhere()).toBe(5)
    } finally {
      resetHeliosClock()
      Date.now = untouched
    }
  })

  it('is put back by the reset', () => {
    const real = Date.now
    installHeliosClock()
    resetHeliosClock()
    expect(Date.now).toBe(real)
  })

  it('is read by Helios as time that is earlier, when the lead is negative', () => {
    installHeliosClock()
    setHeliosClockLead(-90_000)
    const before = Date.now()
    expect(before - fromHelios()).toBeGreaterThan(89_000)
    expect(before - fromHelios()).toBeLessThan(91_000)
    expect(Math.abs(fromElsewhere() - before)).toBeLessThan(1_000)
    expect(Math.abs(Date.now() - before)).toBeLessThan(1_000)
  })

  it('stands still at the instant it is pinned to, for the Gnosis build alone, whatever lead is set', () => {
    installHeliosClock()
    setHeliosClockLead(120_000)
    pinGnosisClock(1_700_000_000_000)
    expect(fromGnosis()).toBe(1_700_000_000_000)
    expect(fromGnosis()).toBe(1_700_000_000_000)
    expect(fromHelios() - Date.now()).toBeGreaterThan(119_000)
    const before = Date.now()
    expect(Math.abs(fromElsewhere() - before)).toBeLessThan(1_000)
    expect(Math.abs(Date.now() - before)).toBeLessThan(1_000)
  })

  it('is read by Helios as the true time again once the pin is taken back, and by the reset', () => {
    installHeliosClock()
    pinGnosisClock(1_700_000_000_000)
    pinGnosisClock(undefined)
    expect(Math.abs(fromGnosis() - Date.now())).toBeLessThan(1_000)
    pinGnosisClock(1_700_000_000_000)
    resetHeliosClock()
    installHeliosClock()
    expect(Math.abs(fromGnosis() - Date.now())).toBeLessThan(1_000)
  })

  it('keeps one lead for each chain: a Gnosis measurement leaves what Ethereum\'s Helios reads at the true time, and the reverse', () => {
    installHeliosClock()
    setHeliosClockLead(-7_200_000, 'gnosis')
    expect(heliosClockLead('gnosis')).toBe(-7_200_000)
    expect(heliosClockLead()).toBe(0)
    const before = Date.now()
    expect(Math.abs(fromHelios() - before)).toBeLessThan(1_000)
    expect(before - fromGnosis()).toBeGreaterThan(7_199_000)
    expect(before - fromGnosis()).toBeLessThan(7_201_000)
    setHeliosClockLead(90_000)
    expect(fromHelios() - before).toBeGreaterThan(89_000)
    expect(fromHelios() - before).toBeLessThan(91_000)
    expect(before - fromGnosis()).toBeGreaterThan(7_199_000)
    setHeliosClockLead(0, 'gnosis')
    expect(Math.abs(fromGnosis() - before)).toBeLessThan(1_000)
    expect(fromHelios() - before).toBeGreaterThan(89_000)
  })

  it('lends one lead to Ethereum and its test networks, whose clients are the same build and carry the same frames', () => {
    installHeliosClock()
    setHeliosClockLead(60_000, 'sepolia')
    expect(heliosClockLead('mainnet')).toBe(60_000)
    expect(heliosClockLead('hoodi')).toBe(60_000)
    expect(heliosClockLead('gnosis')).toBe(0)
    expect(fromHelios() - Date.now()).toBeGreaterThan(59_000)
    expect(Math.abs(fromGnosis() - Date.now())).toBeLessThan(1_000)
  })

  it('takes both chains\' leads back with the reset', () => {
    installHeliosClock()
    setHeliosClockLead(60_000)
    setHeliosClockLead(-60_000, 'gnosis')
    resetHeliosClock()
    expect(heliosClockLead()).toBe(0)
    expect(heliosClockLead('gnosis')).toBe(0)
  })

  it('keeps a lead of either sign, refuses one that is not a number, and caps one that is too large', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 0]) { setHeliosClockLead(bad); expect(heliosClockLead()).toBe(0) }
    setHeliosClockLead(-90_000)
    expect(heliosClockLead()).toBe(-90_000)
    setHeliosClockLead(MAX_BROAD_LEAD_MS * 3)
    expect(heliosClockLead()).toBe(MAX_BROAD_LEAD_MS)
    setHeliosClockLead(-MAX_BROAD_LEAD_MS * 3)
    expect(heliosClockLead()).toBe(-MAX_BROAD_LEAD_MS)
  })
})

describe('HELIOS_FRAME', () => {
  it.each([
    '    at __wbg_now (/home/u/orivon/node_modules/@a16z/helios/dist/lib.mjs:1340:12)',
    '    at __wbg_now (C:\\orivon\\node_modules\\@a16z\\helios\\dist\\lib.mjs:1340:12)',
    // The page script the browser serves, one file: the glue's import keeps its name in the frame.
    '    at I.wbg.__wbg_now_807e54c39636c349 (https://helios.orivon.eth/helios.js:1:80)'
  ])('takes Helios\'s own frame: %s', (frame) => {
    expect(HELIOS_FRAME.test(frame)).toBe(true)
  })

  it.each([
    '    at now (/opt/Orivon/resources/app.asar/out/main/verifier-host.js:10:5)',
    '    at __wbg_now (/opt/Orivon/resources/app.asar/out/main/chunks/lib-CQeWAfuu.js:1340:12)',
    '    at Date.now (https://helios.orivon.eth/helios.js:1:80)',
    '    at now (/opt/Orivon/resources/app.asar/out/main/chunks/index-BdwBrm6N.js:2:1)'
  ])('leaves every other frame the true time: %s', (frame) => {
    expect(HELIOS_FRAME.test(frame)).toBe(false)
  })
})

describe('watchClockJumps', () => {
  it('is 0 on the first call and while the clocks move together', () => {
    const clockJump = watchClockJumps()
    expect(clockJump()).toBe(0)
    expect(clockJump()).toBe(0)
  })

  it('is positive when the system clock is set forward by more than a few seconds, once', () => {
    installHeliosClock()
    const clockJump = watchClockJumps()
    expect(clockJump()).toBe(0)
    const real = Date.now
    try {
      Date.now = () => real() + 60_000
      installHeliosClock()
      expect(clockJump()).toBeGreaterThan(55_000)
      expect(clockJump()).toBe(0)
    } finally {
      resetHeliosClock()
      Date.now = real
    }
  })

  it('tells each watch of a jump, however many there are', () => {
    installHeliosClock()
    const first = watchClockJumps()
    const second = watchClockJumps()
    const real = Date.now
    try {
      Date.now = () => real() - 60_000
      installHeliosClock()
      expect(first()).toBeLessThan(-55_000)
      expect(second()).toBeLessThan(-55_000)
      expect(first()).toBe(0)
    } finally {
      resetHeliosClock()
      Date.now = real
    }
  })

  it('is negative when the system clock is set back', () => {
    installHeliosClock()
    const clockJump = watchClockJumps()
    expect(clockJump()).toBe(0)
    const real = Date.now
    try {
      Date.now = () => real() - 60_000
      installHeliosClock()
      expect(clockJump()).toBeLessThan(-55_000)
      expect(clockJump()).toBe(0)
    } finally {
      resetHeliosClock()
      Date.now = real
    }
  })
})

describe('readClocks with a server that says nothing', () => {
  const answer = (): Response => new Response(null, { headers: { date: new Date().toUTCString() } })

  it('leaves it out a grace after most have answered, and still counts it as asked', async () => {
    vi.useFakeTimers()
    try {
      const reading = readClocks(['https://a.example', 'https://b.example', 'https://c.example'], async (url) => url.startsWith('https://c.') ? await new Promise<Response>(() => {}) : answer())
      await vi.advanceTimersByTimeAsync(CLOCK_GRACE_MS)
      const { readings, asked } = await reading
      expect([readings.length, asked]).toEqual([2, 3])
    } finally {
      vi.useRealTimers()
    }
  })
})
