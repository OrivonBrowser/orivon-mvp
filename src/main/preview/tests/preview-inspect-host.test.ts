import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createPreviewHost } from '../preview-host.js'
import { INSPECT_SANDBOX } from '../preview-inspect-rules.js'
import type { InspectWatcher } from '../preview-inspect-rules.js'
import type { InspectAsk, InspectionReading, PreviewHooks, PreviewSurface } from '../preview-ports.js'
import { MAX_PREVIEWS } from '../preview-rules.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const signal = new AbortController().signal
const PLAN = { path: undefined, width: 1280, height: 800, fullPage: false, settleMs: 1500 } as const
const READ: InspectionReading = { page: { title: 'Greenhouse', text: 'Seeds sown: 12', timedOut: false }, picture: undefined, wiped: true }

function askOf (over: Partial<InspectAsk> = {}): InspectAsk {
  return { caller: 'site:https://a.example', cid: CID, origin: 'https://a.example', sender: 5, ms: 30_000, signal, plan: PLAN, ...over }
}

interface Run { readonly slot: number, readonly hooks: PreviewHooks, readonly budgetMs: number, readonly plan: unknown, readonly watcher: InspectWatcher, readonly end: (reading: InspectionReading | Error) => void }

/** A surface whose inspections the test ends by hand, so that the bounds on running ones can be read. */
function hostOf (pins: Array<{ cid: string }> | 'fails' = [{ cid: CID }, { cid: OTHER }]) {
  const lines: string[] = []
  const runs: Run[] = []
  const surface: PreviewSurface = {
    reveal: () => {},
    show: async () => await new Promise(() => {}),
    inspect: async (slot, _owner, hooks, plan, budgetMs, _signal, watcher) => await new Promise<InspectionReading>((resolve, reject) => {
      runs.push({ slot, hooks, budgetMs, plan, watcher, end: (reading) => { if (reading instanceof Error) reject(reading); else resolve(reading) } })
    })
  }
  const listed = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => pins === 'fails' ? { ok: false, failure: 'unavailable', reason: 'the node is not there' } : { ok: true, pins })
  const get = vi.fn(async (): Promise<HostReplies['ipfs-get']> => ({ ok: false, failure: 'not-found', reason: 'no such file' }))
  const host = createPreviewHost({ pins: listed as never, get: get as never, surface, log: (line) => { lines.push(line) }, now: () => 5_000 })
  return { ...host, runs, lines, listed, get }
}

/** The run that `inspect` has begun, once it has. */
async function begun (runs: Run[], count = 1): Promise<Run> {
  await vi.waitFor(() => { expect(runs.length).toBeGreaterThanOrEqual(count) })
  return runs[count - 1] as Run
}

