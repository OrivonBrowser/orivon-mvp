import { describe, expect, it } from 'vitest'
import { YesBook } from '../../announce/yes-book.js'
import { NOT_NOW } from '../yes-sheet.js'
import { BATCH, CID, DAY, OTHER_CID, OWN_SHOWN, REFERENCE, SITE, call, gate, kit, stamp } from './kit.js'

/** The paths the recorded archive holds, read by an independent reader. */
function pathsOf (tar: Uint8Array): string[] {
  const out: string[] = []
  let at = 0
  while (at + 512 <= tar.length && !tar.subarray(at, at + 512).every((byte) => byte === 0)) {
    const header = tar.subarray(at, at + 512)
    const text = (from: number, to: number): string => new TextDecoder().decode(header.subarray(from, to)).replace(/\0.*$/s, '')
    const size = parseInt(text(124, 136), 8)
    const prefix = text(345, 500)
    out.push(prefix === '' ? text(0, 100) : `${prefix}/${text(0, 100)}`)
    at += 512 + Math.ceil(size / 512) * 512
  }
  return out.sort()
}

describe('uploading a kept folder', () => {
  it('scans it, asks the person, and posts exactly the folder\'s files under the person\'s batch', async () => {
    const k = kit()
    const result = await k.publisher.upload(call(), CID)
    expect(result).toEqual({ verdict: 'ok', reference: REFERENCE, bytes: 17, files: 2 })
    expect(k.checked).toEqual([CID])
    expect(k.asked).toHaveLength(1)
    expect(k.asked[0]?.title).toMatch(/Swarm/)
    expect(k.node.uploads).toHaveLength(1)
    const sent = k.node.uploads[0]
    expect(sent?.batchId).toBe(BATCH)
    expect(sent?.index).toBe(true)
    expect(pathsOf(sent?.tar ?? new Uint8Array())).toEqual(['css/site.css', 'index.html'])
    expect(k.stats.reading().uploads).toMatchObject({ done: 1 })
  })

  it('answers invalid for text that is no content id, and asks and sends nothing', async () => {
    const k = kit()
    await expect(k.publisher.upload(call(), 'not a content id')).rejects.toMatchObject({ code: 'invalid' })
    expect(k.asked).toHaveLength(0)
    expect(k.node.uploads).toHaveLength(0)
    expect(k.checked).toHaveLength(0)
  })

  it('answers invalid for a folder the caller has not kept, as for one never imported, and sends nothing', async () => {
    const k = kit()
    await expect(k.publisher.upload(call(), OTHER_CID)).rejects.toMatchObject({ code: 'invalid' })
    expect(k.checked).toHaveLength(0)
    expect(k.node.uploads).toHaveLength(0)
    expect(k.stats.reading().uploads).toMatchObject({ invalid: 1 })
  })

  it('answers unavailable when the node cannot take a request, in the node\'s words', async () => {
    const k = kit()
    k.nodeWords = 'The Swarm node is still finding peers. Try again in a moment.'
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: k.nodeWords })
    expect(k.checked).toHaveLength(0)
    expect(k.node.uploads).toHaveLength(0)
  })
})

