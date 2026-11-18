import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { askEachTimeRow, systemRow } from '../../integrations/builtins/link-schemes.js'
import { chooseHandler, setLinkChoice } from '../../integrations/link-scheme-rows.js'
import { seeded } from '../../integrations/tests/support.js'
import { createAppDirectory } from '../app-directory.js'
import { OpenUrlQueue } from '../open-url-queue.js'
import { SchemeChoices } from '../scheme-choices.js'
import { createSchemeRouting } from '../scheme-routing.js'

const APP = 'https://torrent.example'

function setup (options: { entries?: readonly IntegrationEntry[], withEntries?: boolean } = {}) {
  let entries = options.entries ?? seeded(askEachTimeRow('magnet'), systemRow('magnet'), askEachTimeRow('nostr'), systemRow('nostr'))
  const choices = new SchemeChoices(null)
  const { routing } = createSchemeRouting({
    apps: createAppDirectory(() => undefined),
    choices,
    queue: new OpenUrlQueue(),
    chooseApp: async () => ({ kind: 'cancel' as const }),
    confirmDefault: async () => true,
    showApp: () => {},
    ...(options.withEntries === false ? {} : { entries: () => entries })
  })
  const choose = (scheme: string, choice: 'ask' | 'system'): void => {
    const edit = setLinkChoice(entries, { scheme, choice })
    if (!edit.ok) throw new Error(edit.reason)
    entries = edit.entries
  }
  return { routing, choices, choose, set: (next: readonly IntegrationEntry[]) => { entries = next } }
}

describe('routing.handsToSystem', () => {
  it('is true only for the scheme whose active row is the system one, and reads the registry at each link', () => {
    const { routing, choose } = setup()
    expect(routing.handsToSystem?.('magnet')).toBe(false)
    choose('magnet', 'system')
    expect(routing.handsToSystem?.('magnet')).toBe(true)
    expect(routing.handsToSystem?.('nostr')).toBe(false)
    choose('magnet', 'ask')
    expect(routing.handsToSystem?.('magnet')).toBe(false)
  })

  it('is false for a scheme the registry holds no rows of, and when the routing was given no registry', () => {
    expect(setup().routing.handsToSystem?.('tel')).toBe(false)
    const none = setup({ withEntries: false })
    expect(none.routing.handsToSystem?.('magnet')).toBe(false)
  })

  it('leaves a link to the app the person chose in this run, which is the more recent word', () => {
    const { routing, choices, choose } = setup()
    choose('magnet', 'system')
    choices.set('magnet', APP)
    expect(routing.handsToSystem?.('magnet')).toBe(false)
    choices.forget('magnet')
    expect(routing.handsToSystem?.('magnet')).toBe(true)
  })

  it('is false once an app takes the active place from the system row', () => {
    const { routing, choose, set } = setup()
    choose('magnet', 'system')
    expect(routing.handsToSystem?.('magnet')).toBe(true)
    const chosen = chooseHandler(seeded(askEachTimeRow('magnet'), systemRow('magnet')), { scheme: 'magnet', origin: APP, name: 'torrent.example', now: 1 })
    expect(chosen.ok).toBe(true)
    if (chosen.ok) set(chosen.entries)
    expect(routing.handsToSystem?.('magnet')).toBe(false)
  })
})