describe('inspecting a folder', () => {
  it('runs the folder a site keeps in the first slot after the previews\', with the time the call has, and answers what the view read', async () => {
    const { inspect, runs, book } = hostOf()
    const answer = inspect(askOf({ ms: 20_000 }))
    const run = await begun(runs)
    expect(run.slot).toBe(MAX_PREVIEWS)
    expect(run.budgetMs).toBe(17_000)
    expect(run.plan).toEqual(PLAN)
    run.end(READ)
    expect(await answer).toMatchObject({ ok: true, result: { status: 'loaded', title: 'Greenhouse', text: 'Seeds sown: 12', errors: [], console: [], loads: [] } })
    expect(book.occupant(run.slot)).toBeUndefined()
  })

  it('asks the node for the site\'s own list, with the site\'s own route, and runs nothing for a folder the site does not keep, in the preview\'s words', async () => {
    const { inspect, runs, listed, lines } = hostOf([{ cid: OTHER }])
    expect(await inspect(askOf())).toEqual({ ok: false, why: 'not-kept' })
    expect(listed).toHaveBeenCalledWith('site:https://a.example', 10_000, 'https://a.example', signal, 5)
    expect(runs).toHaveLength(0)
    expect(lines).toEqual(['[ipfs-preview] refused: the folder is not one the site keeps'])
  })

  it('runs nothing when the node cannot say what is kept, and says why', async () => {
    const { inspect, runs, lines } = hostOf('fails')
    expect(await inspect(askOf())).toEqual({ ok: false, why: 'failed', failure: 'unavailable' })
    expect(runs).toHaveLength(0)
    expect(lines).toEqual(['[ipfs-preview] refused: the files the site keeps could not be listed (unavailable)'])
  })

  it('lets a site run one inspection at a time and the computer two, and frees a place when one ends', async () => {
    const { inspect, runs, lines } = hostOf()
    const first = inspect(askOf())
    await begun(runs)
    expect(await inspect(askOf({ cid: OTHER }))).toEqual({ ok: false, why: 'limit' })
    const second = inspect(askOf({ caller: 'site:https://b.example', origin: 'https://b.example' }))
    await begun(runs, 2)
    expect(await inspect(askOf({ caller: 'site:https://c.example', origin: 'https://c.example' }))).toEqual({ ok: false, why: 'limit' })
    expect(lines.filter((line) => line.includes('refused'))).toEqual([
      '[ipfs-preview] refused: a site runs at most 1 inspection at a time',
      '[ipfs-preview] refused: every inspection this computer allows is running'
    ])
    runs[0]?.end(READ)
    await first
    const third = inspect(askOf({ caller: 'site:https://c.example', origin: 'https://c.example' }))
    expect((await begun(runs, 3)).slot).toBe(MAX_PREVIEWS)
    runs[1]?.end(READ)
    runs[2]?.end(READ)
    expect([(await second).ok, (await third).ok]).toEqual([true, true])
  })

  it('takes no tab\'s place, and a tab takes none of its', async () => {
    const { inspect, open, runs, book } = hostOf()
    const answer = inspect(askOf())
    await begun(runs)
    // A tab of the same folder is a tab of its own: the inspection is no preview to bring forward.
    void open({ ...askOf(), ms: 15_000 })
    await vi.waitFor(() => { expect(book.counts.opened).toBe(1) })
    expect(book.occupant(0)?.watcher).toBeUndefined()
    runs[0]?.end(READ)
    await answer
  })

  it('answers unavailable and never uses the slot again when the session could not be set up', async () => {
    const { inspect, runs, lines } = hostOf()
    const answer = inspect(askOf())
    const first = await begun(runs)
    first.end(new Error('the session could not be set up'))
    expect(await answer).toEqual({ ok: false, why: 'unavailable' })
    expect(lines.at(-1)).toMatch(/^\[ipfs-preview\] inspected: could not be set up after 0 ms, 0 files served, 0 requests refused, its session could not be emptied and is not used again$/)
    const again = inspect(askOf())
    expect((await begun(runs, 2)).slot).toBe(MAX_PREVIEWS + 1)
    runs[1]?.end(READ)
    await again
    // Both slots are now spoken for: one is out of use for good.
    const third = inspect(askOf())
    const run = await begun(runs, 3)
    expect(run.slot).toBe(MAX_PREVIEWS + 1)
    run.end({ ...READ, wiped: false })
    await third
    expect(await inspect(askOf())).toEqual({ ok: false, why: 'limit' })
  })

  it('says how it went in the report with a word and sizes, never a content id or what the page said', async () => {
    const { inspect, runs, lines } = hostOf()
    const answer = inspect(askOf())
    ;(await begun(runs)).end({ page: undefined, picture: undefined, wiped: true })
    expect(await answer).toMatchObject({ ok: true, result: { status: 'timeout' } })
    expect(lines.at(-1)).toBe('[ipfs-preview] inspected: timeout, 0 bytes of picture after 0 ms, 0 files served, 0 requests refused')
    expect(lines.join('\n')).not.toContain(CID)
  })
})

describe('what an inspection\'s session is told', () => {
  it('is heard by the inspection that holds the slot: a file it could not serve, a request turned away, and a page of another site never', async () => {
    const { inspect, runs, get } = hostOf()
    const answer = inspect(askOf())
    const run = await begun(runs)
    const missing = await run.hooks.answer(new Request(`https://${CID}.ipfs.orivon/missing.png`))
    expect(missing.status).toBe(404)
    expect(missing.headers.get('content-security-policy')).toContain("connect-src 'none'")
    expect(missing.headers.get('content-security-policy')).toContain(INSPECT_SANDBOX)
    expect(get).toHaveBeenCalledTimes(1)
    run.hooks.blocked('http://127.0.0.1:8080/data?k=1')
    run.hooks.blocked()
    run.end(READ)
    expect(await answer).toMatchObject({ ok: true, result: { loads: [
      { path: '/missing.png', reason: 'no such file in this folder' },
      { path: '127.0.0.1:8080/data', reason: 'the preview has no network' }
    ] } })
  })

  it('refuses a request outside the folder, and reads nothing for it', async () => {
    const { inspect, runs, get, book } = hostOf()
    const answer = inspect(askOf())
    const run = await begun(runs)
    expect(run.hooks.allows(`https://${CID}.ipfs.orivon/a.css`)).toBe(true)
    expect(run.hooks.allows('https://example.com/')).toBe(false)
    expect((await run.hooks.answer(new Request('https://example.com/steal'))).status).toBe(403)
    expect(get).not.toHaveBeenCalled()
    expect(book.occupant(run.slot)?.blocked).toBe(1)
    run.end(READ)
    await answer
  })

  it('answers a slot nobody holds with a refusal, as a closed preview\'s does', async () => {
    const { inspect, runs, get } = hostOf()
    const answer = inspect(askOf())
    const run = await begun(runs)
    run.end(READ)
    await answer
    expect((await run.hooks.answer(new Request(`https://${CID}.ipfs.orivon/`))).status).toBe(403)
    expect(run.hooks.allows(`https://${CID}.ipfs.orivon/`)).toBe(false)
    expect(get).not.toHaveBeenCalled()
  })
})