describe('with no storage to pay for it', () => {
  it('answers unavailable in words that send the person to Settings, Swarm storage, with no scan, no sheet of consent and nothing sent', async () => {
    const k = kit()
    k.node.stampsNow = []
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('Settings, Swarm storage') as string })
    expect(k.checked).toHaveLength(0)
    expect(k.node.uploads).toHaveLength(0)
    expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(0)
    expect(k.stats.reading().uploads).toMatchObject({ 'no-batch': 1 })
  })

  it('shows the person a notice with the same words, once a while for one site', async () => {
    const k = kit()
    k.node.stampsNow = []
    await expect(k.publisher.upload(call(), CID)).rejects.toBeDefined()
    await expect(k.publisher.upload(call(), CID)).rejects.toBeDefined()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const notices = k.asked.filter((spec) => spec.kind === 'notice')
    expect(notices).toHaveLength(1)
    expect(notices[0]?.message).toContain('Settings, Swarm storage')
    k.clock.now += 11 * 60_000
    await expect(k.publisher.upload(call(), CID)).rejects.toBeDefined()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(k.asked.filter((spec) => spec.kind === 'notice')).toHaveLength(2)
  })

  it('answers unavailable for a batch that is full, expired, not yet known, or cannot be listed, and sends nothing', async () => {
    for (const stamps of [[stamp({ utilization: 16 })], [stamp({ ttlSeconds: 0 })], [stamp({ usable: false, propagating: true })], [stamp({ usable: false, propagating: false })]]) {
      const k = kit()
      k.node.stampsNow = stamps
      await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
      expect(k.node.uploads).toHaveLength(0)
      expect(k.checked).toHaveLength(0)
    }
    const k = kit()
    k.node.stampsOk = false
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.uploads).toHaveLength(0)
  })

  it('answers unavailable when the folder is larger than the batch has room for, and sends nothing', async () => {
    const k = kit()
    k.node.stampsNow = [stamp({ depth: 17 })]
    k.tree = { '': [{ name: 'index.html', kind: 'file', size: 100 }, { name: 'big', kind: 'folder', size: 0 }], big: Array.from({ length: 5 }, (_, at) => ({ name: `b${String(at)}.bin`, kind: 'file' as const, size: 4_000_000 })) }
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('Settings, Swarm storage') as string })
    expect(k.node.uploads).toHaveLength(0)
    expect(k.checked).toHaveLength(0)
  })

  it('uses the longest-lasting batch that has the room, and never one that is full', async () => {
    const k = kit()
    k.node.stampsNow = [stamp({ batchId: '11'.repeat(32), ttlSeconds: 10 * DAY }), stamp({ batchId: '22'.repeat(32), ttlSeconds: 90 * DAY }), stamp({ batchId: '33'.repeat(32), ttlSeconds: 300 * DAY, utilization: 16 })]
    await k.publisher.upload(call(), CID)
    expect(k.node.uploads[0]?.batchId).toBe('22'.repeat(32))
  })
})

