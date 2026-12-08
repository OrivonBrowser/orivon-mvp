import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { callerHash } from '../../../publisher/feed-limits.js'
import type { FeedVault } from '../../../publisher/feed-keys.js'
import { NOT_NOW, PUBLISH, TARGET_TITLE } from '../yes-sheet.js'
import { BATCH, call, CID, kit, OWN_SHOWN, REFERENCE, SITE, stamp } from './kit.js'
import type { Kit } from './kit.js'

const TARGET = 'cd'.repeat(32)
const OTHER_TARGET = 'ee'.repeat(32)
const OTHER_SITE = 'code:https://shop.example'
let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-feed-target-'))
  path = join(dir, 'swarm-feed-keys.json')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const sealedVault = (): FeedVault => createCredentialVault({ path, storage: createFakeKeyring() })

async function withFeed (options: Parameters<typeof kit>[0] = {}): Promise<Kit> {
  const k = kit({ vault: sealedVault(), ...options })
  await k.publisher.feedCreate(call(), 'site')
  return k
}

/** The sheets of `k` that ask about a feed's target. */
const targetSheets = (k: Kit): typeof k.asked => k.asked.filter((spec) => spec.title === TARGET_TITLE)

describe('a feed update to a reference that was not uploaded from this computer', () => {
  it('asks first, naming the feed and the reference, and says it was not uploaded here; the node has heard nothing yet', async () => {
    const k = await withFeed()
    let heard = -1
    k.onAsk = () => { heard = k.node.updates.length }
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(heard).toBe(0)
    const sheet = targetSheets(k)[0]
    expect(sheet).toMatchObject({ kind: 'consent', warning: true, title: TARGET_TITLE, origin: 'garden.example', buttons: ['Not now', 'Point the feed'] })
    expect(sheet?.facts?.join('\n')).toContain(`${TARGET.slice(0, 8)}...${TARGET.slice(-4)}`)
    expect(JSON.stringify(sheet)).not.toContain(TARGET)
    expect(`${sheet?.message ?? ''} ${sheet?.facts?.join(' ') ?? ''}`).toMatch(/did not upload from this computer.*Not uploaded from this computer/s)
    expect(k.stats.reading().sheet).toMatchObject({ 'target-asked': 1 })
  })

  it('sends nothing on Not now: no post, no index moved, no pending mark, nothing counted against the day', async () => {
    const k = await withFeed()
    k.answer = NOT_NOW
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'denied', message: expect.stringContaining('chose not to') as string })
    expect(k.node.updates).toHaveLength(0)
    const found = await k.feeds.find(SITE, 'site')
    expect(found.state === 'ok' && [found.record.next, found.record.pending]).toEqual([0n, undefined])
    expect(k.stats.reading().feedUpdates).toMatchObject({ declined: 1 })
    const counts = JSON.parse(await sealedVault().get(`fb-${callerHash(SITE)}`) ?? '{}') as { batches: Record<string, number[]> }
    expect(Object.values(counts.batches).flat()).toHaveLength(1)
  })

  it('asks again after Not now, because only a yes is kept', async () => {
    const k = await withFeed()
    k.answer = NOT_NOW
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toBeDefined()
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toBeDefined()
    expect(targetSheets(k)).toHaveLength(2)
    k.answer = PUBLISH
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
  })

  it('writes the update after a yes, signed as any other, and asks no more for that caller and reference', async () => {
    const k = await withFeed()
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(1)
    expect(targetSheets(k)).toHaveLength(1)
    expect(k.node.updates).toHaveLength(2)
    expect((await k.publisher.feedUpdate(call(), 'site', OTHER_TARGET)).index).toBe(2)
    expect(targetSheets(k)).toHaveLength(2)
  })

  it('is asked for each caller: a yes of one site is not one of another', async () => {
    const k = await withFeed()
    await k.publisher.feedCreate(call({ caller: OTHER_SITE }), 'site')
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    await k.publisher.feedUpdate(call({ caller: OTHER_SITE }), 'site', TARGET)
    expect(targetSheets(k)).toHaveLength(2)
  })

  it('is asked again after the site is retired, as a yes to an upload is', async () => {
    const k = await withFeed()
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    k.retirements = 1
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(targetSheets(k)).toHaveLength(2)
  })

  it('is asked once when two updates to it are made at once', async () => {
    const k = await withFeed()
    const both = await Promise.all([k.publisher.feedUpdate(call(), 'site', TARGET), k.publisher.feedUpdate(call(), 'site', TARGET)])
    expect(both.map((each) => each.index).sort()).toEqual([0, 1])
    expect(targetSheets(k)).toHaveLength(1)
  })

  it('stops with the call when the call ended while the sheet was up, and sends nothing', async () => {
    const k = await withFeed()
    const abort = new AbortController()
    const ended = k.publisher.feedUpdate(call({ signal: abort.signal }), 'site', TARGET)
    abort.abort()
    await expect(ended).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.updates).toHaveLength(0)
    expect(k.stats.reading().feedUpdates).toMatchObject({ stopped: 1 })
  })

  it('is not asked while there is no batch to write to, and not for a feed the caller does not have', async () => {
    const k = await withFeed()
    k.node.stampsNow = [stamp({ utilization: 16 })]
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    await expect(k.publisher.feedUpdate(call(), 'never-made', TARGET)).rejects.toMatchObject({ code: 'invalid' })
    await expect(k.publisher.feedUpdate(call({ caller: OTHER_SITE }), 'site', TARGET)).rejects.toMatchObject({ code: 'invalid' })
    expect(targetSheets(k)).toHaveLength(0)
  })

  it('names the person\'s own node on the sheet when the update goes through it, and a yes for the browser\'s node is not one for theirs', async () => {
    const k = await withFeed()
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    k.chosen = 'own'
    k.ownNode.stampsNow = [stamp()]
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    const sheets = targetSheets(k)
    expect(sheets).toHaveLength(2)
    expect(sheets[0]?.message).not.toContain(OWN_SHOWN)
    expect(sheets[1]?.message).toContain(`through your own Swarm node at ${OWN_SHOWN}`)
  })

  it('reads a sheet that could not be shown as Not now', async () => {
    const k = await withFeed()
    k.askFails = true
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'denied', message: expect.stringContaining('chose not to') as string })
    expect(k.node.updates).toHaveLength(0)
  })
})

