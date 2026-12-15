import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { callerHash, createFeedLimits, DAY_MS, MAX_FEED_WRITES_PER_DAY } from '../feed-limits.js'
import type { LimitVault } from '../feed-limits.js'

const SITE = 'code:https://garden.example'
const OTHER = 'code:https://shop.example'
const BATCH = 'ab'.repeat(32)
const OTHER_BATCH = 'cd'.repeat(32)
const NOW = 1_700_000_000_000
const ref = (n: number): string => n.toString(16).padStart(64, '0')
let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-feed-limits-'))
  path = join(dir, 'swarm-feed-keys.json')
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const sealedVault = (): LimitVault => createCredentialVault({ path, storage: createFakeKeyring() })
const countsId = (caller: string): string => `fb-${callerHash(caller)}`

/** Stamps `times` writes of `caller` on `batch`, all at `at`, and answers how each ended. */
async function stampAll (limits: ReturnType<typeof createFeedLimits>, caller: string, batch: string, times: number, at = NOW): Promise<string[]> {
  const ended: string[] = []
  for (let i = 0; i < times; i += 1) ended.push(await limits.stamp(caller, batch, at))
  return ended
}

describe('a count the browser refused to read', () => {
  it('is `refused`, never `unreadable`, and stamps nothing and leaves the record as it is', async () => {
    const inner = sealedVault()
    await createFeedLimits(inner).stamp(SITE, BATCH, NOW)
    const before = await inner.get(countsId(SITE))
    const refusing: LimitVault = { ...inner, read: async () => ({ state: 'refused' }) }
    expect(await createFeedLimits(refusing).stamp(SITE, BATCH, NOW)).toBe('refused')
    expect(await inner.get(countsId(SITE))).toBe(before)
    expect(await createFeedLimits(inner).stamp(SITE, BATCH, NOW)).toBe('ok')
  })
})