describe('the check before publishing', () => {
  it('returns each refusal as the function\'s value and uploads nothing', async () => {
    const verdicts = [
      [{ ok: false, answer: 'exclude', findings: [], exclude: ['secrets/.env'] }, { verdict: 'exclude', paths: ['secrets/.env'] }],
      [{ ok: false, answer: 'ask-agent', findings: [{ kind: 'secret', severity: 'block', path: 'a', reason: 'x' }] }, { verdict: 'ask-agent', kinds: ['secret'] }],
      [{ ok: false, answer: 'dismissed', findings: [] }, { verdict: 'dismissed' }],
      [{ ok: false, answer: 'unscanned', reason: 'not-kept' }, { verdict: 'unscanned', reason: 'not-kept' }]
    ] as const
    for (const [verdict, expected] of verdicts) {
      const k = kit()
      k.verdict = verdict as never
      expect(await k.publisher.upload(call(), CID)).toEqual(expected)
      expect(k.node.uploads).toHaveLength(0)
      expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(0)
      expect(k.stats.reading().uploads).toMatchObject({ 'gate-refused': 1 })
    }
  })

  it('never uploads a folder it could not scan, even with the sheet switched off', async () => {
    const k = kit()
    k.askBefore = false
    k.verdict = { ok: false, answer: 'unscanned', reason: 'unavailable' }
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'unscanned' })
    expect(k.node.uploads).toHaveLength(0)
  })

  it('treats a check that throws as a folder that was not scanned', async () => {
    const k = kit()
    k.checkThrows = true
    expect(await k.publisher.upload(call(), CID)).toEqual({ verdict: 'unscanned', reason: 'unavailable' })
    expect(k.node.uploads).toHaveLength(0)
  })

  it('does not take Publish anyway on the check\'s sheet for the yes to Swarm: its sheet is asked after it, and names Swarm, the batch and the room', async () => {
    const k = kit()
    k.verdict = { ok: true, via: 'answered', warnings: [] }
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
    const sheets = k.asked.filter((spec) => spec.kind === 'consent')
    expect(sheets).toHaveLength(1)
    const text = [sheets[0]?.title, sheets[0]?.message, ...(sheets[0]?.facts ?? [])].join('\n')
    expect(text).toContain('Swarm')
    expect(text).toContain(`under batch ${BATCH.slice(0, 8)}...${BATCH.slice(-4)}`)
    expect(text).toMatch(/room and \d+ days left/)
    expect(k.node.uploads).toHaveLength(1)
    expect(k.stats.reading().sheet).toMatchObject({ asked: 1, publish: 1 })
    expect(k.stats.reading().sheet).not.toHaveProperty('given-by-scan')
  })

  it('names the person\'s own node on that sheet, when the upload goes through it', async () => {
    const k = kit()
    k.chosen = 'own'
    k.verdict = { ok: true, via: 'answered', warnings: [] }
    await k.publisher.upload(call(), CID)
    const sheet = k.asked.find((spec) => spec.kind === 'consent')
    expect(sheet?.message).toContain(OWN_SHOWN)
    expect(k.ownNode.uploads).toHaveLength(1)
    expect(k.node.uploads).toHaveLength(0)
  })

  it('sends nothing, and keeps no yes, when the person answers Not now to Swarm\'s sheet after Publish anyway on the check\'s', async () => {
    const k = kit()
    k.verdict = { ok: true, via: 'answered', warnings: [] }
    k.answer = NOT_NOW
    expect(await k.publisher.upload(call(), CID)).toEqual({ verdict: 'declined' })
    expect(k.node.uploads).toHaveLength(0)
    expect(k.yes.has(SITE, CID, 0, 'swarm')).toBe(false)
    expect(k.stats.reading().uploads).toMatchObject({ declined: 1 })
  })

  it('does not ask a second time for a folder whose Swarm yes is kept, nor when the sheet is switched off by a test', async () => {
    const kept = kit()
    kept.verdict = { ok: true, via: 'answered', warnings: [] }
    kept.yes.remember(SITE, CID, 0, 'swarm')
    expect(await kept.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
    expect(kept.asked).toHaveLength(0)
    const off = kit()
    off.verdict = { ok: true, via: 'answered', warnings: [] }
    off.askBefore = false
    expect(await off.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
    expect(off.asked).toHaveLength(0)
  })
})

