// The space a page load hands a source that runs as a page (the gather path): the stamp of the page's site made with the generation a Delete of the site raised, never the host's key, told to the sender
// with the site before the source is asked, so the stamp a Delete retires is the one the source was handed and the next load of a deleted site is handed another.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import { CodePartitions, CodeStorageStopped, KeepingFull } from '../code-partitions.js'
import { createGatherAnswerer } from '../gather-answerer.js'
import type { HandedTo } from '../retired-spaces.js'
import type { GatherSourceFacts } from '../gather-answerer.js'
import { ListeningGate } from '../listening-gate.js'
import { createVerifierRequests } from '../verifier-requests.js'
import type { HostSupervisor } from '../host-supervisor.js'

const SALT = 'ab'.repeat(32)
const PAGE = 'https://hash.arw.orivon'
const ROW = 'https://arweave.example#arw-source'
const PROVIDER = 'integration:https://arweave.example#arw-source'
const SOURCE: GatherSourceFacts = { provider: PROVIDER, record: 'arw', state: 'on' }
const HOST_KEY = 'k'.repeat(43)
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

type Message = Extract<FromHost, { type: 'gather-call' }>
const mount = (over: Partial<Message> = {}): Message => ({
  type: 'gather-call', id: 1, row: ROW, onBehalfOf: 'load of bisq.eth', partition: HOST_KEY, deadlineMs: 1000,
  call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: HOST_KEY }, origin: PAGE,
  ...over
})

function answering (spaceOf: ((origin: string, route: string) => { space: string, site?: string }) | undefined, handed: (provider: string, space: string, to: HandedTo) => void, keyOf: (origin: string, route: string) => string = () => HOST_KEY, inFlight: ((origin: string, route: string) => boolean) | null = () => true) {
  const args: unknown[][] = []
  const answerer = createGatherAnswerer({
    // The provider says which host it asked and waits for the record before it sends the call, as the integration's provider does: a refused record sends nothing.
    call: async (_principal, _code, _fn, given, options) => { await options.hostAsked?.(undefined); args.push([...given]); return { mountId: 'm1' } },
    sourceOf: (row) => row === ROW ? SOURCE : undefined,
    ...(spaceOf === undefined ? {} : { spaceOf: (origin: string, route: string) => spaceOf(origin, route), keyOf, ...(inFlight === null ? {} : { inFlight }) }),
    handed
  })
  return { answerer, args }
}

