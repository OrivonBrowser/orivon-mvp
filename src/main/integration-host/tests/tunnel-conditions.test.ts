import { describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../../contracts/index.js'
import { STRIKE_LIMIT, STRIKE_WINDOW_MS } from '../../../integrations/strikes.js'
import { unpackedOrigin } from '../../../integrations/unpacked-origin.js'
import { createTunnelConditions, destinationKindOf } from '../tunnel-conditions.js'

const TUNNEL = 'integration:https://tunnel.example#relay'
/** The tunnel of a folder the person loaded for testing: the one kind of tunnel whose code's own text a line of the log carries. */
const FOLDER = integrationPrincipal(unpackedOrigin('relay-site-0a1b2c3d'), 'relay') ?? ''

/** What the bridge rejects with for a stream the document would not open: `unreachable`, carrying what the document said. */
const refusedBy = (failure: OrivonErrorCode | undefined, detail?: string): Error => Object.assign(fail('unreachable', 'the tunnel could not open the connection'), { refusal: { failure, detail } })

function rig (privateSession = false) {
  let time = 1_000_000
  const lines: string[] = []
  const conditions = createTunnelConditions({ now: () => time, log: (line) => { lines.push(line) }, ...(privateSession ? { privateSession } : {}) })
  const open = async (principal: string, error: Error | null, requested = 'example.com'): Promise<'carried' | Error> => {
    try {
      await conditions.watch(principal, requested, async () => { if (error !== null) throw error; return 'stream' })
      return 'carried'
    } catch (caught) {
      return caught as Error
    }
  }
  return { conditions, lines, open, advance: (ms: number) => { time += ms } }
}

describe('the kind of a destination', () => {
  it('names this computer, a local network and a reserved address, and no more of a name or a public address', () => {
    expect(destinationKindOf('127.0.0.1')).toBe('this computer')
    expect(destinationKindOf('[::1]')).toBe('this computer')
    expect(destinationKindOf('0.0.0.0')).toBe('this computer')
    expect(destinationKindOf('localhost')).toBe('this computer')
    expect(destinationKindOf('app.localhost')).toBe('this computer')
    expect(destinationKindOf('192.168.1.20')).toBe('a local network')
    expect(destinationKindOf('10.0.0.5')).toBe('a local network')
    expect(destinationKindOf('169.254.169.254')).toBe('a local network')
    expect(destinationKindOf('fe80::1')).toBe('a local network')
    expect(destinationKindOf('224.0.0.1')).toBe('a reserved address')
    expect(destinationKindOf('93.184.216.34')).toBe('a public address')
    expect(destinationKindOf('example.com')).toBe('a name')
    expect(destinationKindOf('router.home')).toBe('a name')
  })
})

describe('a tunnel whose connections are refused', () => {
  it('is not failing after one or two refusals, and failing on the third, with the reason the code gave', async () => {
    const { conditions, open } = rig()
    await open(TUNNEL, refusedBy('unavailable', 'the exit is full'))
    await open(TUNNEL, refusedBy('unavailable', 'the exit is full'))
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
    await open(TUNNEL, refusedBy('unavailable', 'the exit is full'))
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ status: 'failing', strikes: STRIKE_LIMIT, reason: 'the tunnel\'s code refused a connection (unavailable): "the exit is full"' })
  })

  it('counts nothing for a name the far end says does not exist, or a destination it says refused or never answered', async () => {
    const { conditions, open, lines } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) { await open(TUNNEL, refusedBy('notFound', 'no such name')); await open(TUNNEL, refusedBy('reset', 'refused')) }
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
    expect(lines, 'each of the two is still said').toHaveLength(2)
  })

  it('clears at the first connection that is carried, so one that works in between is never failing', async () => {
    const { conditions, open } = rig()
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(await open(TUNNEL, null)).toBe('carried')
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ status: 'failing' })
    expect(await open(TUNNEL, null)).toBe('carried')
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
  })

  it('stops failing when the refusals are ten minutes old, as the strikes of any other call do', async () => {
    const { conditions, open, advance } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ status: 'failing' })
    advance(STRIKE_WINDOW_MS + 1)
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
  })

  it('keeps each tunnel apart', async () => {
    const { conditions, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(conditions.conditionOf('integration:https://other.example#relay')).toBeUndefined()
  })

  it('counts a thrown error as the code failing, and keeps its words for the pages and the log of a folder loaded for testing alone', async () => {
    const { conditions, lines, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(FOLDER, refusedBy(undefined, 'TypeError: x is not a function'))
    expect(conditions.conditionOf(FOLDER)).toMatchObject({ reason: 'the tunnel\'s code failed; the code said: "TypeError: x is not a function"' })
    expect(lines[0]).toBe(`[integration-host] ${FOLDER} tunnel connection to a name failed (unreachable): the tunnel's code failed; the code said: "TypeError: x is not a function"`)
  })

  it('says only that the code failed, on the pages of any other tunnel, whatever the error it threw said', async () => {
    const lookalikes = [TUNNEL, integrationPrincipal('https://my-bank-secrets.unpacked.invalid', 'relay') ?? '', integrationPrincipal('http://relay-site-0a1b2c3d.unpacked.invalid', 'relay') ?? '']
    for (const principal of lookalikes) {
      const { conditions, open } = rig()
      for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(principal, refusedBy(undefined, 'TypeError: alice.eth is not a function'))
      expect(conditions.conditionOf(principal), principal).toMatchObject({ reason: 'the tunnel\'s code failed' })
    }
  })

  it('shows the words of a thrown error as one cut, cleaned line on the pages of a folder loaded for testing, and its log line carries them whole once', async () => {
    const { conditions, lines, open } = rig()
    const long = `a${'b'.repeat(400)}`
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(FOLDER, refusedBy(undefined, `boom\nline‮ two ${long}`))
    const reason = (conditions.conditionOf(FOLDER) as { reason: string }).reason
    expect(reason.startsWith('the tunnel\'s code failed; the code said: "boom line two a')).toBe(true)
    expect(reason).not.toMatch(/[\n‮]/)
    expect(reason.length).toBeLessThan(220)
    expect(lines[0]).toContain(long)
    expect(lines[0]).not.toMatch(/[\n‮]/)
  })

  it('has a thrown error with no words say only that the code failed, in a folder too', async () => {
    const { conditions, lines, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(FOLDER, refusedBy(undefined, undefined))
    expect(conditions.conditionOf(FOLDER)).toMatchObject({ reason: 'the tunnel\'s code failed' })
    expect(lines[0]).toBe(`[integration-host] ${FOLDER} tunnel connection to a name failed (unreachable): the tunnel's code failed`)
  })

  it('tells a listener again when a folder\'s tunnel that already fails throws another error', async () => {
    const { conditions, open } = rig()
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(FOLDER, refusedBy(undefined, 'first words'))
    expect(told).toBe(1)
    await open(FOLDER, refusedBy(undefined, 'first words'))
    expect(told).toBe(1)
    await open(FOLDER, refusedBy(undefined, 'other words'))
    expect(told).toBe(2)
  })

  it('says a local network, or this computer, when the code reached for one that no integration may', async () => {
    const { conditions, lines, open } = rig()
    conditions.egressRefused(TUNNEL, '192.168.1.20')
    await open(TUNNEL, refusedBy('denied', 'the connection was not authorised'))
    for (let i = 1; i < STRIKE_LIMIT; i += 1) {
      conditions.egressRefused(TUNNEL, '0.0.0.0')
      await open(TUNNEL, refusedBy('denied', 'the connection was not authorised'))
    }
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ reason: 'the tunnel\'s code tried to connect to this computer, and a tunnel reaches public addresses only' })
    expect(lines[0]).toContain('the tunnel\'s code tried to connect to a local network, and a tunnel reaches public addresses only')
  })

  it('reads a refusal of a connection to this computer the same as one to a local network', async () => {
    const { conditions, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) {
      conditions.egressRefused(TUNNEL, '127.0.0.1')
      await open(TUNNEL, refusedBy('denied', undefined))
    }
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ reason: 'the tunnel\'s code tried to connect to this computer, and a tunnel reaches public addresses only' })
  })

  it('does not take a refusal from before the open, a public address or a name as the reason', async () => {
    const { conditions, open, advance } = rig()
    conditions.egressRefused(TUNNEL, '10.0.0.1')
    advance(1)
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    conditions.egressRefused(TUNNEL, '93.184.216.34')
    conditions.egressRefused(TUNNEL, 'router.home')
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ reason: 'the tunnel\'s code refused a connection (unavailable): "no"' })
  })

  it('counts the code not answering before the browser\'s deadline', async () => {
    const { conditions, lines, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) expect(await open(TUNNEL, fail('timeout', 'the tunnel did not answer'))).toMatchObject({ code: 'timeout' })
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ status: 'failing', reason: 'the tunnel\'s code did not answer in time' })
    expect(lines[0]).toContain('failed (timeout): the tunnel\'s code did not answer in time')
  })

  it('counts nothing that is not the code\'s: a client that left, a full tunnel, a host that went away', async () => {
    const { conditions, lines, open } = rig()
    for (const code of ['closed', 'limit', 'unavailable'] as const) {
      for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, fail(code, 'no'))
    }
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
    expect(lines).toEqual([])
  })

  it('hands on the error it was given, unchanged', async () => {
    const { open } = rig()
    const error = refusedBy('unavailable', 'no')
    expect(await open(TUNNEL, error)).toBe(error)
  })

  it('shows the code\'s words as one cut, cleaned line, quoted, and the log of a folder loaded for testing keeps the rest', async () => {
    const { conditions, lines, open } = rig()
    const long = `a${'b'.repeat(400)}`
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(FOLDER, refusedBy('unavailable', `line one\nline‮ two ${long}`))
    const reason = (conditions.conditionOf(FOLDER) as { reason: string }).reason
    expect(reason.startsWith('the tunnel\'s code refused a connection (unavailable): "line one line two a')).toBe(true)
    expect(reason).not.toMatch(/[\n‮]/)
    expect(reason.length).toBeLessThan(220)
    expect(lines[0]).toContain(long)
    expect(lines[0]).not.toMatch(/[\n‮]/)
  })

  it('tells a listener when a tunnel starts failing and when it stops', async () => {
    const { conditions, open } = rig()
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(told).toBe(1)
    await open(TUNNEL, null)
    expect(told).toBe(2)
  })

  it('tells a listener again when a tunnel that already fails gives another reason, and not when it gives the same one', async () => {
    const { conditions, open } = rig()
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(told).toBe(1)
    await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(told).toBe(1)
    await open(TUNNEL, refusedBy('unavailable', 'the exit is full'))
    expect(told).toBe(2)
  })

  it('stops telling a listener that was removed', async () => {
    const { conditions, open } = rig()
    let told = 0
    const stop = conditions.onChange(() => { told += 1 })
    stop()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    expect(told).toBe(0)
  })

  it('forgets a tunnel that is gone', async () => {
    const { conditions, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    conditions.forget(TUNNEL)
    expect(conditions.conditionOf(TUNNEL)).toBeUndefined()
  })
})

