import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import type { ProviderContext, ServedParties } from '../../standards/standard-router.js'
import { createNeedsSetupNotice } from '../needs-setup-notice.js'
import { noticeSpec, NEEDS_SETUP_WORDS } from '../wallet-notice.js'

const SITE = 'https://shop.example'
const contents = { id: 7 }
const context = (signal: AbortSignal): ProviderContext => ({ signal }) as unknown as ProviderContext
const parties = (extra: Partial<ServedParties> = {}): ServedParties => ({ caller: SITE as ServedParties['caller'], ...extra })

function shown () {
  const calls: Array<{ reason: string, origin: string, caller: CodeGrantCaller, signal: AbortSignal }> = []
  return { calls, notice: async (reason: string, origin: string, caller: CodeGrantCaller, signal: AbortSignal): Promise<void> => { calls.push({ reason, origin, caller, signal }) } }
}

describe('the notice of an Account that needs setup', () => {
  afterEach(() => { vi.useRealTimers() })

  it('is put to the person on the tab of the page that asked, named by the tab itself and bound to the call', async () => {
    const out = shown()
    const abort = new AbortController()
    let on = true
    const tell = createNeedsSetupNotice({ places: { contentsById: () => undefined, stillOnContents: () => true }, notice: out.notice })
    await tell(parties({ page: { contents: () => contents, stillOn: () => on } }), context(abort.signal))
    expect(out.calls).toHaveLength(1)
    const [call] = out.calls
    expect(call).toMatchObject({ reason: 'needs-setup', origin: SITE })
    expect(call?.caller.id).toBe(contents)
    expect(call?.caller.contents?.()).toBe(contents)
    expect(call?.caller.stillOn(SITE)).toBe(true)
    on = false
    expect(call?.caller.stillOn(SITE)).toBe(false)
    expect(call?.signal).toBe(abort.signal)
  })

  it('names a site the integration works for, not the integration, and shows nothing for a chain no tab started', async () => {
    const out = shown()
    const tell = createNeedsSetupNotice({ places: { contentsById: (id) => id === 7 ? contents : undefined, stillOnContents: () => true }, notice: out.notice })
    await tell(parties({ caller: 'integration:https://tool.example#t' as ServedParties['caller'], onBehalfOf: SITE, sender: 7 }), context(new AbortController().signal))
    expect(out.calls.map((call) => call.origin)).toEqual([SITE])
    await tell(parties({ caller: 'integration:https://tool.example#t' as ServedParties['caller'] }), context(new AbortController().signal))
    await tell(parties({ page: { contents: () => contents, stillOn: () => false } }), context(new AbortController().signal))
    expect(out.calls).toHaveLength(1)
  })

  it('is not put again to the tab and site it was just closed on, for thirty seconds', async () => {
    vi.useFakeTimers()
    const out = shown()
    const tell = createNeedsSetupNotice({ places: { contentsById: () => undefined, stillOnContents: () => true }, notice: out.notice })
    const asks = (tab: object, site: string): Promise<void> => tell(parties({ caller: site as ServedParties['caller'], page: { contents: () => tab, stillOn: () => true } }), context(new AbortController().signal))
    await asks(contents, SITE)
    await asks(contents, SITE)
    expect(out.calls).toHaveLength(1)
    await asks({ id: 8 }, SITE)
    await asks(contents, 'https://other.example')
    expect(out.calls).toHaveLength(3)
    vi.advanceTimersByTime(29_000)
    await asks(contents, SITE)
    expect(out.calls).toHaveLength(3)
    vi.advanceTimersByTime(2_000)
    await asks(contents, SITE)
    expect(out.calls).toHaveLength(4)
    await asks(contents, SITE)
    expect(out.calls).toHaveLength(4)
  })

  it('is put again when the call stopped waiting before the person closed it', async () => {
    const out = shown()
    const abort = new AbortController()
    const tell = createNeedsSetupNotice({
      places: { contentsById: () => undefined, stillOnContents: () => true },
      notice: async (reason, origin, caller, signal) => { await out.notice(reason, origin, caller, signal); abort.abort() }
    })
    await tell(parties({ page: { contents: () => contents, stillOn: () => true } }), context(abort.signal))
    await tell(parties({ page: { contents: () => contents, stillOn: () => true } }), context(new AbortController().signal))
    expect(out.calls).toHaveLength(2)
  })

  it('says what is wrong and where to read why, and offers the Integrations page', () => {
    const spec = noticeSpec('needs-setup', SITE)
    expect(spec).toMatchObject({ kind: 'notice', message: NEEDS_SETUP_WORDS, buttons: ['Open Integrations', 'Close'], cancelId: 1 })
    expect(spec.detail).toMatch(/Integrations page.*row of the Account/)
  })
})
