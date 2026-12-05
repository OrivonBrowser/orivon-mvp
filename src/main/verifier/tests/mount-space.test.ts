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
import { CodePartitions, codePartition } from '../code-partitions.js'
import { createProtocolAnswerer } from '../protocol-answerer.js'
import { MAX_BUFFERED, createRetiredSpaces } from '../retired-spaces.js'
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
    expect(first).toBe(requests.verifierCodePartition(PAGE, PAGE))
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

  it('records the site as one whose partitions a Delete retires, before the space is handed out', () => {
    const noted: string[] = []
    const requests = requestsOver(() => 0, () => undefined, (principal) => { noted.push(principal) })
    requests.verifierMountSpace(PAGE)
    expect(noted).toEqual([PAGE])
  })

  it('is refused, naming nothing, when the store cannot name the site\'s partition', () => {
    const requests = requestsOver(() => { throw new Error('code storage is stopped') })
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
const mount = (over: Partial<Message> = {}): Message => ({
  type: 'protocol-call', id: 1, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'host-key', deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition: 'host-key' }, origin: PAGE,
  ...over
})

describe('a mount that names a page\'s origin', () => {
  function answering (spaceOf: (origin: string, route: string) => { space: string, site?: string }, handed: (provider: string, space: string, site?: string) => void) {
    const args: unknown[][] = []
    const answerer = createProtocolAnswerer({
      call: async (_principal, _code, _fn, given) => { args.push([...given]); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } },
      providerOf: (handle, scheme) => handle === HANDLE && scheme === 'fixproto' ? PRINCIPAL : undefined,
      spaceOf: (origin, route) => spaceOf(origin, route),
      handed
    })
    return { answerer, args }
  }

  it('hands the row the stamp of the page and its site, never the host\'s key, and tells the sender the same', async () => {
    const told: string[] = []
    const { answerer, args } = answering((origin, route) => ({ space: `stamp(${origin},${route})`, site: 'bzz.orivon' }), (provider, space, site) => { told.push(`${provider} ${space} ${String(site)}`) })
    expect(await answerer.answer(mount(), 1)).toMatchObject({ ok: true })
    expect(args).toEqual([['fixproto', 'hello', `stamp(${PAGE},direct)`]])
    expect(told).toEqual([`${PRINCIPAL} stamp(${PAGE},direct) bzz.orivon`])
    await answerer.answer(mount({ id: 2, route: 'nym' }), 1)
    expect(args.at(-1)?.[2]).toBe(`stamp(${PAGE},nym)`)
  })

  it('is answered `unavailable`, and the row is not asked, when the sender refuses the keep', async () => {
    const { answerer, args } = answering((origin) => ({ space: `stamp(${origin})` }), () => { throw fail('unavailable', 'the integration holds as much for this site as it may') })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(args).toEqual([])
  })

  it('is answered `unavailable`, and the row is not asked, when the browser cannot name the site\'s space', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('code storage is stopped') }, (_provider, space) => { told.push(space) })
    expect(await answerer.answer(mount(), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(args).toEqual([])
    expect(told).toEqual([])
  })

  it('leaves the host\'s key as the space for a partition that names no origin: a code read\'s, which carries its own generation', async () => {
    const told: string[] = []
    const { answerer, args } = answering(() => { throw new Error('never asked') }, (_provider, space) => { told.push(space) })
    const { origin: _origin, ...plain } = mount()
    expect(await answerer.answer(plain, 1)).toMatchObject({ ok: true })
    expect(args).toEqual([['fixproto', 'hello', 'host-key']])
    expect(told).toEqual(['host-key'])
  })
})

describe('a space handed to the sender before anyone listens', () => {
  it('is kept with its site and given to the first listener, and past what is kept it is refused, never dropped', () => {
    const spaces = createRetiredSpaces()
    spaces.hand(PRINCIPAL, 'one', 'bzz.orivon')
    const heard: string[] = []
    spaces.listenHanded((principal, space, site) => { heard.push(`${principal} ${space} ${String(site)}`) })
    expect(heard).toEqual([`${PRINCIPAL} one bzz.orivon`])
    spaces.hand(PRINCIPAL, 'two', 'bzz.orivon')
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