describe('a gather mount that names a page\'s origin', () => {
  it('hands the source the stamp of the page and its site, never the host\'s key, and tells the sender the same', async () => {
    const told: string[] = []
    // The fake stamp names the route and the origin's length, never the origin: what the source is handed is what `spaceOf` made.
    const { answerer, args } = answering((origin, route) => ({ space: `stamp-${route}-${String(origin.length)}`, site: 'arw.orivon' }), (provider, space, to) => { told.push(`${provider} ${space} ${String(to.site)}`) })
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    expect(args).toEqual([['arw', 'A'.repeat(43), `stamp-direct-${String(PAGE.length)}`]])
    expect(told).toEqual([`${PROVIDER} stamp-direct-${String(PAGE.length)} arw.orivon`])
    await answerer.answer(mount({ id: 2, route: 'nym', partition: HOST_KEY, call: { fn: 'mount', recordType: 'arw', value: 'B'.repeat(43), partition: HOST_KEY } }), 1)
    expect(args.at(-1)?.[2]).toBe(`stamp-nym-${String(PAGE.length)}`)
    expect(JSON.stringify(args)).not.toContain(PAGE)
  })

  it('is stamped only when the call\'s partition is the key the host holds that origin to: another site\'s origin under this key is denied, and nothing is stamped, handed or asked', async () => {
    const told: string[] = []
    const stamped: string[] = []
    const { answerer, args } = answering((origin) => { stamped.push(origin); return { space: `stamp(${origin})`, site: 'victim.example' } }, (_provider, space) => { told.push(space) }, (origin, route) => origin === PAGE ? `${HOST_KEY}${route}` : 'z'.repeat(43))
    // The key the host holds the page's mounts to is the page's own, on its route: a call under it that names another origin, or the right origin under a key made on another route, proves nothing.
    expect(await answerer.answer(mount({ origin: 'https://victim.example', partition: `${HOST_KEY}direct`, call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: `${HOST_KEY}direct` } }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(await answerer.answer(mount({ route: 'nym' }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(stamped).toEqual([])
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('is stamped only while main has a load in flight for the page on the call\'s route: with none it is denied and nothing is stamped or handed, and once the load ends it is denied again', async () => {
    const loading = new Set<string>()
    const told: string[] = []
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), (_provider, space) => { told.push(space) }, () => HOST_KEY, (origin, route) => loading.has(`${route}\n${origin}`))
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'denied' })
    loading.add(`direct\n${PAGE}`)
    expect(await answerer.answer(mount({ id: 2 }), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(mount({ id: 3, route: 'nym' }), 1)).toEqual({ ok: false, code: 'denied' })
    loading.clear()
    answerer.forget()
    expect(await answerer.answer(mount({ id: 4 }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(told).toEqual([`stamp(${PAGE})`])
    expect(args).toHaveLength(1)
  })

  it('is denied, whatever its key, when nothing says which loads are in flight', async () => {
    const told: string[] = []
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), (_provider, space) => { told.push(space) }, () => HOST_KEY, null)
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('is denied, and stamps nothing, when nothing says what key the origin has, and `unavailable` when the key of the origin cannot be made', async () => {
    const told: string[] = []
    const sourceOnly = createGatherAnswerer({ call: async () => ({ mountId: 'm1' }), sourceOf: (row) => row === ROW ? SOURCE : undefined, spaceOf: (origin) => ({ space: `stamp(${origin})` }), handed: (_provider, space) => { told.push(space) } })
    expect(await sourceOnly.answer(mount(), 1)).toEqual({ ok: false, code: 'denied' })
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), (_provider, space) => { told.push(space) }, () => { throw new Error('the salt cannot be read') })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('is answered `unavailable`, and the source is not asked, when the sender refuses the keep', async () => {
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), () => { throw fail('unavailable', 'the integration holds as much for this site as it may') })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(args).toEqual([])
  })

  it('is served with nothing kept, under a key made for the load alone, when code storage is stopped, and one line says so; any other refusal to name the space is `unavailable`', async () => {
    const told: string[] = []
    const lines: string[] = []
    let failure: Error = new CodeStorageStopped('code storage is stopped')
    const args: unknown[][] = []
    const answerer = createGatherAnswerer({
      // The provider says which host it asked and waits for the record before it sends the call, as the integration's provider does: a refused record sends nothing.
    call: async (_principal, _code, _fn, given, options) => { await options.hostAsked?.(undefined); args.push([...given]); return { mountId: 'm1' } },
      sourceOf: (row) => row === ROW ? SOURCE : undefined,
      spaceOf: () => { throw failure },
      keyOf: () => HOST_KEY,
      inFlight: () => true,
      log: (line) => { lines.push(line) },
      handed: (_provider, space) => { told.push(space) }
    })
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    answerer.forget()
    expect(await answerer.answer(mount({ id: 2 }), 1)).toMatchObject({ ok: true })
    expect(args).toHaveLength(2)
    expect(new Set([args[0]?.[2], args[1]?.[2], HOST_KEY]).size).toBe(3)
    expect(told).toEqual([])
    expect(lines).toHaveLength(1)
    // A list that is full is no stopped store: the load fails as it always did, and no line is added.
    failure = new KeepingFull('the list is full', 'kept', 'total')
    answerer.forget()
    expect(await answerer.answer(mount({ id: 3 }), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(lines).toHaveLength(1)
    expect(told).toEqual([])
  })

  it('hands no sender a space for a load with no profile space: the source is asked under a key main makes for that load alone, never the host\'s, and many such loads leave the sender untouched', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (_provider, space) => { told.push(space) })
    const { origin: _origin, ...plain } = mount()
    for (let at = 0; at < 50; at++) {
      const key = `${String(at).padStart(2, '0')}`.repeat(21).concat('k')
      expect(await answerer.answer({ ...plain, id: at + 1, partition: key, unspaced: true, call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: key } }, 1)).toMatchObject({ ok: true })
      // The fake row hands one mount id every time, which another space may not be handed: the next load is a new host's.
      answerer.forget()
    }
    expect(args).toHaveLength(50)
    const handed = args.map((given) => given[2])
    expect(handed.every((space) => typeof space === 'string' && /^[A-Za-z0-9_-]{43}$/.test(space))).toBe(true)
    expect(handed.some((space, at) => space === `${String(at).padStart(2, '0')}`.repeat(21).concat('k'))).toBe(false)
    expect(new Set(handed).size).toBe(50)
    expect(told).toEqual([])
  })

  it('hands a key main made, and no sender a space, to a mount that is marked as having no profile space and carries another site\'s real stamp', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (_provider, space) => { told.push(space) })
    const victimStamp = 'v'.repeat(43)
    const { origin: _origin, ...plain } = mount({ partition: victimStamp, call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: victimStamp } })
    expect(await answerer.answer({ ...plain, unspaced: true }, 1)).toMatchObject({ ok: true })
    expect(args).toHaveLength(1)
    expect(args[0]?.[2]).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(args[0]?.[2]).not.toBe(victimStamp)
    expect(told).toEqual([])
  })

  it('leaves the host\'s key as the space for a partition that names no origin, and still tells the sender of it', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (provider, space, to) => { told.push(`${provider} ${space} ${String(to.site)}`) })
    const { origin: _origin, ...plain } = mount()
    expect(await answerer.answer(plain, 1)).toMatchObject({ ok: true })
    expect(args).toEqual([['arw', 'A'.repeat(43), HOST_KEY]])
    expect(told).toEqual([`${PROVIDER} ${HOST_KEY} undefined`])
  })

  it('reads a mount by the host\'s key, which is what holds it to the space it was made in, whatever space the source was handed', async () => {
    const { answerer } = answering((origin) => ({ space: `stamp(${origin})` }), () => {})
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    const read: Message = { type: 'gather-call', id: 2, row: ROW, onBehalfOf: 'load of bisq.eth', partition: HOST_KEY, deadlineMs: 1000, call: { fn: 'read', value: 'A'.repeat(43), mountId: 'm1', path: '/', offset: 0, length: 1 } }
    expect(await answerer.answer(read, 1)).toMatchObject({ ok: true })
    expect(await answerer.answer({ ...read, partition: 'j'.repeat(43) }, 1)).toEqual({ ok: false, code: 'denied' })
  })
})

