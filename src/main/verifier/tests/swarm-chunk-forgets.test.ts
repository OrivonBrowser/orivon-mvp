import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildFile } from '../../../../test/apps/swarm-gateway/encode.mjs'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { SwarmChunkDatabase } from '../../../protocols/verifier-host/swarm-chunk-database.js'
import { swarmChunkFile } from '../../../protocols/verifier-host/swarm-chunk-files.js'
import { KeptChunkMemory } from '../../../protocols/verifier-host/swarm-chunk-memory.js'
import { chunkStoreKeys } from '../../../protocols/verifier-host/swarm-chunk-sites.js'
import { PROFILES } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createOriginProfileForgetter, createProfileFilesForgetter } from '../code-files-forget.js'
import { CodePartitions, MAX_CHUNKS_TO_FORGET, codePartition } from '../code-partitions.js'
import { createChunkDelivery } from '../swarm-chunk-forgets.js'

// The Swarm chunk rows the verifier host keeps for a partition, and how a retirement and a Delete get them deleted: the queue is
// main's, the rows are the host's, and the last test runs the two against each other.

const SALT = 'a'.repeat(64)
const SITE = 'https://tracker.example'
const INTEGRATION = 'integration:https://tracker.example#feed'
const OTHER = 'https://other.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

/** A verifier directory; with `chunkFile`, one where the host has made its chunk file. */
function fresh (chunkFile = true): { dir: string, parts: CodePartitions } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-chunk-forgets-')), 'verifier')
  dirs.push(dir)
  mkdirSync(dir, { recursive: true })
  if (chunkFile) writeFileSync(join(dir, swarmChunkFile(SALT)), '')
  return { dir, parts: new CodePartitions(dir, () => SALT) }
}

describe('the chunk rows a retirement queues for deletion', () => {
  it('are the rows of the partition it gives up, on every route, and of the next one after the next retirement', () => {
    const { parts } = fresh()
    parts.retire(SITE)
    expect(parts.chunksToForget()).toEqual(chunkStoreKeys(SALT, `code:${SITE}`))
    parts.retire(SITE)
    expect(parts.chunksToForget()).toEqual([...chunkStoreKeys(SALT, `code:${SITE}`), ...chunkStoreKeys(SALT, `code:${SITE}#1`)])
    parts.retire(SITE, 'nym')
    expect(parts.chunksToForget().slice(-4)).toEqual(chunkStoreKeys(SALT, `code:nym:${SITE}`))
  })

  it('are none when the host has made no chunk file in this profile, which has no rows to delete', () => {
    const { parts } = fresh(false)
    parts.retire(SITE)
    parts.forgetChunksOf(SITE)
    expect(parts.chunksToForget()).toEqual([])
  })

  it('include a partition named outright, such as the page of a site, once however often it is queued', () => {
    const { parts } = fresh()
    parts.forgetChunksOf(SITE)
    parts.forgetChunksOf(SITE)
    expect(parts.chunksToForget()).toEqual(chunkStoreKeys(SALT, SITE))
  })

  it('are kept between runs without naming a site, and leave the queue as the host deletes them', () => {
    const { dir, parts } = fresh()
    parts.forgetChunksOf(SITE)
    parts.retire(INTEGRATION)
    expect(readFileSync(join(dir, 'code-partitions.json'), 'utf8')).not.toContain('tracker.example')
    const again = new CodePartitions(dir, () => SALT)
    expect(again.chunksToForget()).toEqual(parts.chunksToForget())
    const sent = again.chunksToForget().slice(0, 5)
    again.chunksForgotten(sent)
    expect(new CodePartitions(dir, () => SALT).chunksToForget()).toEqual(parts.chunksToForget().slice(5))
  })

  it('are forgotten with the partition salt, and a hand-edited file keeps only what is a partition key', () => {
    const { dir, parts } = fresh()
    parts.forgetChunksOf(SITE)
    parts.clear()
    expect(parts.chunksToForget()).toEqual([])
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ chunks: [chunkStoreKeys(SALT, SITE)[0], 'not a key', 7, '../../etc/passwd'] }))
    expect(new CodePartitions(dir, () => SALT).chunksToForget()).toEqual([chunkStoreKeys(SALT, SITE)[0]])
  })

  it('drop the oldest past the cap', () => {
    const { dir } = fresh()
    const full = Array.from({ length: MAX_CHUNKS_TO_FORGET / 4 }, (_, at) => chunkStoreKeys(SALT, `https://site-${String(at)}.example`)).flat()
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ chunks: full }))
    const loaded = new CodePartitions(dir, () => SALT)
    expect(loaded.chunksToForget()).toEqual(full)
    loaded.forgetChunksOf(SITE)
    const queued = loaded.chunksToForget()
    expect(queued).toHaveLength(MAX_CHUNKS_TO_FORGET)
    expect(queued.slice(0, 4)).toEqual(full.slice(4, 8))
    expect(queued.slice(-4)).toEqual(chunkStoreKeys(SALT, SITE))
  })
})