describe('the person\'s yes', () => {
  it('Not now is the answer: declined, and nothing is sent', async () => {
    const k = kit()
    k.answer = NOT_NOW
    expect(await k.publisher.upload(call(), CID)).toEqual({ verdict: 'declined' })
    expect(k.node.uploads).toHaveLength(0)
    expect(k.stats.reading().uploads).toMatchObject({ declined: 1 })
    expect(k.yes.has(SITE, CID, 0, 'swarm')).toBe(false)
  })

  it('is kept for that caller, folder and network, so the same upload is not asked twice', async () => {
    const k = kit()
    await k.publisher.upload(call(), CID)
    expect(k.yes.has(SITE, CID, 0, 'swarm')).toBe(true)
    k.clock.now += 11 * 60_000
    await k.publisher.upload(call(), CID)
    expect(k.asked).toHaveLength(1)
    expect(k.node.uploads).toHaveLength(2)
  })

  it('is asked again for another caller, and after a partition of the caller was retired', async () => {
    const k = kit()
    k.kept.add(CID)
    await k.publisher.upload(call(), CID)
    await k.publisher.upload(call({ caller: 'code:https://shop.example' }), CID)
    expect(k.asked).toHaveLength(2)
    k.retirements = 1
    k.clock.now += 11 * 60_000
    await k.publisher.upload(call(), CID)
    expect(k.asked).toHaveLength(3)
  })

  it('is not given by a yes to IPFS: the same book, the same caller and folder, another network', async () => {
    const yes = new YesBook()
    yes.remember(SITE, CID, 0, 'ipfs')
    const k = kit({ yes })
    await k.publisher.upload(call(), CID)
    expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(1)
  })

  it('is not asked, and not needed, once only the scan sheet is switched off by a test', async () => {
    const k = kit()
    k.askBefore = false
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
    expect(k.asked).toHaveLength(0)
  })

  it('is asked in the tab the call came from, and a call that ended while the sheet was up is not an answer', async () => {
    const k = kit()
    const abort = new AbortController()
    const original = k.asked.push.bind(k.asked)
    k.asked.push = (...specs) => { original(...specs); abort.abort(); return k.asked.length }
    await expect(k.publisher.upload(call({ signal: abort.signal }), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.uploads).toHaveLength(0)
    expect(k.yes.has(SITE, CID, 0, 'swarm')).toBe(false)
  })

  it('is checked again against the batch after the person answers: a batch that filled meanwhile sends nothing', async () => {
    const k = kit()
    const original = k.asked.push.bind(k.asked)
    k.asked.push = (...specs) => { original(...specs); k.node.stampsNow = [stamp({ utilization: 16 })]; return k.asked.length }
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.uploads).toHaveLength(0)
  })
})

describe('what is read and sent', () => {
  it('sends nothing when a file is not what it was listed as', async () => {
    const k = kit()
    k.tree = { ...k.tree, 'index.html': new TextEncoder().encode('<h1>different length</h1>') }
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.uploads).toHaveLength(0)
  })

  it('sends nothing for a folder that holds a file the browser cannot read whole', async () => {
    const lone = kit()
    lone.tree = { '': [{ name: 'a.bin', kind: 'file', size: 5_000_000 }] }
    await expect(lone.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(lone.node.uploads).toHaveLength(0)
  })

  it('names the index and error documents only when the folder holds them', async () => {
    const k = kit()
    k.tree = { '': [{ name: 'a.txt', kind: 'file', size: 1 }, { name: '404.html', kind: 'file', size: 1 }], 'a.txt': Uint8Array.of(1), '404.html': Uint8Array.of(2) }
    await k.publisher.upload(call(), CID)
    expect(k.node.uploads[0]).toMatchObject({ index: false, error: true })
  })
})

describe('an upload that takes longer than a call', () => {
  it('answers uploading while the node works, joins the same upload on a repeat call, and answers the reference when it ends', async () => {
    const k = kit()
    const held = gate<{ ok: true, reference: string }>()
    k.node.uploadAnswer = async () => await held.promise
    const first = await k.publisher.upload(call({ ms: 5_000 }), CID)
    expect(first).toEqual({ verdict: 'uploading', state: 'sending' })
    const joined = await k.publisher.upload(call({ ms: 5_000 }), CID)
    expect(joined).toEqual({ verdict: 'uploading', state: 'sending' })
    expect(k.node.uploads).toHaveLength(1)
    expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(1)
    held.open({ ok: true, reference: REFERENCE })
    await k.jobs.running(`${SITE}\n${CID}`)?.done
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    expect(k.node.uploads).toHaveLength(1)
  })

  it('answers paused, not failed, once it has run past the time the credit allows, and counts paused-then-done when it ends', async () => {
    const k = kit()
    const held = gate<{ ok: true, reference: string }>()
    k.node.uploadAnswer = async () => await held.promise
    await k.publisher.upload(call({ ms: 5_000 }), CID)
    k.clock.now += 5 * 60_000
    expect(await k.publisher.upload(call({ ms: 5_000 }), CID)).toEqual({ verdict: 'uploading', state: 'paused' })
    held.open({ ok: true, reference: REFERENCE })
    await k.jobs.running(`${SITE}\n${CID}`)?.done
    expect(k.stats.reading().uploads).toMatchObject({ 'paused-then-done': 1 })
  })

  it('hands the failure to the next call once, in words, and starts afresh after it', async () => {
    const k = kit()
    k.node.uploadAnswer = async () => ({ ok: false, because: 'no-peer' })
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('120 seconds') as string })
    expect(k.stats.reading().uploads).toMatchObject({ failed: 1 })
    k.node.uploadAnswer = async () => ({ ok: true, reference: REFERENCE })
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
    expect(k.node.uploads).toHaveLength(2)
  })

  it('hands a failure that came after the call stopped waiting to the next call', async () => {
    const k = kit()
    const held = gate<{ ok: false, because: 'no-peer' }>()
    k.node.uploadAnswer = async () => await held.promise
    await k.publisher.upload(call({ ms: 5_000 }), CID)
    held.open({ ok: false, because: 'no-peer' })
    await k.jobs.running(`${SITE}\n${CID}`)?.done
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.uploads).toHaveLength(1)
  })

  it('does not start a second upload while the person is still answering the first sheet', async () => {
    const k = kit()
    const first = k.publisher.upload(call(), CID)
    const second = k.publisher.upload(call(), CID)
    expect(await Promise.all([first, second])).toEqual([expect.objectContaining({ verdict: 'ok' }), expect.objectContaining({ verdict: 'ok' })])
    expect(k.node.uploads).toHaveLength(1)
    expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(1)
  })
})

