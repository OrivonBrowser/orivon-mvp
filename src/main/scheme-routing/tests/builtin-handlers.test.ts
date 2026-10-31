import { describe, expect, it, vi } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow, PAYMENT_SHEET_ID, PAYMENT_SHEET_NAME } from '../../integrations/builtins/link-schemes.js'
import { chooseHandler, forgetHandler } from '../../integrations/link-scheme-rows.js'
import { seeded } from '../../integrations/tests/support.js'
import { fakeTab } from '../../sessions/tests/fake-tab.js'
import { activeBuiltinHandler, builtinHandlers } from '../builtin-handlers.js'

const APP = 'https://wallet.example'
const URL_ = 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001'
const SHEET_ROW = { builtIn: true as const, id: PAYMENT_SHEET_ID, type: 'link-scheme' as const, key: 'bitcoin', name: PAYMENT_SHEET_NAME, installedAt: 0 }

const fresh = (): readonly IntegrationEntry[] => seeded(SHEET_ROW, askEachTimeRow('bitcoin'), askEachTimeRow('nostr'))

describe('the table of built-in link handlers', () => {
  it('holds a handler for the payment sheet when the wallet gave one, and nothing otherwise', () => {
    const open = vi.fn()
    expect([...builtinHandlers({ paymentSheet: { open } }).keys()]).toEqual([PAYMENT_SHEET_ID])
    expect([...builtinHandlers({}).keys()]).toEqual([])
  })
})

describe('activeBuiltinHandler', () => {
  const open = vi.fn()
  const handlers = builtinHandlers({ paymentSheet: { open } })

  it('is the payment sheet\'s handler while that row is the active one of the scheme', () => {
    const found = activeBuiltinHandler(fresh(), 'bitcoin', handlers)
    expect(found).toBeDefined()
    found?.open(URL_, { tab: fakeTab(), origin: 'https://shop.example' })
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('is nothing for a scheme whose active row is Ask each time', () => {
    expect(activeBuiltinHandler(fresh(), 'nostr', handlers)).toBeUndefined()
    const asking = setState(fresh(), { id: 'builtin:ask-bitcoin', key: 'bitcoin' }, 'on')
    expect(asking.ok && activeBuiltinHandler(asking.entries, 'bitcoin', handlers)).toBeUndefined()
  })

  it('is nothing while an app the person chose holds the active place, and again when they go back', () => {
    const chosen = chooseHandler(fresh(), { scheme: 'bitcoin', origin: APP, name: 'wallet.example', now: 1 })
    expect(chosen.ok).toBe(true)
    if (!chosen.ok) return
    expect(activeBuiltinHandler(chosen.entries, 'bitcoin', handlers)).toBeUndefined()
    const back = forgetHandler(chosen.entries, 'bitcoin')
    expect(back.ok && activeBuiltinHandler(back.entries, 'bitcoin', handlers)).toBeDefined()
  })

  it('is nothing when the person switched the row off, or the scheme has no row', () => {
    const off = setState(fresh(), { id: PAYMENT_SHEET_ID, key: 'bitcoin' }, 'off')
    expect(off.ok && activeBuiltinHandler(off.entries, 'bitcoin', handlers)).toBeUndefined()
    expect(activeBuiltinHandler(fresh(), 'magnet', handlers)).toBeUndefined()
  })

  it('is nothing when the wallet gave no handler, so the row cannot take a link it has no way to open', () => {
    expect(activeBuiltinHandler(fresh(), 'bitcoin', builtinHandlers({}))).toBeUndefined()
  })
})
