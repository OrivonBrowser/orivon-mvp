import { describe, expect, it, vi } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow, PAYMENT_SHEET_ID, PAYMENT_SHEET_NAME } from '../../integrations/builtins/link-schemes.js'
import { seeded } from '../../integrations/tests/support.js'
import { fakeTab } from '../../sessions/tests/fake-tab.js'
import { createAppDirectory } from '../app-directory.js'
import { builtinHandlers } from '../builtin-handlers.js'
import { OpenUrlQueue } from '../open-url-queue.js'
import { SchemeChoices } from '../scheme-choices.js'
import { createSchemeRouting } from '../scheme-routing.js'

const APP = 'https://wallet.example'
const LINK = 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001'
const SHEET_ROW = { builtIn: true as const, id: PAYMENT_SHEET_ID, type: 'link-scheme' as const, key: 'bitcoin', name: PAYMENT_SHEET_NAME, installedAt: 0 }

function setup (options: { entries?: readonly IntegrationEntry[], withEntries?: boolean, withHandlers?: boolean } = {}) {
  let entries = options.entries ?? seeded(SHEET_ROW, askEachTimeRow('bitcoin'))
  const open = vi.fn()
  const choices = new SchemeChoices(null)
  const { routing } = createSchemeRouting({
    apps: createAppDirectory(() => undefined),
    choices,
    queue: new OpenUrlQueue(),
    chooseApp: async () => ({ kind: 'cancel' as const }),
    confirmDefault: async () => true,
    showApp: () => {},
    ...(options.withEntries === false ? {} : { entries: () => entries }),
    ...(options.withHandlers === false ? {} : { builtIns: builtinHandlers({ paymentSheet: { open } }) })
  })
  return { routing, choices, open, set: (next: readonly IntegrationEntry[]) => { entries = next } }
}

describe('routing.builtIn', () => {
  it('hands the link to the built-in that is the active row of its scheme, with the page it came from', () => {
    const { routing, open } = setup()
    const tab = fakeTab()
    expect(routing.builtIn?.('bitcoin', LINK, { tab, origin: 'https://shop.example' })).toBe(true)
    expect(open).toHaveBeenCalledWith(LINK, { tab, origin: 'https://shop.example' })
  })

  it('reads the registry at each link, so a row the person switched is followed at once', () => {
    const { routing, open, set } = setup()
    const from = { tab: fakeTab(), origin: 'https://shop.example' }
    const asking = setState(seeded(SHEET_ROW, askEachTimeRow('bitcoin')), { id: 'builtin:ask-bitcoin', key: 'bitcoin' }, 'on')
    expect(asking.ok).toBe(true)
    if (asking.ok) set(asking.entries)
    expect(routing.builtIn?.('bitcoin', LINK, from)).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('leaves the link to the app the person chose, even in a private session where the choice lives in memory', () => {
    const { routing, choices, open } = setup()
    choices.set('bitcoin', APP)
    expect(routing.builtIn?.('bitcoin', LINK, { tab: fakeTab(), origin: 'https://shop.example' })).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('takes nothing for a scheme with no built-in handler, and nothing when it was given no registry or no handlers', () => {
    const from = { tab: fakeTab(), origin: 'https://shop.example' }
    expect(setup().routing.builtIn?.('magnet', 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', from)).toBe(false)
    expect(setup({ withEntries: false }).routing.builtIn?.('bitcoin', LINK, from)).toBe(false)
    expect(setup({ withHandlers: false }).routing.builtIn?.('bitcoin', LINK, from)).toBe(false)
  })
})