describe('the writes a caller may stamp on a batch in a day', () => {
  it('are counted up to the bound, and the one after it is refused and counted no further', async () => {
    const limits = createFeedLimits(sealedVault())
    expect(await stampAll(limits, SITE, BATCH, MAX_FEED_WRITES_PER_DAY)).toEqual(Array.from({ length: MAX_FEED_WRITES_PER_DAY }, () => 'ok'))
    expect(await limits.stamp(SITE, BATCH, NOW)).toBe('over')
    expect(await limits.stamp(SITE, BATCH, NOW + 1_000)).toBe('over')
  })

  it('are the caller\'s alone: another caller, and another batch of the same caller, keep their own', async () => {
    const limits = createFeedLimits(sealedVault())
    await stampAll(limits, SITE, BATCH, MAX_FEED_WRITES_PER_DAY)
    expect(await limits.stamp(SITE, BATCH, NOW)).toBe('over')
    expect(await limits.stamp(OTHER, BATCH, NOW)).toBe('ok')
    expect(await limits.stamp(SITE, OTHER_BATCH, NOW)).toBe('ok')
  })

  it('stay counted across a restart', async () => {
    await stampAll(createFeedLimits(sealedVault()), SITE, BATCH, MAX_FEED_WRITES_PER_DAY)
    expect(await createFeedLimits(sealedVault()).stamp(SITE, BATCH, NOW + 60_000)).toBe('over')
  })

  it('are forgotten once a day has passed since each, and not before', async () => {
    const limits = createFeedLimits(sealedVault())
    await stampAll(limits, SITE, BATCH, MAX_FEED_WRITES_PER_DAY)
    expect(await limits.stamp(SITE, BATCH, NOW + DAY_MS - 1)).toBe('over')
    expect(await limits.stamp(SITE, BATCH, NOW + DAY_MS)).toBe('ok')
    expect(await limits.stamp(SITE, BATCH, NOW + DAY_MS)).toBe('ok')
  })

  it('are not held for more than a day by a clock that was set back', async () => {
    const limits = createFeedLimits(sealedVault())
    await stampAll(limits, SITE, BATCH, MAX_FEED_WRITES_PER_DAY, NOW + 30 * DAY_MS)
    expect(await limits.stamp(SITE, BATCH, NOW)).toBe('over')
    expect(await limits.stamp(SITE, BATCH, NOW + DAY_MS)).toBe('ok')
  })

  it('are counted once each when many are made at once', async () => {
    const limits = createFeedLimits(sealedVault())
    const ended = await Promise.all(Array.from({ length: MAX_FEED_WRITES_PER_DAY + 5 }, async () => await limits.stamp(SITE, BATCH, NOW)))
    expect(ended.filter((each) => each === 'ok')).toHaveLength(MAX_FEED_WRITES_PER_DAY)
    expect(ended.filter((each) => each === 'over')).toHaveLength(5)
  })

  it('are not counted when the count could not be kept, and the write is refused', async () => {
    const vault = sealedVault()
    let keeping = false
    const limits = createFeedLimits({ ...vault, put: async (id, secret) => keeping && await vault.put(id, secret) })
    expect(await limits.stamp(SITE, BATCH, NOW)).toBe('failed')
    keeping = true
    expect(await stampAll(limits, SITE, BATCH, MAX_FEED_WRITES_PER_DAY)).toEqual(Array.from({ length: MAX_FEED_WRITES_PER_DAY }, () => 'ok'))
  })

  it('keep the members they do not know, and the counts of batches they do not read, when they write', async () => {
    const vault = sealedVault()
    await vault.put(countsId(SITE), JSON.stringify({ v: 1, later: { kept: 'yes' }, batches: { ['11'.repeat(8)]: 'a count from a later version' } }))
    expect(await createFeedLimits(vault).stamp(SITE, BATCH, NOW)).toBe('ok')
    const after = JSON.parse(await vault.get(countsId(SITE)) ?? '{}') as { later: unknown, batches: Record<string, unknown> }
    expect(after.later).toEqual({ kept: 'yes' })
    expect(after.batches['11'.repeat(8)]).toBe('a count from a later version')
    expect(Object.keys(after.batches)).toHaveLength(2)
  })

  it('are kept for the newest few batches only', async () => {
    const vault = sealedVault()
    const limits = createFeedLimits(vault)
    for (let i = 0; i < 12; i += 1) await limits.stamp(SITE, ref(i), NOW + i)
    const after = JSON.parse(await vault.get(countsId(SITE)) ?? '{}') as { batches: Record<string, unknown> }
    expect(Object.keys(after.batches)).toHaveLength(8)
  })

  it('are not read from a record this version cannot read: the write is refused and the bytes are kept', async () => {
    for (const secret of ['not json', JSON.stringify({ v: 2, batches: {} }), JSON.stringify([1]), JSON.stringify({ v: 1, batches: 'x' }), JSON.stringify({ v: 1, batches: [] }), JSON.stringify({ v: 1, batches: { [(await probeKey())]: 'x' } }), JSON.stringify({ v: 1, batches: { [(await probeKey())]: [1, 'two'] } })]) {
      const vault = sealedVault()
      await vault.put(countsId(SITE), secret)
      const limits = createFeedLimits(vault)
      expect(await limits.stamp(SITE, BATCH, NOW), secret).toBe('unreadable')
      expect(await vault.get(countsId(SITE))).toBe(secret)
      await vault.remove(countsId(SITE))
    }
  })

  it('are not read from a record the secret store holds and will not give back', async () => {
    const vault: LimitVault = { ...sealedVault(), has: () => true, get: async () => undefined, read: async () => ({ state: 'unreadable' }) }
    expect(await createFeedLimits(vault).stamp(SITE, BATCH, NOW)).toBe('unreadable')
  })

  it('are unreadable over the browser\'s own vault when its keyring answers and cannot open the record, and refused when it does not answer, and stamp nothing', async () => {
    expect(await createFeedLimits(sealedVault()).stamp(SITE, BATCH, NOW)).toBe('ok')
    const sealedBytes = readFileSync(path, 'utf8')
    const failing = (up: boolean): ReturnType<typeof createFakeKeyring> => ({ ...createFakeKeyring(), isAsyncEncryptionAvailable: async () => up, decryptStringAsync: async () => { throw new Error('could not decrypt') } })
    for (const [up, ended] of [[true, 'unreadable'], [false, 'refused']] as const) {
      expect(await createFeedLimits(createCredentialVault({ path, storage: failing(up) })).stamp(SITE, BATCH, NOW)).toBe(ended)
      expect(readFileSync(path, 'utf8')).toBe(sealedBytes)
    }
  })

  it('are kept sealed: no file names the caller, the batch or a time', async () => {
    await createFeedLimits(sealedVault()).stamp(SITE, BATCH, NOW)
    const file = readFileSync(path, 'utf8')
    for (const text of [SITE, 'garden.example', BATCH, String(NOW)]) expect(file).not.toContain(text)
  })
})

/** The key the record names a batch by, as the module derives it: found by stamping on a vault of its own and reading back. */
async function probeKey (): Promise<string> {
  const seen: string[] = []
  const vault = sealedVault()
  await createFeedLimits({ ...vault, put: async (id, secret) => { seen.push(secret); return await vault.put(id, secret) } }).stamp(SITE, BATCH, NOW)
  return Object.keys((JSON.parse(seen[0] ?? '{}') as { batches: Record<string, unknown> }).batches)[0] ?? ''
}

describe('forgetting the records of a caller', () => {
  it('removes the caller\'s count, and no other caller\'s, across a restart', async () => {
    const vault = sealedVault()
    const limits = createFeedLimits(vault)
    await limits.stamp(SITE, BATCH, NOW)
    await limits.stamp(OTHER, BATCH, NOW)
    await limits.dropCaller(SITE)
    expect(sealedVault().has(countsId(SITE))).toBe(false)
    expect(sealedVault().has(countsId(OTHER))).toBe(true)
  })

  it('removes a record it cannot read, and says so when it could not be removed', async () => {
    const vault = sealedVault()
    await vault.put(countsId(SITE), 'a record from a later version')
    const failing: LimitVault = { ...vault, remove: async () => { throw new Error('disk') } }
    await expect(createFeedLimits(failing).dropCaller(SITE)).rejects.toThrow('disk')
    expect(vault.has(countsId(SITE))).toBe(true)
    await createFeedLimits(vault).dropCaller(SITE)
    expect(vault.has(countsId(SITE))).toBe(false)
  })
})
