// The pool's log lines for a start it refuses, a host that did not open, a refusal that repeats, and a private session's lines (the labels of `host-label.ts`).
import { describe, expect, it, vi } from 'vitest'
import { hostLabel } from '../host-label.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { REFUSAL_LINES_UP_TO, createHostPool } from '../host-pool.js'
import { createHostProcess } from '../host-process.js'
import { fakeHost, fakePort } from './host-fakes.js'
import { principalOf, LOW, specOf, setup, acquire } from './host-pool-rig.js'

describe('the log line of a refused start', () => {
  const refusals = (logs: readonly string[], id: string): string[] => logs.filter((line) => line.startsWith(`[integration-host] ${principalOf(id)}: its host was not started`))

  it('names the principal, the reason and the cause of a spec that read as none, and the check that gave no answer', async () => {
    const { pool, logs } = setup()
    expect(await pool.acquire(principalOf('gone'), () => null)).toEqual({ ok: false, reason: 'unknown' })
    expect(refusals(logs, 'gone')).toEqual([`[integration-host] ${principalOf('gone')}: its host was not started (unknown): the check that reads the spec it starts from (an installed row, a site's own copy or an install's test) gave none when its turn came`])
  })

  it('says why the spec read as none when the caller knows, and still logs one line when saying why throws', async () => {
    const { pool, logs } = setup()
    await pool.acquire(principalOf('held'), () => null, undefined, () => 'a rule of this version refused a use it held')
    expect(refusals(logs, 'held')).toHaveLength(1)
    expect(refusals(logs, 'held')[0]).toMatch(/gave none when its turn came: a rule of this version refused a use it held$/)
    await pool.acquire(principalOf('broken'), () => null, undefined, () => { throw new Error('unreadable') })
    expect(refusals(logs, 'broken')).toHaveLength(1)
    expect(refusals(logs, 'broken')[0]).toMatch(/gave none when its turn came$/)
  })

  it('names the later check when the spec read as none only after the host that was leaving had gone', async () => {
    const { pool, forks, memory, logs } = setup({ exitWaitMs: 20 })
    for (const id of ['a', 'b']) await acquire(pool, id)
    forks.hosts[0]!.destroyOnClose = false
    memory.reading = LOW
    await pool.checkMemory()
    let present = true
    const wanted = pool.acquire(principalOf('a'), () => present ? specOf('a') : null)
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    present = false
    forks.hosts[0]!.gone(0)
    expect(await wanted).toEqual({ ok: false, reason: 'unknown' })
    expect(refusals(logs, 'a')).toHaveLength(1)
    expect(refusals(logs, 'a')[0]).toContain('(unknown)')
    expect(refusals(logs, 'a')[0]).toMatch(/gave none after the host that was leaving had gone$/)
  })

  it('says each of the other refusals with its own cause: a private window, a host being ended, a host that is starting again, the pool shut', async () => {
    const priv = setup({ privateSession: true })
    expect(await acquire(priv.pool, 'denied', { allowedInPrivate: false })).toEqual({ ok: false, reason: 'private-window' })
    // A private session names the host by its kind and a hash of the run, never by the site that offered it.
    expect(priv.logs).toEqual([`[integration-host] ${hostLabel(principalOf('denied'), true)}: its host was not started (private-window): this is a private window and its row is not allowed there`])

    const ending = setup({ exitWaitMs: 20 })
    await acquire(ending.pool, 'a')
    ending.forks.hosts[0]!.destroyOnClose = false
    await expect(ending.pool.end(principalOf('a'))).rejects.toThrow('did not exit')
    expect(await acquire(ending.pool, 'a')).toEqual({ ok: false, reason: 'ending' })
    expect(refusals(ending.logs, 'a')).toEqual([`[integration-host] ${principalOf('a')}: its host was not started (ending): its host is being ended`])

    const restarting = setup()
    await acquire(restarting.pool, 'a')
    restarting.forks.hosts[0]?.gone(139)
    expect(await acquire(restarting.pool, 'a')).toEqual({ ok: false, reason: 'restarting' })
    expect(refusals(restarting.logs, 'a')).toEqual([`[integration-host] ${principalOf('a')}: its host was not started (restarting): its host process is gone and the supervisor is starting it again`])

    const closed = setup()
    await closed.pool.shutdown()
    expect(await acquire(closed.pool, 'c')).toEqual({ ok: false, reason: 'closed' })
    expect(refusals(closed.logs, 'c')).toEqual([`[integration-host] ${principalOf('c')}: its host was not started (closed): the pool of hosts is shut: the browser is quitting`])
  })

  it('writes nothing for a start that succeeds', async () => {
    const { pool, logs } = setup()
    expect((await acquire(pool, 'a')).ok).toBe(true)
    expect(refusals(logs, 'a')).toEqual([])
  })

  it('says a host that did not open, with the reason it gave, and still tells the caller as before', async () => {
    const logs: string[] = []
    const failing = createHostPool({
      privateSession: false,
      fork: () => createHostProcess({ open: async () => { throw new Error('no session') }, channel: () => ({ port1: fakePort(), port2: 'port2' }) }),
      clearStorage: async () => {},
      setTimer: () => 0,
      log: (message) => { logs.push(message) }
    })
    expect(await acquire(failing, 'broken')).toEqual({ ok: false, reason: 'failed', detail: 'no session' })
    expect(refusals(logs, 'broken')).toEqual([`[integration-host] ${principalOf('broken')}: its host was not started (failed): its host did not open: no session`])
  })
})

