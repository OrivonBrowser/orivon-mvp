import * as dagPb from '@ipld/dag-pb'
import { UnixFS } from 'ipfs-unixfs'
import { CID } from 'multiformats/cid'
import * as raw from 'multiformats/codecs/raw'
import { identity } from 'multiformats/hashes/identity'
import { describe, expect, it, vi } from 'vitest'
import { carOf } from '../../../protocols/ipfs/car-write.js'
import { carOfFolder } from '../../../protocols/ipfs/folder-car.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createPreviewHost } from '../preview-host.js'
import { INSPECT_SANDBOX } from '../preview-inspect-rules.js'
import type { InspectWatcher } from '../preview-inspect-rules.js'
import type { InspectFolderAsk, InspectionReading, PreviewHooks, PreviewSurface } from '../preview-ports.js'
import { MAX_PREVIEWS } from '../preview-rules.js'

const signal = new AbortController().signal
const PLAN = { path: undefined, width: 1280, height: 800, fullPage: false, settleMs: 1500 } as const
const READ: InspectionReading = { page: { title: 'Greenhouse', text: 'Seeds sown: 12', timedOut: false }, picture: undefined, wiped: true }
const FILES = [
  { path: 'index.html', bytes: new TextEncoder().encode('<h1>Greenhouse</h1>') },
  { path: 'style.css', bytes: new TextEncoder().encode('h1 { color: green }') }
]
const textOf = async (response: Response): Promise<string> => await response.text()

function askOf (car: Uint8Array, over: Partial<InspectFolderAsk> = {}): InspectFolderAsk {
  return { caller: 'site:https://a.example', origin: 'https://a.example', sender: 5, ms: 30_000, signal, plan: PLAN, car, ...over }
}

interface Run { readonly slot: number, readonly hooks: PreviewHooks, readonly watcher: InspectWatcher, readonly end: (reading: InspectionReading | Error) => void }

/** A surface whose inspections the test ends by hand, over a node that must never be asked for anything. */
function hostOf (kept: string[] = []) {
  const lines: string[] = []
  const runs: Run[] = []
  const surface: PreviewSurface = {
    reveal: () => {},
    show: async () => await new Promise(() => {}),
    inspect: async (slot, _owner, hooks, _plan, _budgetMs, _signal, watcher) => await new Promise<InspectionReading>((resolve, reject) => {
      runs.push({ slot, hooks, watcher, end: (reading) => { if (reading instanceof Error) reject(reading); else resolve(reading) } })
    })
  }
  const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: kept.map((cid) => ({ cid })) }))
  const get = vi.fn(async (): Promise<HostReplies['ipfs-get']> => ({ ok: false, failure: 'not-found', reason: 'no such file' }))
  const host = createPreviewHost({ pins: pins as never, get: get as never, surface, log: (line) => { lines.push(line) }, now: () => 5_000 })
  return { ...host, runs, lines, pins, get }
}

async function begun (runs: Run[], count = 1): Promise<Run> {
  await vi.waitFor(() => { expect(runs.length).toBeGreaterThanOrEqual(count) })
  return runs[count - 1] as Run
}

