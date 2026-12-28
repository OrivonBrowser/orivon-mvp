import { describe, expect, it, vi } from 'vitest'
import type { LinkSchemeIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow } from '../../integrations/builtins/link-schemes.js'
import { activateLinkRow } from '../../integrations/link-scheme-rows.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { fakeTab } from '../../sessions/tests/fake-tab.js'
import { createAppDirectory } from '../app-directory.js'
import { OpenUrlQueue } from '../open-url-queue.js'
import { SchemeChoices } from '../scheme-choices.js'
import { createSchemeRouting } from '../scheme-routing.js'

const APP = 'https://wallet.example'
const LINK = 'bitcoin:bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4?amount=0.001'
const READER: LinkSchemeIntegration = { type: 'link-scheme', id: 'pay-links', name: 'Pay links', schemes: ['bitcoin'], opens: 'payment', entry: 'links.html' }

/** The scheme's built-in row and the row that reads its links as payments, which the person made the active one. */
function activeReader (): readonly IntegrationEntry[] {
  const added = seeded(askEachTimeRow('bitcoin'), installed(READER, 'bitcoin'))
  const id = added.find((entry) => !entry.builtIn)?.id ?? ''
  const made = activateLinkRow(added, { id, key: 'bitcoin' })
  if (!made.ok) throw new Error(made.reason)
  return made.entries
}

function setup (options: { entries?: readonly IntegrationEntry[], withEntries?: boolean, withOpener?: boolean, revoked?: boolean } = {}) {
  let entries = options.entries ?? activeReader()
  const open = vi.fn()
  const choices = new SchemeChoices(null)
  const { routing } = createSchemeRouting({
    apps: createAppDirectory(() => undefined),
    choices,
    queue: new OpenUrlQueue(),
    chooseApp: async () => ({ kind: 'cancel' as const }),
    confirmDefault: async () => true,
    showApp: () => undefined,
    takeActivation: () => true,
    ...(options.withEntries === false ? {} : { entries: () => entries }),
    ...(options.withOpener === false ? {} : { inPlace: { open } }),
    revocationOf: () => options.revoked === true ? 'turned off' : undefined
  })
  return { routing, choices, open, set: (next: readonly IntegrationEntry[]) => { entries = next } }
}

describe('routing.inPlace', () => {
  it('hands the link to the opener with the row that is the active one of its scheme and the page it came from', () => {
    const { routing, open } = setup()
    const tab = fakeTab()
    expect(routing.inPlace?.('bitcoin', LINK, { tab, origin: 'https://shop.example' })).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0]?.[0]).toMatchObject({ declaration: { id: 'pay-links' } })
    expect(open.mock.calls[0]?.slice(1)).toEqual([LINK, { tab, origin: 'https://shop.example' }])
  })

  it('reads the registry at each link, so a row the person switched is followed at once', () => {
    const { routing, open, set } = setup()
    const from = { tab: fakeTab(), origin: 'https://shop.example' }
    set(seeded(askEachTimeRow('bitcoin'), installed(READER, 'bitcoin')))
    expect(routing.inPlace?.('bitcoin', LINK, from)).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('reads the link in place when the choice the session holds is the active row\'s own site, as every normal session holds it', () => {
    const { routing, choices, open } = setup()
    const own = activeReader().find((entry) => !entry.builtIn)?.origin
    vi.spyOn(choices, 'get').mockReturnValue(own)
    expect(routing.inPlace?.('bitcoin', LINK, { tab: fakeTab(), origin: 'https://shop.example' })).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('leaves the link to the app the person chose, even in a private session where the choice lives in memory', () => {
    const { routing, choices, open } = setup()
    choices.set('bitcoin', APP)
    expect(routing.inPlace?.('bitcoin', LINK, { tab: fakeTab(), origin: 'https://shop.example' })).toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('takes nothing from a row Orivon turned off, for a scheme with no such row, or when it was given no registry or no opener', () => {
    const from = { tab: fakeTab(), origin: 'https://shop.example' }
    expect(setup({ revoked: true }).routing.inPlace?.('bitcoin', LINK, from)).toBe(false)
    expect(setup().routing.inPlace?.('magnet', 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567', from)).toBe(false)
    expect(setup({ withEntries: false }).routing.inPlace?.('bitcoin', LINK, from)).toBe(false)
    expect(setup({ withOpener: false }).routing.inPlace?.('bitcoin', LINK, from)).toBe(false)
  })
})
