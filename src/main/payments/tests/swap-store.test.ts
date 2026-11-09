import { chmodSync, closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BIP84, BIP86, ownAddress } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { MAX_SWAPS, openSwapStore, SWAP_ASIDE_PREFIX, SWAP_FILE, SWAP_READ_AGAIN_MS, SWAPS_BLOCKED_WORDS } from '../swap-store.js'
import type { SwapStoreProblem } from '../swap-store.js'
import { record } from './swap-records.js'

/** Whether the system can be made to refuse a file or a folder to its owner: a root user and Windows cannot. */
const canRefuseAccess = process.platform !== 'win32' && process.getuid?.() !== 0

const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-boltz-swaps-'))

const open = (dir: string | undefined, now = () => 1_800_000_000_000): ReturnType<typeof openSwapStore> => openSwapStore({ ...(dir === undefined ? {} : { dir }), now, log: () => {} })

describe('the swaps kept for a refund', () => {
  it('finds a swap by the address it locks to, after a restart', async () => {
    const dir = dirOf()
    await open(dir).save(record(1))
    const again = open(dir)
    expect(again.find(record(1).address)).toEqual(record(1))
    expect(again.find(record(2).address)).toBeUndefined()
  })

  it('hands out each refund index once, in order, and has written the next one before it returns', () => {
    const dir = dirOf()
    const store = open(dir)
    expect([store.takeIndex(), store.takeIndex(), store.takeIndex()]).toEqual([0, 1, 2])
    expect(JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8')).nextIndex).toBe(3)
    expect(open(dir).takeIndex()).toBe(3)
  })

  it('writes the file for the person alone', async () => {
    const dir = dirOf()
    await open(dir).save(record(1))
    expect(readdirSync(dir)).toEqual([SWAP_FILE])
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8')).toContain('swap0001')
  })

  it('keeps nothing and finds what it was given in memory when it has no folder', async () => {
    const store = open(undefined)
    expect(store.takeIndex()).toBe(0)
    await store.save(record(1))
    expect(store.find(record(1).address)?.id).toBe('swap0001')
  })

  it('refuses a second swap with the same id or the same address', async () => {
    const store = open(dirOf())
    await store.save(record(1))
    await expect(store.save(record(1))).rejects.toThrow()
    await expect(store.save(record(2, { address: record(1).address }))).rejects.toThrow()
  })

  it('fails the save when the disk refuses it, so no swap goes on without its record', async () => {
    const dir = dirOf()
    const store = open(dir)
    chmodSync(dir, 0o500)
    try {
      await expect(store.save(record(1))).rejects.toThrow()
      expect(() => store.takeIndex()).toThrow()
    } finally {
      chmodSync(dir, 0o700)
    }
  })

  // Filling the store is MAX_SWAPS atomic writes to disk: about 2 s on an idle machine, past vitest's 5 s beside a full suite.
  it('drops the oldest settled swap to make room, and refuses a new one when none is settled', async () => {
    const store = open(dirOf())
    for (let n = 0; n < MAX_SWAPS; n++) await store.save(record(n))
    await expect(store.save(record(MAX_SWAPS))).rejects.toThrow()
    store.settle('swap0003')
    await store.save(record(MAX_SWAPS))
    expect(store.find(record(3).address)).toBeUndefined()
    expect(store.find(record(MAX_SWAPS).address)).toBeDefined()
    expect(store.find(record(4).address)).toBeDefined()
  }, 30_000)

  it('does not forget a swap that is settled until the room is needed', async () => {
    const dir = dirOf()
    const store = open(dir)
    await store.save(record(1))
    store.settle('swap0001')
    expect(open(dir).find(record(1).address)).toMatchObject({ id: 'swap0001', settledAt: 1_800_000_000_000 })
  })
})

describe('the Account a swap was made with', () => {
  it('is kept with the swap and read back after a restart', async () => {
    const dir = dirOf()
    await open(dir).save(record(1, { account: 'Savings from shop.example' }))
    expect(open(dir).find(record(1).address)).toMatchObject({ id: 'swap0001', account: 'Savings from shop.example' })
  })

  it('is absent from a swap written without it, which is read as it always was', async () => {
    const dir = dirOf()
    await open(dir).save(record(1))
    expect(JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8')).swaps[0]).not.toHaveProperty('account')
    expect(open(dir).find(record(1).address)).toEqual(record(1))
  })

  it('is dropped when it is an empty text, which says nothing, and the swap stays readable for its refund', async () => {
    const dir = dirOf()
    await open(dir).save(record(1))
    const text = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    text.swaps[0].account = ''
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify(text))
    const found = open(dir).find(record(1).address)
    expect(found).toEqual(record(1))
    expect(found).not.toHaveProperty('account')
  })

  it.each([
    ['a number', 7],
    ['a text over the bound', 'x'.repeat(121)]
  ])('makes the record one this version keeps as written, unread, when it is %s', async (_name, account) => {
    const dir = dirOf()
    await open(dir).save(record(1))
    const text = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    text.swaps[0].account = account
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify(text))
    const store = open(dir)
    expect(store.find(record(1).address)).toBeUndefined()
    expect(store.kept()).toBe(1)
  })
})

