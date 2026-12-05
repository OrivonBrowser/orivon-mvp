import { describe, expect, it } from 'vitest'
import { purchaseQuestion, swarmStorageDomain } from '../swarm-storage-domain.js'
import type { PurchaseFacts, StorageView, SwarmStorage } from '../../../../main/verifier/swarm-storage.js'
import type { InternalCaller } from '../../../../main/pages/internal-ipc.js'
import { normaliseSpec } from '../../../../main/shell/question/question-spec.js'
import type { QuestionResult, QuestionSpec } from '../../../../main/shell/question/question-spec.js'

const FACTS: PurchaseFacts = { size: 'A site with images, holds about 41.2 MB', days: 30, cost: '0.2621 xBZZ', fees: '0.015 xDAI', wallet: `0x${'ab'.repeat(20)}` }
const VIEW: StorageView = { node: 'ready', wallet: { state: 'unknown' }, phase: 'idle', batches: [], uploads: [] }
const CALLER = { contents: {} } as unknown as InternalCaller

interface Harness { readonly calls: string[], readonly asked: QuestionSpec[], readonly domain: ReturnType<typeof swarmStorageDomain> }

function harness (answer: QuestionResult, isPrivate = false, earlierWalletLeft = false): Harness {
  const calls: string[] = []
  const asked: QuestionSpec[] = []
  const storage: SwarmStorage = {
    view: () => { calls.push('view'); return VIEW },
    read: async () => { calls.push('read'); return VIEW },
    start: async () => { calls.push('start'); return VIEW },
    quote: async (size, days) => { calls.push(`quote ${size} ${String(days)}`); return VIEW },
    buy: async (size, days, confirm) => { calls.push(`buy ${size} ${String(days)}`); calls.push(`sure ${String(await confirm(FACTS))}`); return VIEW },
    reading: () => ({ purchases: {} as never, batch: 'none' })
  }
  return { calls, asked, domain: swarmStorageDomain({ storage, isPrivate, earlierWalletLeft: () => earlierWalletLeft, ask: async (_caller, spec) => { asked.push(spec); return answer } }) }
}

describe('the question before a purchase', () => {
  it('names the size, how long it lasts, what it costs and where the money comes from, and says it cannot be taken back', () => {
    const spec = purchaseQuestion(FACTS)
    expect(spec.facts).toEqual([
      'Size: A site with images, holds about 41.2 MB',
      'Lasts: 30 days',
      'Cost: 0.2621 xBZZ, and up to 0.015 xDAI in fees',
      `Paid from: 0x${'ab'.repeat(20)}`
    ])
    expect(spec.message).toMatch(/cannot be refunded or cancelled/)
  })

  it('has Cancel as the way out and the default, and a Buy that ignores a click that was meant for the page', () => {
    const view = normaliseSpec(purchaseQuestion(FACTS))
    expect(view.buttons).toEqual(['Buy storage', 'Cancel'])
    expect(view.cancelId).toBe(1)
    expect(view.guarded).toContain(0)
    expect(view.focus).toBe(1)
    expect(view.facts).toHaveLength(4)
  })
})

describe('the storage domain', () => {
  it('serves the package page of the browser\'s own Swarm package, and nothing else', () => {
    expect(harness({ response: 1, checkboxChecked: false }).domain.pages).toEqual(['package-gui'])
  })

  it('answers each command with the storage\'s view, and ignores what it does not know', async () => {
    const { domain, calls } = harness({ response: 1, checkboxChecked: false })
    for (const type of ['view', 'read', 'start']) expect(await domain.handle({ type }, CALLER)).toBe(VIEW)
    expect(await domain.handle({ type: 'quote', size: 'medium', days: 30 }, CALLER)).toBe(VIEW)
    expect(calls).toEqual(['view', 'read', 'start', 'quote medium 30'])
    for (const command of [undefined, null, 'view', { type: 'sell' }, {}]) expect(await domain.handle(command, CALLER)).toBeUndefined()
  })

  it('says in its first view, and only there, that an earlier version\'s wallet was left where it was, when the move into the node\'s page failed', async () => {
    const left = harness({ response: 1, checkboxChecked: false }, false, true)
    expect(await left.domain.handle({ type: 'view' }, CALLER)).toEqual({ ...VIEW, earlierWalletLeft: true })
    expect(await left.domain.handle({ type: 'read' }, CALLER)).toBe(VIEW)
    const carried = harness({ response: 1, checkboxChecked: false })
    expect(await carried.domain.handle({ type: 'view' }, CALLER)).toBe(VIEW)
  })

  it('refuses a quote or a purchase that does not name a size and a whole number of days', async () => {
    const { domain, calls } = harness({ response: 1, checkboxChecked: false })
    for (const type of ['quote', 'buy']) {
      for (const command of [{ type }, { type, size: 'medium' }, { type, size: 5, days: 30 }, { type, size: 'medium', days: '30' }, { type, size: 'medium', days: 1.5 }]) {
        expect(await domain.handle(command, CALLER), JSON.stringify(command)).toBeUndefined()
      }
    }
    expect(calls).toEqual([])
  })

  it('takes a pressed Buy as a yes, and nothing else as one', async () => {
    const yes = harness({ response: 0, checkboxChecked: false, clicked: true })
    await yes.domain.handle({ type: 'buy', size: 'medium', days: 30 }, CALLER)
    expect(yes.calls).toEqual(['buy medium 30', 'sure true'])
    expect(yes.asked).toEqual([purchaseQuestion(FACTS)])
    for (const answer of [{ response: 1, checkboxChecked: false, clicked: true as const }, { response: 0, checkboxChecked: false }, { response: 1, checkboxChecked: false }]) {
      const no = harness(answer)
      await no.domain.handle({ type: 'buy', size: 'medium', days: 30 }, CALLER)
      expect(no.calls, JSON.stringify(answer)).toEqual(['buy medium 30', 'sure false'])
    }
  })

  it('is unavailable in a private window, and does nothing there', async () => {
    const { domain, calls } = harness({ response: 0, checkboxChecked: false, clicked: true }, true)
    for (const command of [{ type: 'view' }, { type: 'read' }, { type: 'start' }, { type: 'quote', size: 'medium', days: 30 }, { type: 'buy', size: 'medium', days: 30 }]) {
      expect(await domain.handle(command, CALLER)).toEqual({ unavailable: 'private' })
    }
    expect(calls).toEqual([])
  })
})