describe('inspecting a folder handed in as a CAR', () => {
  it('serves the folder from the CAR to the session that runs it, asks the node for nothing, and lets everything go when it ends', async () => {
    const { car, cid } = await carOfFolder(FILES)
    const { inspectFolder, runs, pins, get, book, lines } = hostOf()
    const answer = inspectFolder(askOf(car))
    const run = await begun(runs)
    expect(run.slot).toBe(MAX_PREVIEWS)
    const origin = `https://${cid}.ipfs.orivon`
    const index = await run.hooks.answer(new Request(`${origin}/`))
    expect(index.status).toBe(200)
    expect(await textOf(index)).toBe('<h1>Greenhouse</h1>')
    expect(index.headers.get('content-type')).toContain('text/html')
    expect(await textOf(await run.hooks.answer(new Request(`${origin}/style.css`)))).toBe('h1 { color: green }')
    const missing = await run.hooks.answer(new Request(`${origin}/nope.png`))
    expect(missing.status).toBe(404)
    // What is served from the CAR goes through the answer an inspection of a kept folder does: sandboxed, so no modal dialog, popup or download.
    for (const reply of [index, missing]) {
      expect(reply.headers.get('content-security-policy')).toContain("connect-src 'none'")
      expect(reply.headers.get('content-security-policy')).toContain(INSPECT_SANDBOX)
    }
    expect(run.hooks.allows(`${origin}/style.css`)).toBe(true)
    expect(run.hooks.allows('https://example.com/')).toBe(false)
    run.end(READ)
    expect(await answer).toMatchObject({ ok: true, result: { status: 'loaded', title: 'Greenhouse', text: 'Seeds sown: 12', loads: [{ path: '/nope.png', reason: 'no such file in this folder' }] } })
    expect(pins).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
    // The slot is free and the session answers nothing for a folder that is gone.
    expect(book.occupant(run.slot)).toBeUndefined()
    expect((await run.hooks.answer(new Request(`${origin}/`))).status).toBe(403)
    expect(lines.filter((line) => line.includes('handed in'))).toEqual([`[ipfs-preview] inspecting a folder handed in: ${String(car.length)} bytes, 3 blocks`])
    expect(lines.join('\n')).not.toContain(cid)
  })

  it('serves a folder with no index as the listing of its files, as a kept one is', async () => {
    const { car, cid } = await carOfFolder([{ path: 'a.txt', bytes: new TextEncoder().encode('a') }, { path: 'b.txt', bytes: new TextEncoder().encode('b') }])
    const { inspectFolder, runs } = hostOf()
    const answer = inspectFolder(askOf(car))
    const run = await begun(runs)
    const root = await run.hooks.answer(new Request(`https://${cid}.ipfs.orivon/`))
    // A listing is not a file a page may read, as a kept folder's is not, so the root of such a folder cannot be shown and its files can.
    expect(root.status).toBe(404)
    expect(await textOf(await run.hooks.answer(new Request(`https://${cid}.ipfs.orivon/b.txt`)))).toBe('b')
    run.end(READ)
    await answer
  })

  it('refuses a CAR that is not a folder with every block in order before a view is made, and says why in the report without a content id', async () => {
    const { car, cid } = await carOfFolder(FILES)
    const tampered = Uint8Array.from(car)
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1
    const { inspectFolder, runs, lines, book } = hostOf()
    expect(await inspectFolder(askOf(tampered))).toEqual({ ok: false, why: 'invalid' })
    expect(await inspectFolder(askOf(car.subarray(0, car.length - 3)))).toEqual({ ok: false, why: 'invalid' })
    expect(await inspectFolder(askOf(Uint8Array.from([1, 2, 3, 4, 5])))).toEqual({ ok: false, why: 'invalid' })
    expect(runs).toHaveLength(0)
    expect(book.counts.refused).toBe(3)
    expect(lines).toEqual([
      '[ipfs-preview] refused: the folder handed in is not one this browser will run: block does not hash to its CID',
      '[ipfs-preview] refused: the folder handed in is not one this browser will run: a block of the CAR is cut',
      '[ipfs-preview] refused: the folder handed in is not one this browser will run: the header is not a map of two entries'
    ])
    expect(lines.join('\n')).not.toContain(cid)
  })

  it('refuses a folder whose root has a content id too long to be the label of an address', async () => {
    const inline = CID.createV1(raw.code, identity.digest(Uint8Array.of(1, 2, 3)))
    const folder = dagPb.encode(dagPb.createNode(new UnixFS({ type: 'directory' }).marshal(), [dagPb.createLink('a-rather-long-name-for-a-single-file.html', 3, inline)]))
    const root = CID.createV1(dagPb.code, identity.digest(folder))
    expect(root.toString().length).toBeGreaterThan(63)
    const { inspectFolder, runs, lines } = hostOf()
    expect(await inspectFolder(askOf(carOf([root], [[root, folder]])))).toEqual({ ok: false, why: 'invalid' })
    expect(runs).toHaveLength(0)
    expect(lines).toEqual(['[ipfs-preview] refused: the folder handed in has a root whose content id is too long to be an address'])
  })

  it('shares the places of the inspections of a kept folder: a site runs one at a time, the computer two, and a CAR is not read when none could start', async () => {
    const { car } = await carOfFolder(FILES)
    const KEPT = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    const { inspect, inspectFolder, runs, lines } = hostOf([KEPT])
    const first = inspectFolder(askOf(car))
    await begun(runs)
    // The same site, kept or handed in, waits for no one.
    expect(await inspectFolder(askOf(car))).toEqual({ ok: false, why: 'limit' })
    expect(await inspect({ caller: 'site:https://a.example', cid: KEPT, origin: 'https://a.example', sender: 5, ms: 30_000, signal, plan: PLAN })).toEqual({ ok: false, why: 'limit' })
    const second = inspectFolder(askOf(car, { caller: 'site:https://b.example', origin: 'https://b.example' }))
    await begun(runs, 2)
    expect(await inspectFolder(askOf(car, { caller: 'site:https://c.example', origin: 'https://c.example' }))).toEqual({ ok: false, why: 'limit' })
    expect(lines.filter((line) => line.includes('refused'))).toEqual([
      '[ipfs-preview] refused: a site runs at most 1 inspection at a time',
      '[ipfs-preview] refused: a site runs at most 1 inspection at a time',
      '[ipfs-preview] refused: every inspection this computer allows is running'
    ])
    runs[0]?.end(READ)
    expect((await first).ok).toBe(true)
    const third = inspectFolder(askOf(car, { caller: 'site:https://c.example', origin: 'https://c.example' }))
    expect((await begun(runs, 3)).slot).toBe(MAX_PREVIEWS)
    runs[1]?.end(READ)
    runs[2]?.end(READ)
    expect([(await second).ok, (await third).ok]).toEqual([true, true])
  })

  it('answers unavailable and never uses the slot again when the session could not be set up, and the same when it could not be emptied', async () => {
    const { car } = await carOfFolder(FILES)
    const { inspectFolder, runs, lines } = hostOf()
    const failed = inspectFolder(askOf(car))
    ;(await begun(runs)).end(new Error('the session could not be set up'))
    expect(await failed).toEqual({ ok: false, why: 'unavailable' })
    expect(lines.at(-1)).toMatch(/^\[ipfs-preview\] inspected: could not be set up after 0 ms, 0 files served, 0 requests refused, its session could not be emptied and is not used again$/)
    const second = inspectFolder(askOf(car))
    const run = await begun(runs, 2)
    expect(run.slot).toBe(MAX_PREVIEWS + 1)
    run.end({ ...READ, wiped: false })
    expect((await second).ok).toBe(true)
    expect(await inspectFolder(askOf(car))).toEqual({ ok: false, why: 'limit' })
  })

  it('says how it went with a word and sizes, as an inspection of a kept folder does', async () => {
    const { car, cid } = await carOfFolder(FILES)
    const { inspectFolder, runs, lines } = hostOf()
    const answer = inspectFolder(askOf(car))
    const run = await begun(runs)
    await run.hooks.answer(new Request(`https://${cid}.ipfs.orivon/`))
    run.end({ page: undefined, picture: undefined, wiped: true })
    expect(await answer).toMatchObject({ ok: true, result: { status: 'timeout' } })
    expect(lines.at(-1)).toBe('[ipfs-preview] inspected: timeout, 0 bytes of picture after 0 ms, 1 files served, 0 requests refused')
  })
})