describe('a caller that no longer keeps the folder', () => {
  const refusal = { code: 'invalid', message: 'the request was refused' }

  it('is refused, not told that its upload finished, and the node is not asked again', async () => {
    const k = kit()
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    k.kept.delete(CID)
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject(refusal)
    expect(k.node.uploads).toHaveLength(1)
    k.kept.add(CID)
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok', reference: REFERENCE })
  })

  it('is refused, not told that its upload is under way, and the upload goes on', async () => {
    const k = kit()
    const held = gate<{ ok: true, reference: string }>()
    k.node.uploadAnswer = async () => await held.promise
    expect(await k.publisher.upload(call({ ms: 5_000 }), CID)).toEqual({ verdict: 'uploading', state: 'sending' })
    k.kept.delete(CID)
    await expect(k.publisher.upload(call({ ms: 5_000 }), CID)).rejects.toMatchObject(refusal)
    held.open({ ok: true, reference: REFERENCE })
    await k.jobs.running(`${SITE}\n${CID}`)?.done
    expect(k.node.uploads).toHaveLength(1)
  })

  it('is refused, not told the words of the failure, which stay for a caller that keeps the folder', async () => {
    const k = kit()
    k.node.uploadAnswer = async () => ({ ok: false, because: 'no-peer' })
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('120 seconds') as string })
    k.node.uploadAnswer = async () => ({ ok: true, reference: REFERENCE })
    k.kept.delete(CID)
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject(refusal)
    k.kept.add(CID)
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
  })

  it('is refused in the words of a folder it never kept, and counted as invalid, so the two cannot be told apart', async () => {
    const dropped = kit()
    await dropped.publisher.upload(call(), CID)
    dropped.kept.delete(CID)
    const droppedError = await dropped.publisher.upload(call(), CID).catch((error: unknown) => error)
    const never = kit()
    const neverError = await never.publisher.upload(call(), OTHER_CID).catch((error: unknown) => error)
    expect(droppedError).toMatchObject(refusal)
    expect(JSON.stringify(droppedError)).toBe(JSON.stringify(neverError))
    expect(dropped.stats.reading().uploads).toMatchObject({ invalid: 1 })
  })

  it('is refused whichever node it asked through, and is told nothing of the person\'s node either', async () => {
    const k = kit()
    k.chosen = 'own'
    await k.publisher.upload(call(), CID)
    k.kept.delete(CID)
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject(refusal)
    expect(k.ownNode.uploads).toHaveLength(1)
  })
})
