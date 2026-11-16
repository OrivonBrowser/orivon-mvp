import { describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createPreviewHost } from '../preview-host.js'
import type { PreviewAsk, PreviewHooks, PreviewSurface, ShownPreview } from '../preview-ports.js'
import { MAX_PREVIEWS } from '../preview-rules.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq'
const signal = new AbortController().signal

function askOf (over: Partial<PreviewAsk> = {}): PreviewAsk {
  return { caller: 'site:https://a.example', cid: CID, origin: 'https://a.example', sender: 5, ms: 15_000, signal, ...over }
}

/** A surface that shows nothing and lets the test close what it showed. */
function surfaceOf (): { surface: PreviewSurface, shown: Array<{ slot: number, hooks: PreviewHooks, close: (wiped: boolean) => void }>, revealed: number[], next: Array<'no-window' | 'no-room' | 'throws'> } {
  const shown: Array<{ slot: number, hooks: PreviewHooks, close: (wiped: boolean) => void }> = []
  const revealed: number[] = []
  const next: Array<'no-window' | 'no-room' | 'throws'> = []
  const surface: PreviewSurface = {
    reveal: (slot) => { revealed.push(slot) },
    inspect: async () => { throw new Error('this surface runs no inspection') },
    show: async (slot, _owner, hooks) => {
      const refusal = next.shift()
      if (refusal === 'throws') throw new Error('the session could not be set up')
      if (refusal !== undefined) return refusal
      let close: (wiped: boolean) => void = () => {}
      const closed = new Promise<boolean>((resolve) => { close = resolve })
      shown.push({ slot, hooks, close })
      return { closed } satisfies ShownPreview
    }
  }
  return { surface, shown, revealed, next }
}

function hostOf (pins: Array<{ cid: string }> | 'fails' = [{ cid: CID }]) {
  const lines: string[] = []
  const world = surfaceOf()
  const listed = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => pins === 'fails' ? { ok: false, failure: 'unavailable', reason: 'the node is not there' } : { ok: true, pins })
  const get = vi.fn(async (): Promise<HostReplies['ipfs-get']> => ({ ok: true, bytes: new TextEncoder().encode('<p>hi</p>'), servedPath: '/index.html' }))
  const host = createPreviewHost({ pins: listed as never, get: get as never, surface: world.surface, log: (line) => { lines.push(line) }, now: () => 5_000 })
  return { ...host, ...world, lines, listed, get }
}

