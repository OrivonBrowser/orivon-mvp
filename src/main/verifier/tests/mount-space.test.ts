// The space a page load hands a protocol row: made as a code stamp is, from the partition's name and the generation a Delete of the site raised, so the next load of a deleted site is handed another
// space than the one retired, the one Delete retires is the one handed, and a keep the sender refuses is a mount answered `unavailable` before the row is asked.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { ListeningGate } from '../listening-gate.js'
import { CodePartitions, CodeStorageStopped, KeepingFull, codePartition } from '../code-partitions.js'
import { createProtocolAnswerer } from '../protocol-answerer.js'
import { MAX_BUFFERED, createRetiredSpaces } from '../retired-spaces.js'
import type { HandedTo } from '../retired-spaces.js'
import { createVerifierRequests } from '../verifier-requests.js'
import type { Profile } from '../../route/site-partition.js'

const SALT = 'ab'.repeat(32)
const PAGE = 'https://hash.bzz.orivon'
const HANDLE = 'p0123456789ab'
const PRINCIPAL = 'integration:https://reader.example#reader'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

function requestsOver (generationOf: (principal: string, profile?: Profile) => number, profileOf: (origin: string) => Profile | undefined = () => undefined, noteRead?: (principal: string) => void) {
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const request = vi.fn(async () => ({ ok: true }))
  return createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf, throughTunnel: () => false, generationOf, noteKept: () => {}, partitionSalt: () => SALT, ...(noteRead === undefined ? {} : { noteRead }) })
}

describe('the space a page load is handed', () => {
  it('is the page\'s own code stamp, made with the generation of its site, so a Delete gives the next load another', () => {
    let generation = 0
    const requests = requestsOver(() => generation)
    const first = requests.verifierMountSpace(PAGE)
    expect(first).toBe(partitionStoreKey(SALT, codePartition(PAGE, 0)))
    expect(first).toBe(requests.verifierCodePartition({ principal: PAGE, origin: PAGE, keeping: false }))
    expect(requests.verifierMountSpace(PAGE)).toBe(first)
    generation = 1
    const second = requests.verifierMountSpace(PAGE)
    expect(second).toBe(partitionStoreKey(SALT, 'code:https://hash.bzz.orivon#1'))
    expect(second).not.toBe(first)
  })

  it('differs by the route the load is made on and by the profile of its site, and never names the origin', () => {
    const requests = requestsOver(() => 0, (origin) => origin === PAGE ? 'nym' : undefined)
    const direct = requests.verifierMountSpace(PAGE, 'direct')
    const tunnel = requests.verifierMountSpace(PAGE, 'nym')
    expect(tunnel).toBe(partitionStoreKey(SALT, partitionOnRoute('nym', 'code:nym:https://hash.bzz.orivon')))
    expect(new Set([direct, tunnel, requests.verifierMountSpace('https://other.bzz.orivon')]).size).toBe(3)
    expect(direct).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })

  it('does not record the site as one that read: a Delete retires its own principal whatever it read, so no list of who read is spent on a page load', () => {
    const noted: string[] = []
    const requests = requestsOver(() => 0, () => undefined, (principal) => { noted.push(principal) })
    requests.verifierMountSpace(PAGE)
    expect(noted).toEqual([])
  })

  it('is refused, naming nothing, when the store cannot name the site\'s partition', () => {
    const requests = requestsOver(() => { throw new CodeStorageStopped('code storage is stopped') })
    expect(() => requests.verifierMountSpace(PAGE)).toThrow('stopped')
  })

  it('is the stamp a Delete of the site retires, on the route it was made on and on no other site\'s', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-mount-space-'))
    dirs.push(dir)
    const parts = new CodePartitions(dir, () => SALT)
    const retired: string[] = []
    parts.onRetired = (stamp) => { retired.push(stamp) }
    const requests = requestsOver((principal, profile) => parts.generationOf(principal, profile))
    const before = requests.verifierMountSpace(PAGE)
    const beforeTunnel = requests.verifierMountSpace(PAGE, 'socks5')
    const other = requests.verifierMountSpace('https://other.bzz.orivon')
    parts.retire(PAGE)
    expect(retired).toContain(before)
    expect(retired).not.toContain(other)
    // The tunnel's stamp of the shared partition is told too, and the next load is handed a stamp that was not told.
    expect(retired).toContain(partitionStoreKey(SALT, partitionOnRoute('socks5', codePartition(PAGE, 0))))
    expect(beforeTunnel).not.toBe(before)
    const after = requests.verifierMountSpace(PAGE)
    expect(after).not.toBe(before)
    expect(retired).not.toContain(after)
  })
})

