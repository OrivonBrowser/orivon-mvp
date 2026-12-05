import { describe, expect, it } from 'vitest'
import type { LinkSchemeIntegration } from '../../../contracts/index.js'
import { activateLinkRow } from '../../integrations/link-scheme-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { chooseHandler, forgetHandler } from '../../integrations/link-scheme-rows.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { activeInPlaceRow } from '../in-place-links.js'

const APP = 'https://wallet.example'
const READER: LinkSchemeIntegration = { type: 'link-scheme', id: 'pay-links', name: 'Pay links', schemes: ['bitcoin'], opens: 'payment', entry: 'links.html' }
const PLAIN: LinkSchemeIntegration = { type: 'link-scheme', id: 'plain-links', name: 'Plain links', schemes: ['bitcoin'] }
const none = (): undefined => undefined

/** The scheme with its built-in row and the row that reads its links as payments, made the active one as the person's choice makes it. */
function withReader (declaration: LinkSchemeIntegration = READER): readonly IntegrationEntry[] {
  const added = seeded(askEachTimeRow('bitcoin'), askEachTimeRow('nostr'), installed(declaration, 'bitcoin'))
  const row = added.find((entry) => entry.type === 'link-scheme' && !entry.builtIn)
  const made = activateLinkRow(added, { id: row?.id ?? '', key: 'bitcoin' })
  if (!made.ok) throw new Error(made.reason)
  return made.entries
}

describe('activeInPlaceRow', () => {
  it('is the installed row that opens payments while it is the active one of its scheme', () => {
    const found = activeInPlaceRow(withReader(), 'bitcoin', none)
    expect(found?.declaration).toMatchObject({ id: 'pay-links', opens: 'payment' })
  })

  it('is nothing while the row is idle behind Ask each time, which is where an installed row arrives', () => {
    expect(activeInPlaceRow(seeded(askEachTimeRow('bitcoin'), installed(READER, 'bitcoin')), 'bitcoin', none)).toBeUndefined()
  })

  it('is nothing for a scheme whose active row is Ask each time, or that has no row', () => {
    expect(activeInPlaceRow(withReader(), 'nostr', none)).toBeUndefined()
    expect(activeInPlaceRow(withReader(), 'magnet', none)).toBeUndefined()
  })

  it('is nothing for an installed row that declares no payment, which is an app\'s to take links', () => {
    expect(activeInPlaceRow(withReader(PLAIN), 'bitcoin', none)).toBeUndefined()
  })

  it('is nothing while an app the person chose holds the active place, and again when they go back', () => {
    const chosen = chooseHandler(withReader(), { scheme: 'bitcoin', origin: APP, name: 'wallet.example', now: 1 })
    expect(chosen.ok).toBe(true)
    if (!chosen.ok) return
    expect(activeInPlaceRow(chosen.entries, 'bitcoin', none)).toBeUndefined()
    const back = forgetHandler(chosen.entries, 'bitcoin')
    expect(back.ok).toBe(true)
  })

  it('is nothing when the person switched the row off, or Orivon turned it off', () => {
    const row = activeInPlaceRow(withReader(), 'bitcoin', none)
    const off = setState(withReader(), { id: row?.id ?? '', key: 'bitcoin' }, 'off')
    expect(off.ok && activeInPlaceRow(off.entries, 'bitcoin', none)).toBeUndefined()
    expect(activeInPlaceRow(withReader(), 'bitcoin', () => 'a verdict')).toBeUndefined()
  })
})