describe('the stamp a gathered load hands, from the browser\'s own derivation', () => {
  function requestsOver (parts: CodePartitions) {
    const gate = new ListeningGate(10_000)
    gate.starting()
    gate.listening()
    const request = vi.fn(async () => ({ ok: true }))
    return createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: (principal, profile) => parts.generationOf(principal, profile), noteKept: () => {}, partitionSalt: () => SALT })
  }

  it('is the one a Delete of the site retires, and the key of the next load of the site differs from it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-gather-space-'))
    dirs.push(dir)
    const parts = new CodePartitions(dir, () => SALT)
    const retired: string[] = []
    parts.onRetired = (stamp) => { retired.push(stamp) }
    const requests = requestsOver(parts)
    const told: string[] = []
    const { answerer, args } = answering((origin, route) => ({ space: requests.verifierMountSpace(origin, route as 'direct'), site: 'arw.orivon' }), (_provider, space) => { told.push(space) })
    await answerer.answer(mount(), 1)
    const before = args.at(-1)?.[2] as string
    expect(told).toEqual([before])
    expect(before).toBe(requests.verifierCodePartition({ principal: PAGE, origin: PAGE, keeping: false }))
    parts.retire(PAGE)
    expect(retired).toContain(before)
    await answerer.answer(mount({ id: 2 }), 1)
    const after = args.at(-1)?.[2] as string
    expect(after).not.toBe(before)
    expect(retired).not.toContain(after)
    expect(told).toEqual([before, after])
  })
})