type Message = Extract<FromHost, { type: 'protocol-call' }>
/** The key the host holds the mount of `origin` on `route` to, as the answerer is told to expect it. */
const keyFor = (origin: string, route: string): string => `key(${origin},${route})`
const mount = (over: Partial<Message> = {}): Message => {
  const key = keyFor(over.origin ?? PAGE, over.route ?? 'direct')
  return {
    type: 'protocol-call', id: 1, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: key, deadlineMs: 1000,
    call: { fn: 'mount', name: 'hello', partition: key }, origin: PAGE,
    ...over
  }
}

describe('a mount that names a page\'s origin', () => {
  function answering (spaceOf: (origin: string, route: string) => { space: string, site?: string }, handed: (provider: string, space: string, to: HandedTo) => void, keyOf: ((origin: string, route: string) => string) | null = keyFor, log?: (line: string) => void, inFlight: ((origin: string, route: string) => boolean) | null = () => true) {
    const args: unknown[][] = []
    const answerer = createProtocolAnswerer({
      // The provider says which host it asked and waits for the record before it sends the call, as the integration's provider does: a refused record sends nothing.
      call: async (_principal, _code, _fn, given, options) => { await options.hostAsked?.(undefined); args.push([...given]); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      spaceOf: (origin, route) => spaceOf(origin, route),
      ...(keyOf === null ? {} : { keyOf }),
      ...(inFlight === null ? {} : { inFlight }),
      ...(log === undefined ? {} : { log }),
      handed
    })
    return { answerer, args }
  }

  it('is stamped only when the call\'s partition is the key the host holds that origin to: another site\'s origin under this key is denied, and nothing is stamped, handed or asked', async () => {
    const told: string[] = []
    const stamped: string[] = []
    const { answerer, args } = answering((origin) => { stamped.push(origin); return { space: `stamp(${origin})`, site: 'victim.example' } }, (_provider, space) => { told.push(space) })
    const victim = 'https://victim.example'
    // The host's key is the page's own, and the origin named is another site's: the call proves only the page's.
    expect(await answerer.answer(mount({ origin: victim, partition: keyFor(PAGE, 'direct'), call: { fn: 'mount', name: 'hello', partition: keyFor(PAGE, 'direct') } }), 1)).toEqual({ ok: false, code: 'denied' })
    // A route the key was not made on.
    expect(await answerer.answer(mount({ route: 'nym', partition: keyFor(PAGE, 'direct'), call: { fn: 'mount', name: 'hello', partition: keyFor(PAGE, 'direct') } }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(stamped).toEqual([])
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('is stamped only while main has a load in flight for the page on the call\'s route: with none it is denied and nothing is stamped or handed, and once the load ends it is denied again', async () => {
    const loading = new Set<string>()
    const told: string[] = []
    const lines: string[] = []
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})`, site: 'bzz.orivon' }), (_provider, space) => { told.push(space) }, keyFor, (line) => { lines.push(line) }, (origin, route) => loading.has(`${route}\n${origin}`))
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(told).toEqual([])
    expect(args).toEqual([])
    loading.add(`direct\n${PAGE}`)
    expect(await answerer.answer(mount({ id: 2 }), 1)).toMatchObject({ ok: true })
    expect(told).toEqual([`stamp(${PAGE})`])
    // The page loads on one route: a mount for it on another is a load main has none for.
    expect(await answerer.answer(mount({ id: 3, route: 'nym' }), 1)).toEqual({ ok: false, code: 'denied' })
    loading.clear()
    answerer.forget()
    expect(await answerer.answer(mount({ id: 4 }), 1)).toEqual({ ok: false, code: 'denied' })
    expect(told).toHaveLength(1)
    expect(args).toHaveLength(1)
    // Said once per power of ten, with the count and no page.
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('1 so far')
    expect(lines[0]).not.toContain('bzz.orivon')
  })

  it('is denied, whatever its key, when nothing says which loads are in flight', async () => {
    const told: string[] = []
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), (_provider, space) => { told.push(space) }, keyFor, undefined, null)
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('is denied, and stamps nothing, when nothing says what key the origin has', async () => {
    const told: string[] = []
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), (_provider, space) => { told.push(space) }, null)
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'denied' })
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('is answered `unavailable`, and stamps nothing, when the key of the origin cannot be made', async () => {
    const told: string[] = []
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), (_provider, space) => { told.push(space) }, () => { throw new Error('the salt cannot be read') })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(told).toEqual([])
    expect(args).toEqual([])
  })

  it('hands the row the stamp of the page and its site, never the host\'s key, and tells the sender the same', async () => {
    const told: string[] = []
    const { answerer, args } = answering((origin, route) => ({ space: `stamp(${origin},${route})`, site: 'bzz.orivon' }), (provider, space, to) => { told.push(`${provider} ${space} ${String(to.site)}`) })
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    expect(args).toEqual([['fixproto', 'hello', `stamp(${PAGE},direct)`]])
    expect(told).toEqual([`${PRINCIPAL} stamp(${PAGE},direct) bzz.orivon`])
    await answerer.answer(mount({ id: 2, route: 'nym' }), 1)
    expect(args.at(-1)?.[2]).toBe(`stamp(${PAGE},nym)`)
  })

  it('is recorded for the host the provider says it asked, with the page\'s site: the load\'s tunnel only when the provider asked the instance on it', async () => {
    const told: string[] = []
    let asks: 'nym' | undefined
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, _fn, _given, options) => { await options.hostAsked?.(asks); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      spaceOf: (origin, route) => ({ space: `stamp(${origin},${route})`, site: 'bzz.orivon' }),
      keyOf: keyFor,
      inFlight: () => true,
      handed: (_provider, space, to) => { told.push(`${space} ${String(to.site)} ${String(to.route)}`) }
    })
    asks = 'nym'
    await answerer.answer(mount({ route: 'nym' }), 1)
    asks = undefined
    await answerer.answer(mount({ id: 2, route: 'nym' }), 1)
    expect(told).toEqual([`stamp(${PAGE},nym) bzz.orivon nym`, `stamp(${PAGE},nym) bzz.orivon undefined`])
  })

  it('is answered `unavailable`, and the row is not asked, when the sender refuses the keep', async () => {
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), () => { throw fail('unavailable', 'the integration holds as much for this site as it may') })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(args).toEqual([])
  })

  it('is served with nothing kept, under a key made for the load alone, when the browser cannot name the site\'s space, and one line says so', async () => {
    const told: string[] = []
    const lines: string[] = []
    const { answerer, args } = answering(() => { throw new CodeStorageStopped('code storage is stopped') }, (_provider, space) => { told.push(space) }, keyFor, (line) => { lines.push(line) })
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    expect(await answerer.answer(mount({ id: 2 }), 1)).toMatchObject({ ok: true })
    // The row is asked, with a key that is neither the host's nor the same twice, and no sender is told of either.
    expect(args).toHaveLength(2)
    const [first, second] = args.map((given) => given[2])
    expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(second).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(new Set([first, second, keyFor(PAGE, 'direct')]).size).toBe(3)
    expect(told).toEqual([])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('code storage is stopped')
  })

  it('fails the load `unavailable`, and says nothing of a stopped store, when the list of those that kept is full or a site has used its share of the list of those that read', async () => {
    const lines: string[] = []
    const refusal = [new KeepingFull('the list is full', 'kept', 'total'), new KeepingFull('the site has used its share', 'read', 'site')]
    const { answerer, args } = answering(() => { throw refusal[0] }, () => {}, keyFor, (line) => { lines.push(line) })
    for (let at = 1; at <= 3; at++) expect(await answerer.answer(mount({ id: at }), 1)).toEqual({ ok: false, code: 'unavailable' })
    const share = answering(() => { throw refusal[1] }, () => {}, keyFor, (line) => { lines.push(line) })
    expect(await share.answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect([...args, ...share.args]).toEqual([])
    expect(lines).toEqual([])
  })

  it('serves the load under a key made for it alone, and tells no sender of it, when the list of those that read has no room for another site', async () => {
    const told: string[] = []
    const lines: string[] = []
    const { answerer, args } = answering(() => { throw new KeepingFull('the list is full', 'read', 'total') }, (_provider, space) => { told.push(space) }, keyFor, (line) => { lines.push(line) })
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    answerer.forget()
    expect(await answerer.answer(mount({ id: 2 }), 1)).toMatchObject({ ok: true })
    expect(args).toHaveLength(2)
    expect(args.every((given) => typeof given[2] === 'string' && /^[A-Za-z0-9_-]{43}$/.test(given[2]))).toBe(true)
    expect(new Set([args[0]?.[2], args[1]?.[2], keyFor(PAGE, 'direct')]).size).toBe(3)
    expect(told).toEqual([])
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('stopped')
    expect(lines[0]).not.toContain(PAGE)
  })

  it('says so once more when the space can be named again, with the loads that went without, and hands that load\'s stamp', async () => {
    const told: string[] = []
    const lines: string[] = []
    let stopped = true
    const { answerer } = answering((origin) => { if (stopped) throw new CodeStorageStopped('code storage is stopped'); return { space: `stamp(${origin})`, site: 'bzz.orivon' } }, (_provider, space) => { told.push(space) }, keyFor, (line) => { lines.push(line) })
    await answerer.answer(mount(), 1)
    await answerer.answer(mount({ id: 2 }), 1)
    await answerer.answer(mount({ id: 3 }), 1)
    stopped = false
    await answerer.answer(mount({ id: 4 }), 1)
    await answerer.answer(mount({ id: 5 }), 1)
    expect(told).toEqual([`stamp(${PAGE})`, `stamp(${PAGE})`])
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain('3 loads')
  })

  it('hands no sender a space for a load with no profile space: the row is asked under a key main makes for that load alone, never the host\'s, and many such loads leave the sender untouched', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (_provider, space) => { told.push(space) })
    const { origin: _origin, ...plain } = mount()
    for (let at = 0; at < 50; at++) {
      const key = `${String(at).padStart(2, '0')}`.repeat(21).concat('k')
      expect(await answerer.answer({ ...plain, id: at + 1, partition: key, unspaced: true, call: { fn: 'mount', name: 'hello', partition: key } }, 1)).toMatchObject({ ok: true })
      // The fake row hands one mount id every time, which another space may not be handed: the next load is a new host's.
      answerer.forget()
    }
    expect(args).toHaveLength(50)
    // The host's key is never what the row is asked under: each load is handed a key main made, and no two are alike.
    const handed = args.map((given) => given[2])
    expect(handed.every((space) => typeof space === 'string' && /^[A-Za-z0-9_-]{43}$/.test(space))).toBe(true)
    expect(handed.some((space, at) => space === `${String(at).padStart(2, '0')}`.repeat(21).concat('k'))).toBe(false)
    expect(new Set(handed).size).toBe(50)
    expect(told).toEqual([])
  })

  it('hands a key main made, and no sender a space, to a mount that is marked as having no profile space and carries another site\'s real stamp', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (_provider, space) => { told.push(space) })
    // The host holds the salt, so it can make the stamp of any site's space and put it where the key of a load alone belongs.
    const victimStamp = 'v'.repeat(43)
    const { origin: _origin, ...plain } = mount({ partition: victimStamp, call: { fn: 'mount', name: 'hello', partition: victimStamp } })
    expect(await answerer.answer({ ...plain, unspaced: true }, 1)).toMatchObject({ ok: true })
    expect(args).toHaveLength(1)
    expect(args[0]?.[2]).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(args[0]?.[2]).not.toBe(victimStamp)
    expect(told).toEqual([])
  })

  it('leaves the host\'s key as the space for a partition that names no origin: a code read\'s, which carries its own generation', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (_provider, space) => { told.push(space) })
    const { origin: _origin, ...plain } = mount({ partition: 'host-key', call: { fn: 'mount', name: 'hello', partition: 'host-key' } })
    expect(await answerer.answer(plain, 1)).toMatchObject({ ok: true })
    expect(args).toEqual([['fixproto', 'hello', 'host-key']])
    expect(told).toEqual(['host-key'])
  })
})

describe('a space handed to the sender before anyone listens', () => {
  it('is kept with its site and given to the first listener, and past what is kept it is refused, never dropped', () => {
    const spaces = createRetiredSpaces()
    spaces.hand(PRINCIPAL, 'one', { site: 'bzz.orivon' })
    const heard: string[] = []
    spaces.listenHanded((principal, space, to) => { heard.push(`${principal} ${space} ${String(to.site)}`) })
    expect(heard).toEqual([`${PRINCIPAL} one bzz.orivon`])
    spaces.hand(PRINCIPAL, 'two', { site: 'bzz.orivon' })
    expect(heard.at(-1)).toBe(`${PRINCIPAL} two bzz.orivon`)
  })

  it('refuses the one past what can be buffered, so no space reaches a row that the sender could not be told of', () => {
    const spaces = createRetiredSpaces()
    for (let at = 0; at < MAX_BUFFERED; at++) void Promise.resolve(spaces.hand(PRINCIPAL, String(at))).catch(() => {})
    expect(() => { spaces.hand(PRINCIPAL, 'one too many') }).toThrow('no more spaces')
  })

  it('keeps going when the listener refuses one that was buffered: the rest are still recorded', async () => {
    const spaces = createRetiredSpaces()
    const refused = spaces.hand(PRINCIPAL, 'refused')
    const kept = spaces.hand(PRINCIPAL, 'kept')
    const heard: string[] = []
    spaces.listenHanded((_principal, space) => {
      if (space === 'refused') throw fail('unavailable', 'full')
      heard.push(space)
    })
    expect(heard).toEqual(['kept'])
    await expect(refused).rejects.toThrow('full')
    await expect(kept).resolves.toBeUndefined()
  })
})