describe('the log of refused connections', () => {
  it('has one line for each kind of refusal, naming the tunnel and the kind of what was asked for, and never the host', async () => {
    const { lines, open } = rig()
    await open(FOLDER, refusedBy('unavailable', 'no'), 'secret.example')
    await open(FOLDER, refusedBy('unavailable', 'no'), '192.168.1.20')
    expect(lines).toEqual([
      `[integration-host] ${FOLDER} tunnel connection to a name failed (unreachable): the tunnel's code refused a connection (unavailable): "no"`,
      `[integration-host] ${FOLDER} tunnel connection to a local network failed (unreachable): the tunnel's code refused a connection (unavailable): "no"`
    ])
    expect(lines.join('\n')).not.toContain('secret.example')
    expect(lines.join('\n')).not.toContain('192.168.1.20')
  })

  it('holds none of the code\'s own text for any other tunnel, and still names the tunnel, the kind, the code and the browser\'s own words', async () => {
    const lookalikes = [
      TUNNEL,
      // Names that lie under the unpacked name without being the host of a folder: a name of the person's own choosing, one label too deep, a plain-http host.
      integrationPrincipal('https://my-bank-secrets.unpacked.invalid', 'relay'),
      integrationPrincipal('https://a.relay-site-0a1b2c3d.unpacked.invalid', 'relay'),
      integrationPrincipal('http://relay-site-0a1b2c3d.unpacked.invalid', 'relay')
    ]
    for (const principal of lookalikes) {
      expect(principal).not.toBeNull()
      const { lines, open } = rig()
      const who = principal ?? ''
      await open(who, refusedBy('unavailable', 'no record for alice.eth'), 'alice.eth')
      await open(who, refusedBy(undefined, 'TypeError: alice.eth is not a function'), 'alice.eth')
      await open(who, refusedBy('denied', undefined), '93.184.216.34')
      await open(who, fail('timeout', 'the tunnel did not answer'), 'alice.eth')
      expect(lines, who).toEqual([
        `[integration-host] ${who} tunnel connection to a name failed (unreachable): the tunnel's code refused a connection (unavailable)`,
        `[integration-host] ${who} tunnel connection to a name failed (unreachable): the tunnel's code failed`,
        `[integration-host] ${who} tunnel connection to a public address failed (unreachable): the tunnel's code refused a connection (denied)`,
        `[integration-host] ${who} tunnel connection to a name failed (timeout): the tunnel's code did not answer in time`
      ])
    }
  })

  it('holds none of a folder\'s own text in a private session, in the log or on the pages, as for an installed tunnel, and still names the tunnel, the kind, the code and the browser\'s own words', async () => {
    const { conditions, lines, open } = rig(true)
    await open(FOLDER, refusedBy('unavailable', 'no record for secret.example'), 'secret.example')
    await open(FOLDER, refusedBy(undefined, 'TypeError: secret.example is not a function'), 'secret.example')
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(FOLDER, refusedBy(undefined, 'TypeError: secret.example is not a function'), 'secret.example')
    expect(lines.slice(0, 2)).toEqual([
      `[integration-host] ${FOLDER} tunnel connection to a name failed (unreachable): the tunnel's code refused a connection (unavailable)`,
      `[integration-host] ${FOLDER} tunnel connection to a name failed (unreachable): the tunnel's code failed`
    ])
    expect(lines.join('\n')).not.toContain('secret.example')
    expect(conditions.conditionOf(FOLDER)).toMatchObject({ reason: 'the tunnel\'s code failed' })
  })

  it('keeps the browser\'s own reason for a connection the code reached for that no integration may make, for every tunnel, and the code\'s text for a folder only', async () => {
    for (const principal of [TUNNEL, FOLDER]) {
      const { conditions, lines, open } = rig()
      conditions.egressRefused(principal, '192.168.1.20')
      await open(principal, refusedBy('denied', 'the connection was not authorised'))
      expect(lines[0], principal).toBe(`[integration-host] ${principal} tunnel connection to a name failed (unreachable): the tunnel's code tried to connect to a local network, and a tunnel reaches public addresses only${principal === FOLDER ? '; the code said: "the connection was not authorised"' : ''}`)
    }
  })

  it('shows the person the code\'s words on the pages of any tunnel, though its log line holds none', async () => {
    const { conditions, lines, open } = rig()
    for (let i = 0; i < STRIKE_LIMIT; i += 1) await open(TUNNEL, refusedBy('unavailable', 'the exit is full'))
    expect(conditions.conditionOf(TUNNEL)).toMatchObject({ reason: 'the tunnel\'s code refused a connection (unavailable): "the exit is full"' })
    expect(lines.join('\n')).not.toContain('the exit is full')
  })

  it('writes a reason once a minute, and when the minute ends one line with how many more failed for each reason', async () => {
    vi.useFakeTimers()
    try {
      const { lines, open } = rig()
      for (let i = 0; i < 20; i += 1) await open(TUNNEL, refusedBy('timeout'), '93.184.216.34')
      for (let i = 0; i < 3; i += 1) await open(TUNNEL, refusedBy('timeout'), 'secret.example')
      expect(lines).toEqual([
        `[integration-host] ${TUNNEL} tunnel connection to a public address failed (unreachable): the tunnel's code refused a connection (timeout)`,
        `[integration-host] ${TUNNEL} tunnel connection to a name failed (unreachable): the tunnel's code refused a connection (timeout)`
      ])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(lines.slice(2)).toEqual([
        `[integration-host] ${TUNNEL} tunnel connections that failed as well in that minute: 19 to a public address (unreachable): the tunnel's code refused a connection (timeout); 2 to a name (unreachable): the tunnel's code refused a connection (timeout)`
      ])
      await open(TUNNEL, refusedBy('timeout'), '93.184.216.34')
      expect(lines, 'the next minute says the reason again').toHaveLength(4)
      await vi.advanceTimersByTimeAsync(600_000)
      expect(lines, 'a minute with nothing more to say says nothing').toHaveLength(4)
    } finally {
      vi.useRealTimers()
    }
  })

  it('writes no more than five lines a minute however many reasons a folder\'s code words, and counts the rest under the browser\'s own', async () => {
    vi.useFakeTimers()
    try {
      const { lines, open } = rig()
      for (let i = 0; i < 12; i += 1) await open(FOLDER, refusedBy('unavailable', `peer ${String(i)} is full`))
      expect(lines).toHaveLength(5)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(lines.slice(5)).toEqual([`[integration-host] ${FOLDER} tunnel connections that failed as well in that minute: 7 to a name (unreachable): the tunnel's code refused a connection (unavailable)`])
    } finally {
      vi.useRealTimers()
    }
  })

  it('writes no count for a tunnel that is gone', async () => {
    vi.useFakeTimers()
    try {
      const { conditions, lines, open } = rig()
      for (let i = 0; i < 3; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
      conditions.forget(TUNNEL)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(lines).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gives each tunnel a budget of its own', async () => {
    const { lines, open } = rig()
    for (let i = 0; i < 25; i += 1) await open(TUNNEL, refusedBy('unavailable', 'no'))
    const before = lines.length
    await open('integration:https://other.example#relay', refusedBy('unavailable', 'no'))
    expect(lines).toHaveLength(before + 1)
    expect(lines[lines.length - 1]).toContain('other.example')
  })
})