describe('handing the host the queued rows', () => {
  function delivery (parts: CodePartitions, listening: () => boolean, send: (sites: readonly string[]) => Promise<unknown>) {
    const log = vi.fn()
    return { deliver: createChunkDelivery({ partitions: () => parts, listening, send: async (sites) => await send(sites), log }), log }
  }

  it('sends nothing while the host does not listen, and everything once it does, emptying the queue', async () => {
    const { parts } = fresh()
    parts.forgetChunksOf(SITE)
    const queued = parts.chunksToForget()
    const send = vi.fn(async () => ({ removed: 1 }))
    let listening = false
    const { deliver } = delivery(parts, () => listening, send)
    await deliver()
    expect(send).not.toHaveBeenCalled()
    expect(parts.chunksToForget()).toEqual(queued)
    listening = true
    await deliver()
    expect(send.mock.calls).toEqual([[queued]])
    expect(parts.chunksToForget()).toEqual([])
    await deliver()
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends no more than a request may carry, a batch at a time', async () => {
    const { parts } = fresh()
    for (let at = 0; at < 80; at++) parts.forgetChunksOf(`https://site-${String(at)}.example`)
    const sizes: number[] = []
    const { deliver } = delivery(parts, () => true, async (sites) => { sizes.push(sites.length) })
    await deliver()
    expect(sizes).toEqual([256, 64])
    expect(parts.chunksToForget()).toEqual([])
  })

  it('keeps what the host did not answer, says so without naming a site, and sends it again at the next call', async () => {
    const { parts } = fresh()
    parts.forgetChunksOf(SITE)
    const send = vi.fn<(sites: readonly string[]) => Promise<unknown>>().mockRejectedValueOnce(new Error('the verifier host did not answer swarm-forget within 30000 ms')).mockResolvedValue({ removed: 3 })
    const { deliver, log } = delivery(parts, () => true, send)
    await expect(deliver()).resolves.toBeUndefined()
    expect(parts.chunksToForget()).toHaveLength(4)
    expect(log).toHaveBeenCalledTimes(1)
    expect(String(log.mock.calls[0]?.[0])).toContain('did not answer swarm-forget')
    expect(String(log.mock.calls[0]?.[0])).not.toContain('tracker.example')
    await deliver()
    expect(parts.chunksToForget()).toEqual([])
  })

  it('runs one call after another, so a key is never sent twice at once', async () => {
    const { parts } = fresh()
    parts.forgetChunksOf(SITE)
    let inFlight = 0
    let overlapped = false
    const { deliver } = delivery(parts, () => true, async () => {
      overlapped ||= ++inFlight > 1
      await new Promise((resolve) => setTimeout(resolve, 5))
      inFlight--
    })
    await Promise.all([deliver(), deliver(), deliver()])
    expect(overlapped).toBe(false)
    expect(parts.chunksToForget()).toEqual([])
  })
})