describe('the address a refund pays', () => {
  const fresh = { refundAddress: ownAddress(BIP84(7), 'p2wpkh'), refundAddressPath: BIP84(7) }
  const edited = async (change: Record<string, unknown>): Promise<ReturnType<typeof openSwapStore>> => {
    const dir = dirOf()
    await open(dir).save(record(1, fresh))
    const text = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    Object.assign(text.swaps[0], change)
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify(text))
    return open(dir)
  }

  it('is kept with the swap, so a restart refunds to the same address, and the file is written as version 2', async () => {
    const dir = dirOf()
    await open(dir).save(record(1, fresh))
    expect(JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8')).version).toBe(2)
    expect(open(dir).find(record(1).address)).toEqual(record(1, fresh))
  })

  it('reads a version 1 file, whose swaps have no refund address, and sets nothing aside: they refund to the address that funded their lockup', async () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 1, nextIndex: 5, swaps: [record(1)], unreadable: [] }))
    const store = open(dir)
    expect(store.find(record(1).address)).toEqual(record(1))
    expect(store.find(record(1).address)).not.toHaveProperty('refundAddress')
    expect(readdirSync(dir)).toEqual([SWAP_FILE])
    expect(store.takeIndex()).toBe(5)
    await store.save(record(2, fresh))
    const rewritten = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    expect(rewritten.version).toBe(2)
    expect(open(dir).find(record(1).address)).toEqual(record(1))
    expect(open(dir).find(record(2).address)).toEqual(record(2, fresh))
  })

  it('is read for a taproot address on a taproot path too', async () => {
    const dir = dirOf()
    await open(dir).save(record(1, { refundAddress: ownAddress(BIP86(2), 'p2tr'), refundAddressPath: BIP86(2) }))
    expect(open(dir).find(record(1).address)).toMatchObject({ refundAddress: ownAddress(BIP86(2), 'p2tr'), refundAddressPath: BIP86(2) })
  })

  it.each([
    ['an address without its path', { refundAddressPath: undefined }],
    ['a path without its address', { refundAddress: undefined }],
    ['an address that is not one', { refundAddress: 'hello' }],
    ['an address of another network', { refundAddress: ownAddress(BIP84(7), 'p2wpkh', 'regtest') }],
    ['a base58 address', { refundAddress: '1BoatSLRHtKNngkdXEeobR76b53LETtpyT' }],
    ['a path that is not one', { refundAddressPath: 'm/84/0/0/0/7' }],
    ['a path of the other coin type', { refundAddressPath: BIP84(7, 0, 1) }],
    ['a path of the refund chain', { refundAddressPath: "m/84'/0'/0'/2/7" }],
    ['a taproot path for a native segwit address', { refundAddressPath: BIP86(7) }],
    ['a path that is not text', { refundAddressPath: 7 }]
  ])('is never acted on when the record has %s', async (_name, change) => {
    const store = await edited(change)
    expect(store.find(record(1).address)).toBeUndefined()
  })
})