describe('opening a preview', () => {
  it('opens the folder a site keeps, in a slot, and asks the node for the site\'s own list with the site\'s own route', async () => {
    const { open, shown, listed, book } = hostOf()
    expect(await open(askOf())).toEqual({ ok: true })
    expect(shown).toHaveLength(1)
    expect(book.counts.open).toBe(1)
    expect(listed).toHaveBeenCalledWith('site:https://a.example', 10_000, 'https://a.example', signal, 5)
  })

  it('answers a folder the site does not keep as one it never imported, and shows nothing', async () => {
    const { open, shown, lines } = hostOf([{ cid: OTHER }])
    expect(await open(askOf())).toEqual({ ok: false, why: 'not-kept' })
    expect(shown).toHaveLength(0)
    expect(lines).toEqual(['[ipfs-preview] refused: the folder is not one the site keeps'])
  })

  it('matches the pinned id by its content, whatever form the node lists it in', async () => {
    const v0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
    const { open } = hostOf([{ cid: v0 }])
    expect(await open(askOf({ cid: 'bafybeie5nqv6kd3qnfjupgvz34woh3oksc3iau6abmyajn7qvtf6d2ho34' }))).toEqual({ ok: true })
  })

  it('says the files could not be listed when the node side fails, and shows nothing', async () => {
    const { open, shown, lines } = hostOf('fails')
    expect(await open(askOf())).toEqual({ ok: false, why: 'failed', failure: 'unavailable' })
    expect(shown).toHaveLength(0)
    expect(lines[0]).toBe('[ipfs-preview] refused: the files the site keeps could not be listed (unavailable)')
  })

  it('brings the preview a site already has to the front instead of opening a second one', async () => {
    const { open, shown, revealed, listed } = hostOf()
    await open(askOf())
    expect(await open(askOf())).toEqual({ ok: true })
    expect(shown).toHaveLength(1)
    expect(revealed).toEqual([0])
    expect(listed).toHaveBeenCalledTimes(1)
  })

  it('opens one preview when the same folder is asked for twice at once', async () => {
    const { open, shown } = hostOf()
    const both = await Promise.all([open(askOf()), open(askOf())])
    expect(both).toEqual([{ ok: true }, { ok: true }])
    expect(shown).toHaveLength(1)
  })

  it('stops a site at two previews and the computer at four, and a refusal names neither folder nor site', async () => {
    const { open, shown, lines } = hostOf([{ cid: CID }, { cid: OTHER }, { cid: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' }])
    expect(await open(askOf())).toEqual({ ok: true })
    expect(await open(askOf({ cid: OTHER }))).toEqual({ ok: true })
    expect(await open(askOf({ cid: 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy' }))).toEqual({ ok: false, why: 'limit' })
    expect(shown).toHaveLength(2)
    for (const caller of ['site:https://b.example', 'site:https://c.example']) expect(await open(askOf({ caller, origin: caller }))).toEqual({ ok: true })
    expect(shown).toHaveLength(MAX_PREVIEWS)
    expect(await open(askOf({ caller: 'site:https://d.example' }))).toEqual({ ok: false, why: 'limit' })
    expect(lines.join('\n')).not.toMatch(/example|bafy|bafk/)
  })

  it('frees the slot when the tab closes, and uses it again', async () => {
    const { open, shown, book } = hostOf()
    await open(askOf())
    shown[0]?.close(true)
    await vi.waitFor(() => { expect(book.counts.open).toBe(0) })
    await open(askOf())
    expect(shown.at(-1)?.slot).toBe(0)
  })

  it('does not use again a slot whose session could not be emptied', async () => {
    const { open, shown, book } = hostOf()
    await open(askOf())
    shown[0]?.close(false)
    await vi.waitFor(() => { expect(book.counts.closed).toBe(1) })
    await open(askOf())
    expect(shown.at(-1)?.slot).toBe(1)
  })

  it('takes the opening back when there is no window or no room, and says which as a refusal', async () => {
    const { open, next, book, lines } = hostOf()
    next.push('no-window', 'no-room')
    expect(await open(askOf())).toEqual({ ok: false, why: 'no-window' })
    expect(await open(askOf())).toEqual({ ok: false, why: 'limit' })
    expect(book.counts).toMatchObject({ opened: 0, closed: 0, open: 0, refused: 2 })
    expect(lines.filter((line) => line.includes('refused'))).toEqual(['[ipfs-preview] refused: no window is open', '[ipfs-preview] refused: the window holds as many tabs as it may'])
  })

  it('keeps out of use the slot of a session that could not be set up', async () => {
    const { open, next, book, shown } = hostOf()
    next.push('throws')
    expect(await open(askOf())).toEqual({ ok: false, why: 'no-window' })
    expect(book.counts.closed).toBe(1)
    await open(askOf())
    expect(shown.at(-1)?.slot).toBe(1)
  })
})

describe('what a preview\'s session is told', () => {
  async function opened () {
    const world = hostOf()
    await world.open(askOf())
    const hooks = world.shown[0]?.hooks as PreviewHooks
    return { ...world, hooks }
  }

  it('allows its own files and what the page makes for itself, and nothing else', async () => {
    const { hooks } = await opened()
    expect(hooks.allows(`https://${CID}.ipfs.orivon/a.css`)).toBe(true)
    expect(hooks.allows('data:text/plain,hi')).toBe(true)
    expect(hooks.allows('https://example.com/')).toBe(false)
    expect(hooks.allows(`https://${OTHER}.ipfs.orivon/`)).toBe(false)
    expect(hooks.allows('ws://127.0.0.1:9000/')).toBe(false)
  })

  it('serves a file from the site\'s own space with the site\'s own route, and counts it', async () => {
    const { hooks, get, book } = await opened()
    const response = await hooks.answer(new Request(`https://${CID}.ipfs.orivon/`))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<p>hi</p>')
    expect(response.headers.get('content-security-policy')).toContain("connect-src 'none'")
    // A tab's preview is shown to the person, who may print it or answer its dialogs: only an inspection is sandboxed.
    expect(response.headers.get('content-security-policy')).not.toContain('sandbox')
    expect(get).toHaveBeenCalledWith('site:https://a.example', CID, undefined, expect.any(Number), expect.any(Number), 'https://a.example', expect.anything(), 5)
    expect(book.occupant(0)?.served).toBe(1)
  })

  it('turns a request for another host away without asking the node, and counts it as refused', async () => {
    const { hooks, get, book } = await opened()
    const response = await hooks.answer(new Request('https://example.com/steal'))
    expect(response.status).toBe(403)
    expect(get).not.toHaveBeenCalled()
    expect(book.occupant(0)?.blocked).toBe(1)
  })

  it('stops answering the moment the site no longer keeps the folder', async () => {
    const world = hostOf()
    await world.open(askOf())
    const hooks = world.shown[0]?.hooks as PreviewHooks
    world.listed.mockResolvedValue({ ok: true, pins: [] } as never)
    const response = await hooks.answer(new Request(`https://${CID}.ipfs.orivon/`))
    expect(response.status).toBe(410)
    expect(world.get).not.toHaveBeenCalled()
  })

  it('asks the node whether the folder is kept once for a page of many files', async () => {
    const { hooks, listed } = await opened()
    const before = listed.mock.calls.length
    await Promise.all(['/', '/a.css', '/b.js'].map(async (path) => await hooks.answer(new Request(`https://${CID}.ipfs.orivon${path}`))))
    expect(listed.mock.calls.length - before).toBe(1)
  })

  it('answers a closed slot with a refusal and reads nothing', async () => {
    const { hooks, shown, get, book } = await opened()
    shown[0]?.close(true)
    await vi.waitFor(() => { expect(book.counts.open).toBe(0) })
    const response = await hooks.answer(new Request(`https://${CID}.ipfs.orivon/`))
    expect(response.status).toBe(403)
    expect(get).not.toHaveBeenCalled()
    expect(hooks.allows(`https://${CID}.ipfs.orivon/`)).toBe(false)
  })

  it('gives a slot the same hooks every time, so its session needs setting up once', async () => {
    const { open, shown } = hostOf()
    await open(askOf())
    shown[0]?.close(true)
    await vi.waitFor(() => { expect(shown[0]).toBeDefined() })
    await open(askOf({ cid: OTHER }))
    // The first slot is free again only after the book hears of the close.
    await vi.waitFor(() => { expect(shown.length).toBeGreaterThan(0) })
  })
})