describe('what Delete and the removal of a profile\'s storage have the host delete', () => {
  const idle = async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [] })
  const unpin = async (): Promise<HostReplies['ipfs-pin']> => ({ ok: true, pin: { cid: 'x' } })

  it('are the site\'s page and its code partition in every profile, named as the code names them before they are retired', async () => {
    const { parts } = fresh()
    const queuedWhenDelivered: string[][] = []
    const deliverChunks = vi.fn(async () => { queuedWhenDelivered.push(parts.chunksToForget()) })
    await createCodeFilesForgetter({ partitions: () => parts, pins: idle, unpin, deliverChunks })(SITE)
    const named = [SITE, ...[undefined, ...PROFILES].map((profile) => codePartition(SITE, 0, profile))]
    expect(deliverChunks).toHaveBeenCalledTimes(1)
    expect(new Set(queuedWhenDelivered[0])).toEqual(new Set(named.flatMap((partition) => chunkStoreKeys(SALT, partition))))
  })

  it('leave an integration\'s page alone: it queues only its code partitions', async () => {
    const { parts } = fresh()
    await createCodeFilesForgetter({ partitions: () => parts, pins: idle, unpin })(INTEGRATION)
    expect(new Set(parts.chunksToForget())).toEqual(new Set([undefined, ...PROFILES].flatMap((profile) => chunkStoreKeys(SALT, codePartition(INTEGRATION, 0, profile)))))
  })

  it('are delivered even when a pin could not be let go of, and still reported', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const deliverChunks = vi.fn(async () => {})
    const failing = async (): Promise<HostReplies['ipfs-pins']> => ({ ok: false, failure: 'unavailable', reason: 'the IPFS node is off' })
    await expect(createCodeFilesForgetter({ partitions: () => parts, pins: failing, unpin, deliverChunks })(SITE)).rejects.toThrow('the IPFS node is off')
    expect(deliverChunks).toHaveBeenCalledTimes(1)
    expect(parts.chunksToForget().length).toBeGreaterThan(0)
  })

  it('are one profile\'s code partition alone when one profile\'s storage is removed', async () => {
    const { parts } = fresh()
    parts.noteKept(SITE)
    const deliverChunks = vi.fn(async () => {})
    await createProfileFilesForgetter({ partitions: () => parts, pins: idle, unpin, deliverChunks })(SITE, 'socks5')
    expect(parts.chunksToForget()).toEqual(chunkStoreKeys(SALT, `code:socks5:${SITE}`))
    expect(deliverChunks).toHaveBeenCalledTimes(1)
  })

  it('are queued for an integration that only read Swarm content, which the site\'s Delete reaches', async () => {
    const { parts } = fresh()
    parts.noteRead(INTEGRATION)
    parts.noteRead(`integration:${OTHER}#feed`)
    expect(parts.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(parts.hasKept(INTEGRATION)).toBe(false)
    const pins = vi.fn(idle)
    const forget = createCodeFilesForgetter({ partitions: () => parts, pins, unpin })
    for (const principal of parts.principalsOf(SITE)) await forget(principal)
    expect(pins).not.toHaveBeenCalled()
    const queued = new Set(parts.chunksToForget())
    for (const profile of [undefined, ...PROFILES]) for (const key of chunkStoreKeys(SALT, codePartition(INTEGRATION, 0, profile))) expect(queued.has(key), String(profile)).toBe(true)
    expect(parts.generationOf(INTEGRATION)).toBe(1)
    expect(parts.principalsOf(SITE)).toEqual([SITE])
  })

  it('are one profile\'s code partition of a Swarm-only reader when that profile\'s storage is removed', async () => {
    const { parts } = fresh()
    parts.noteRead(INTEGRATION)
    const pins = vi.fn(idle)
    await createOriginProfileForgetter({ partitions: () => parts, pins, unpin })(SITE, 'socks5')
    expect(pins).not.toHaveBeenCalled()
    expect(parts.chunksToForget()).toEqual(expect.arrayContaining(chunkStoreKeys(SALT, `code:socks5:${INTEGRATION}`)))
    expect(parts.generationOf(INTEGRATION, 'socks5')).toBe(1)
  })

  it('delete the rows the host keeps, on every route, and no other site\'s', async () => {
    const { dir, parts } = fresh(false)
    const store = new Map<string, Uint8Array>()
    const ref = (at: number): string => buildFile(new Uint8Array(4096).fill(at), store).ref
    const database = new SwarmChunkDatabase({ dir, salt: SALT })
    try {
      const mine: Array<{ route: 'nym' | 'socks5' | 'integration' | '', partition: string, ref: string }> = []
      const keep = (route: 'nym' | 'socks5' | 'integration' | '', partition: string, at: number): { route: 'nym' | 'socks5' | 'integration' | '', partition: string, ref: string } => {
        const kept = { route, partition, ref: ref(at) }
        new KeptChunkMemory(database, route).remember(partition, kept.ref, store.get(kept.ref)!)
        return kept
      }
      mine.push(keep('', SITE, 1), keep('nym', SITE, 2), keep('', codePartition(SITE, 0), 3), keep('socks5', codePartition(SITE, 0, 'direct'), 4), keep('integration', codePartition(SITE, 0, 'nym'), 5), keep('', codePartition(INTEGRATION, 0), 6))
      const theirs = [keep('', OTHER, 7), keep('', codePartition(OTHER, 0), 8), keep('nym', `${SITE}/not-the-same-partition`, 9)]
      database.flush()

      const deliverChunks = createChunkDelivery({ partitions: () => parts, listening: () => true, send: async (sites) => ({ removed: database.forget(sites) }), log: (line) => { throw new Error(line) } })
      const forgetter = createCodeFilesForgetter({ partitions: () => parts, pins: idle, unpin, deliverChunks })
      await forgetter(SITE)
      await forgetter(INTEGRATION)

      const inDatabase = (kept: { route: string, partition: string, ref: string }): Uint8Array | undefined => database.get(kept.route === '' ? kept.partition : `${kept.route}\n${kept.partition}`, kept.ref)
      for (const kept of mine) expect(inDatabase(kept), `${kept.route} ${kept.partition}`).toBeUndefined()
      for (const kept of theirs) expect(inDatabase(kept), `${kept.route} ${kept.partition}`).toBeDefined()
      expect(parts.chunksToForget()).toEqual([])
    } finally {
      database.close()
    }
  })
})