describe('keeping the address a refund pays once the swap is made', () => {
  const change = { refundAddress: ownAddress(BIP84(7), 'p2wpkh'), refundAddressPath: BIP84(7) }

  it('is written before it returns, so a restart finds the same address, and the rest of the record is as it was', async () => {
    const dir = dirOf()
    const store = open(dir)
    await store.save(record(1))
    await store.save(record(2))
    store.update(record(1).id, change)
    expect(store.find(record(1).address)).toEqual(record(1, change))
    expect(open(dir).find(record(1).address)).toEqual(record(1, change))
    expect(open(dir).find(record(2).address)).toEqual(record(2))
  })

  it('works in memory when there is no folder', async () => {
    const store = open(undefined)
    await store.save(record(1))
    store.update(record(1).id, change)
    expect(store.find(record(1).address)).toEqual(record(1, change))
  })

  it('refuses a swap that is not kept, a swap that holds an address already, and a pair that does not fit the swap, and changes nothing', async () => {
    const store = open(dirOf())
    await store.save(record(1))
    await store.save(record(2, { network: 'regtest' }))
    expect(() => { store.update('nosuchswap', change) }).toThrow('not kept')
    expect(() => { store.update(record(1).id, { ...change, refundAddressPath: BIP84(7, 0, 1) }) }).toThrow('does not fit')
    expect(() => { store.update(record(1).id, { ...change, refundAddress: 'hello' }) }).toThrow('does not fit')
    expect(() => { store.update(record(2).id, change) }).toThrow('does not fit')
    expect(store.find(record(1).address)).toEqual(record(1))
    store.update(record(1).id, change)
    expect(() => { store.update(record(1).id, { refundAddress: ownAddress(BIP84(8), 'p2wpkh'), refundAddressPath: BIP84(8) }) }).toThrow('already holds')
    expect(store.find(record(1).address)).toEqual(record(1, change))
  })

  it.skipIf(!canRefuseAccess)('leaves the record as it was, and throws, when the file cannot be written', async () => {
    const dir = dirOf()
    const store = open(dir)
    await store.save(record(1))
    chmodSync(dir, 0o500)
    try {
      expect(() => { store.update(record(1).id, change) }).toThrow()
      expect(store.find(record(1).address)).toEqual(record(1))
    } finally {
      chmodSync(dir, 0o700)
    }
  })
})

describe('a file that cannot be read', () => {
  it('is copied whole when it is no JSON at all, and the store starts empty, never acting on a part of it', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), '{"version":9')
    const store = open(dir)
    expect(store.find(record(1).address)).toBeUndefined()
    expect(readdirSync(dir).filter((name) => name.startsWith(SWAP_ASIDE_PREFIX))).toHaveLength(1)
  })

  it.skipIf(!canRefuseAccess)('is left as it is when no copy of it can be kept: the store writes nothing over it, and says so', async () => {
    const dir = dirOf()
    const text = '{"version":9'
    writeFileSync(join(dir, SWAP_FILE), text)
    const logged: string[] = []
    chmodSync(dir, 0o500)
    let store: ReturnType<typeof openSwapStore>
    try {
      store = openSwapStore({ dir, now: () => 1_800_000_000_000, log: (message) => { logged.push(message) } })
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(logged.join('\n')).toContain('no copy of it could be kept')
    await expect(store.save(record(1))).rejects.toThrow('nothing is written over it')
    expect(() => store.takeIndex()).toThrow('nothing is written over it')
    expect(readFileSync(join(dir, SWAP_FILE), 'utf8')).toBe(text)
  })

  it.skipIf(!canRefuseAccess)('is left as it is when it cannot be read either, since it is not known what it holds', async () => {
    const dir = dirOf()
    const text = JSON.stringify({ version: 2, nextIndex: 3, swaps: [record(1)], unreadable: [] })
    const path = join(dir, SWAP_FILE)
    writeFileSync(path, text)
    const logged: string[] = []
    chmodSync(path, 0o000)
    let store: ReturnType<typeof openSwapStore>
    try {
      store = openSwapStore({ dir, now: () => 1_800_000_000_000, log: (message) => { logged.push(message) } })
    } finally {
      chmodSync(path, 0o600)
    }
    expect(logged.join('\n')).toContain('could not be read')
    await expect(store.save(record(2))).rejects.toThrow('nothing is written over it')
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  it('does not give out a refund key a file the person set aside had used', () => {
    const dir = dirOf()
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 7, swaps: [{ refundIndex: 11 }] }))
    const store = open(dir)
    expect(store.setAside().ok).toBe(true)
    expect(store.takeIndex()).toBeGreaterThanOrEqual(12)
    const broken = dirOf()
    writeFileSync(join(broken, SWAP_FILE), JSON.stringify({ version: 3, nextIndex: 7, swaps: [] }))
    const other = open(broken)
    expect(other.setAside().ok).toBe(true)
    expect(other.takeIndex()).toBe(7)
  })

  it('keeps the readable swaps, and the record it cannot read as text, when one record has a field of the wrong shape', async () => {
    const dir = dirOf()
    const first = open(dir)
    await first.save(record(1))
    await first.save(record(2))
    const text = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    text.swaps[1].refundPublicKey = 'not a key'
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify(text))
    const store = open(dir)
    expect(store.find(record(1).address)?.id).toBe('swap0001')
    expect(store.find(record(2).address)).toBeUndefined()
    await store.save(record(3))
    const written = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    expect(written.swaps.map((swap: { id: string }) => swap.id)).toEqual(['swap0001', 'swap0002', 'swap0003'])
    expect(written.swaps[1].refundPublicKey).toBe('not a key')
    expect(written).not.toHaveProperty('unreadable')
  })

  it.each([
    ['a refund index above the range of a key', { refundIndex: 2 ** 31 }],
    ['a network that does not exist', { network: 'testnet' }],
    ['an invoice that is not one', { invoice: 'hello' }],
    ['a payment hash of the wrong length', { paymentHash: 'ab' }],
    ['a timeout of zero', { timeoutBlockHeight: 0 }],
    ['an amount with a fraction', { expectedAmount: 1.5 }],
    ['a leaf that is not hex', { claimLeaf: 'zz' }]
  ])('does not read a record with %s', async (_name, change) => {
    const dir = dirOf()
    const first = open(dir)
    await first.save(record(1))
    const text = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    Object.assign(text.swaps[0], change)
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify(text))
    expect(open(dir).find(record(1).address)).toBeUndefined()
  })

  it('does not read a field this version does not write into the record', async () => {
    const dir = dirOf()
    await open(dir).save(record(1))
    const text = JSON.parse(readFileSync(join(dir, SWAP_FILE), 'utf8'))
    text.swaps[0].extra = 'x'
    writeFileSync(join(dir, SWAP_FILE), JSON.stringify(text))
    expect(open(dir).find(record(1).address)).toEqual(record(1))
  })
})