describe('a host the pool stops while it opens', () => {
  it('uses up no line of the host that did not open: the cause of a later failure of the same host is written', async () => {
    const logs: string[] = []
    let openFirst: () => void = () => {}
    let forked = 0
    const pool = createHostPool({
      privateSession: false,
      fork: () => {
        forked += 1
        const first = forked === 1
        return createHostProcess({
          open: first ? async () => { await new Promise<void>((resolve) => { openFirst = resolve }); return fakeHost().opened } : async () => { throw new Error('cause X') },
          channel: () => ({ port1: fakePort(), port2: 'port2' })
        })
      },
      clearStorage: async () => {},
      setTimer: () => 0,
      log: (message) => { logs.push(message) }
    })
    const starting = acquire(pool, 'node')
    await vi.waitFor(() => { expect(forked).toBe(1) })
    // The pool ends the host while its view is still opening, as a switch-off or an update does.
    const ending = pool.end(principalOf('node'))
    openFirst()
    await ending
    expect((await starting).ok).toBe(false)
    expect(logs.filter((line) => line.includes('its host was not started'))).toEqual([])
    expect(await acquire(pool, 'node')).toEqual({ ok: false, reason: 'failed', detail: 'cause X' })
    expect(logs.filter((line) => line.includes('its host was not started'))).toEqual([`[integration-host] ${principalOf('node')}: its host was not started (failed): its host did not open: cause X`])
  })
})

describe('a host whose start is refused again and again', () => {
  const refusals = (logs: readonly string[]): string[] => logs.filter((line) => line.includes('its host was not started'))

  it('gives two lines for a hundred refused calls: the first with its cause, then one that counts, and none after', async () => {
    const { pool, logs } = setup()
    for (let call = 0; call < 100; call += 1) expect(await pool.acquire(principalOf('gone'), () => null)).toEqual({ ok: false, reason: 'unknown' })
    expect(refusals(logs)).toHaveLength(2)
    expect(refusals(logs)[0]).toContain('gave none when its turn came')
    expect(refusals(logs)[1]).toBe(`[integration-host] ${principalOf('gone')}: its host was not started (unknown) ${String(REFUSAL_LINES_UP_TO)} times in this run; no more lines of it are written`)
  })

  it('counts each host and each reason apart, so another host or another cause is said once too', async () => {
    const { pool, logs } = setup()
    for (let call = 0; call < 30; call += 1) {
      await pool.acquire(principalOf('gone'), () => null)
      await pool.acquire(principalOf('other'), () => null)
    }
    expect(refusals(logs).filter((line) => line.includes(principalOf('gone')))).toHaveLength(2)
    expect(refusals(logs).filter((line) => line.includes(principalOf('other')))).toHaveLength(2)
    await pool.shutdown()
    expect(await acquire(pool, 'gone')).toEqual({ ok: false, reason: 'closed' })
    expect(refusals(logs).filter((line) => line.includes('(closed)'))).toHaveLength(1)
  })

  it('writes the first line alone while fewer refusals than the count have come', async () => {
    const { pool, logs } = setup()
    for (let call = 0; call < REFUSAL_LINES_UP_TO - 1; call += 1) await pool.acquire(principalOf('gone'), () => null)
    expect(refusals(logs)).toHaveLength(1)
  })
})

describe('the log of a private session', () => {
  const ASKED = integrationPrincipal('https://private-site.example', 'node')!

  it('names a host by its kind and a hash of the run in every line it writes, never by the site that offered it', async () => {
    const { pool, logs, forks, memory } = setup({ privateSession: true, exitWaitMs: 20 })
    expect(await pool.acquire(ASKED, () => null)).toEqual({ ok: false, reason: 'unknown' })
    expect(await pool.acquire(ASKED, () => specOf('node', { principal: ASKED, origin: 'https://private-site.example', allowedInPrivate: false }))).toEqual({ ok: false, reason: 'private-window' })
    await acquire(pool, 'up')
    forks.hosts[0]?.gone(139)
    await acquire(pool, 'sleepy')
    memory.reading = LOW
    await pool.checkMemory()
    expect(logs.length).toBeGreaterThanOrEqual(3)
    for (const line of logs) {
      expect(line).not.toContain('offer.example')
      expect(line).not.toContain('private-site.example')
    }
    expect(logs[0]).toBe(`[integration-host] ${hostLabel(ASKED, true)}: its host was not started (unknown): the check that reads the spec it starts from (an installed row, a site's own copy or an install's test) gave none when its turn came`)
    expect(hostLabel(ASKED, true)).toMatch(/^integration [0-9a-f]{8}$/)
  })

  it('names a host the same all through the run, and two hosts differently', () => {
    expect(hostLabel(ASKED, true)).toBe(hostLabel(ASKED, true))
    expect(hostLabel(ASKED, true)).not.toBe(hostLabel(principalOf('other'), true))
    expect(hostLabel(ASKED, false)).toBe(ASKED)
  })
})