describe('a feed update to a reference the caller uploaded', () => {
  it('asks nothing: the folder was kept by the caller, checked, and said yes to', async () => {
    const k = await withFeed()
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    const sheetsBefore = k.asked.length
    expect((await k.publisher.feedUpdate(call(), 'site', REFERENCE)).index).toBe(0)
    expect(k.asked).toHaveLength(sheetsBefore)
    expect(targetSheets(k)).toHaveLength(0)
  })

  it('is remembered across a restart', async () => {
    const k = await withFeed()
    await k.publisher.upload(call(), CID)
    const restarted = kit({ vault: sealedVault(), node: k.node })
    expect((await restarted.publisher.feedUpdate(call(), 'site', REFERENCE)).index).toBe(0)
    expect(restarted.asked).toHaveLength(0)
  })

  it('is asked for when another caller uploaded it, because the reference is not this caller\'s', async () => {
    const k = await withFeed()
    await k.publisher.upload(call({ caller: OTHER_SITE }), CID)
    expect(await k.feeds.uploaded(OTHER_SITE, REFERENCE)).toBe(true)
    await k.publisher.feedUpdate(call(), 'site', REFERENCE)
    expect(targetSheets(k)).toHaveLength(1)
  })

  it('is not noted when the upload failed, was declined or was stopped by the check', async () => {
    const failed = await withFeed()
    failed.node.uploadAnswer = async () => ({ ok: false, because: 'no-peer' })
    await expect(failed.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await failed.feeds.uploaded(SITE, REFERENCE)).toBe(false)
    expect(failed.vault.has(`fu-${callerHash(SITE)}`)).toBe(false)

    const declined = await withFeed()
    declined.answer = NOT_NOW
    expect(await declined.publisher.upload(call(), CID)).toEqual({ verdict: 'declined' })
    expect(await declined.feeds.uploaded(SITE, REFERENCE)).toBe(false)
    expect(declined.vault.has(`fu-${callerHash(SITE)}`)).toBe(false)

    const checked = await withFeed()
    checked.verdict = { ok: false, answer: 'dismissed', findings: [] }
    expect(await checked.publisher.upload(call(), CID)).toEqual({ verdict: 'dismissed' })
    expect(await checked.feeds.uploaded(SITE, REFERENCE)).toBe(false)
    expect(checked.vault.has(`fu-${callerHash(SITE)}`)).toBe(false)
  })

  it('is noted before the call that got it is answered', async () => {
    const k = await withFeed()
    const uploaded = await k.publisher.upload(call(), CID)
    expect(uploaded.verdict).toBe('ok')
    expect(await k.feeds.uploaded(SITE, REFERENCE)).toBe(true)
  })

  it('is noted for an upload through the person\'s own node as for the browser\'s', async () => {
    const k = await withFeed()
    k.chosen = 'own'
    await k.publisher.upload(call(), CID)
    expect(await k.feeds.uploaded(SITE, REFERENCE)).toBe(true)
  })

  it('is asked for when the list cannot be read', async () => {
    const vault = sealedVault()
    await vault.put(`fu-${callerHash(SITE)}`, 'a list from a later version')
    const k = kit({ vault })
    await k.publisher.feedCreate(call(), 'site')
    await k.publisher.upload(call(), CID)
    expect(await k.feeds.uploaded(SITE, REFERENCE)).toBe(false)
    await k.publisher.feedUpdate(call(), 'site', REFERENCE)
    expect(targetSheets(k)).toHaveLength(1)
    expect(await vault.get(`fu-${callerHash(SITE)}`)).toBe('a list from a later version')
  })

  it('does not name a batch, only the reference, and never the batch id', async () => {
    const k = await withFeed()
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(JSON.stringify(targetSheets(k))).not.toContain(BATCH)
  })
})