describe('a file that cannot be read now', () => {
  const SWAPS = JSON.stringify({ version: 2, nextIndex: 3, swaps: [record(1)], unreadable: [] })
  const path = (dir: string): string => join(dir, SWAP_FILE)
  /** A folder where the file should be: reading it fails the way a file another program holds open fails, on every system. */
  const lock = (dir: string): void => { mkdirSync(path(dir)) }
  const unlock = (dir: string, text: string): void => {
    rmSync(path(dir), { recursive: true })
    writeFileSync(path(dir), text)
  }

  it('is read again later in the run, no sooner than the wait, and the store then opens as it would have at the start', async () => {
    const dir = dirOf()
    lock(dir)
    let at = 1_800_000_000_000
    const logged: string[] = []
    const store = openSwapStore({ dir, now: () => at, log: (message) => { logged.push(message) } })
    expect(store.blocked()).toContain('could not be read')
    expect(store.find(record(1).address)).toBeUndefined()
    unlock(dir, SWAPS)
    at += SWAP_READ_AGAIN_MS - 1
    expect(store.find(record(1).address)).toBeUndefined()
    expect(store.blocked()).toBeDefined()
    at += 1
    expect(store.find(record(1).address)).toEqual(record(1))
    expect(store.blocked()).toBeUndefined()
    expect(logged.join('\n')).toContain('can be read again')
    expect(store.takeIndex()).toBe(3)
    await store.save(record(2))
    expect(JSON.parse(readFileSync(path(dir), 'utf8')).swaps.map((swap: { id: string }) => swap.id)).toEqual([record(1).id, record(2).id])
  })

  it('stays as it is, and is tried again at the next wait, while it still cannot be read', async () => {
    const dir = dirOf()
    lock(dir)
    let at = 1_800_000_000_000
    const store = openSwapStore({ dir, now: () => at, log: () => {} })
    at += SWAP_READ_AGAIN_MS
    expect(store.blocked()).toBeDefined()
    await expect(store.save(record(1))).rejects.toThrow('nothing is written over it')
    expect(() => store.takeIndex()).toThrow('nothing is written over it')
    expect(readdirSync(dir)).toEqual([SWAP_FILE])
    unlock(dir, SWAPS)
    at += SWAP_READ_AGAIN_MS
    expect(store.find(record(1).address)).toEqual(record(1))
  })

  it('never hands out a refund index twice: not one the file names, nor one a failed take spent', () => {
    const dir = dirOf()
    lock(dir)
    let at = 1_800_000_000_000
    const store = openSwapStore({ dir, now: () => at, log: () => {} })
    for (let spent = 0; spent < 6; spent += 1) expect(() => store.takeIndex()).toThrow()
    unlock(dir, JSON.stringify({ version: 2, nextIndex: 3, swaps: [record(7)], unreadable: [] }))
    at += SWAP_READ_AGAIN_MS
    const handed = [store.takeIndex(), store.takeIndex(), store.takeIndex()]
    expect(new Set(handed).size).toBe(3)
    expect(Math.min(...handed)).toBeGreaterThan(7)
    expect(open(dir).takeIndex()).toBeGreaterThan(Math.max(...handed))
  })

  it('does not hand out an index a file cut short named, when it is read again after the start', () => {
    const dir = dirOf()
    lock(dir)
    let at = 1_800_000_000_000
    const store = openSwapStore({ dir, now: () => at, log: () => {} })
    expect(() => store.takeIndex()).toThrow()
    unlock(dir, '{"version":2,"nextIndex":41,"swaps":[{"id":"swap0009","refundIndex":55,"inv')
    at += SWAP_READ_AGAIN_MS
    expect(store.takeIndex()).toBeGreaterThanOrEqual(56)
    expect(readdirSync(dir).filter((name) => name.startsWith(SWAP_ASIDE_PREFIX))).toHaveLength(1)
  })

  it('is left as it is, with no key handed out, when it is too large to be read for the keys it used', () => {
    const dir = dirOf()
    const big = path(dir)
    closeSync(openSync(big, 'w'))
    truncateSync(big, 33_554_433)
    const store = open(dir)
    expect(store.blocked()).toContain('too large')
    expect(() => store.takeIndex()).toThrow('nothing is written over it')
    expect(statSync(big).size).toBe(33_554_433)
    expect(readdirSync(dir)).toEqual([SWAP_FILE])
  })

  it('says it is blocked once while nothing changes, not at each read that fails again', () => {
    const dir = dirOf()
    lock(dir)
    let at = 1_800_000_000_000
    const logged: string[] = []
    const store = openSwapStore({ dir, now: () => at, log: (message) => { logged.push(message) } })
    for (let wait = 0; wait < 4; wait += 1) {
      at += SWAP_READ_AGAIN_MS
      expect(store.blocked()).toBeDefined()
    }
    expect(logged).toHaveLength(1)
    unlock(dir, SWAPS)
    at += SWAP_READ_AGAIN_MS
    expect(store.blocked()).toBeUndefined()
    expect(logged).toHaveLength(2)
  })

  it('notes the problem for a report in fixed words, when it is found and each time something is refused for it, and a healthy store notes nothing', async () => {
    const dir = dirOf()
    lock(dir)
    const notes: SwapStoreProblem[] = []
    const store = openSwapStore({ dir, now: () => 1_800_000_000_000, log: () => {}, noteProblem: (problem) => { notes.push(problem) } })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ summary: SWAPS_BLOCKED_WORDS, code: 'swaps-unreadable' })
    await expect(store.save(record(1))).rejects.toThrow()
    expect(() => store.takeIndex()).toThrow()
    expect(notes).toHaveLength(3)
    expect(SWAPS_BLOCKED_WORDS).toContain('writes nothing over it')
    expect(notes.map((note) => note.summary).join('\n')).not.toContain(dir)
    const healthy: SwapStoreProblem[] = []
    const fine = openSwapStore({ dir: dirOf(), now: () => 1, log: () => {}, noteProblem: (problem) => { healthy.push(problem) } })
    expect(fine.blocked()).toBeUndefined()
    await fine.save(record(1))
    expect(healthy).toEqual([])
  })

  it.skipIf(!canRefuseAccess)('notes a file it could not set aside under a code of its own', () => {
    const dir = dirOf()
    writeFileSync(path(dir), '{"version":9')
    const notes: SwapStoreProblem[] = []
    chmodSync(dir, 0o500)
    try {
      openSwapStore({ dir, now: () => 1_800_000_000_000, log: () => {}, noteProblem: (problem) => { notes.push(problem) } })
    } finally {
      chmodSync(dir, 0o700)
    }
    expect(notes).toMatchObject([{ code: 'swaps-not-copied' }])
  })
})
