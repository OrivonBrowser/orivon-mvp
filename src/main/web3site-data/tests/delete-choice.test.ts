import { describe, expect, it, vi } from 'vitest'
import { providedBy } from '../../integrations/install-entry-points.js'
import { extensionsCarriedFrom } from '../../integrations/carried-extensions.js'
import type { HeldCarried } from '../../integrations/carried-extensions.js'
import { deleteSiteData, extensionsStep, integrationsStep } from '../delete-site-data.js'
import type { DeletePlan } from '../delete-site-data.js'

// What the Delete of a site takes away of what it added to the browser is the person's choice, item by item, and each item
// stays unless it was ticked. These tests run the plan the runner builds from the two steps over a site that added one
// integration and carries one extension.

const ORIGIN = 'https://site.example'
const OTHER = 'https://other.example'
const SCORE = `${ORIGIN}#score`
const BLOCKER = 'abcdefghijklmnopabcdefghijklmnop'

const entry = (id: string, origin: string, name: string) => ({ id, origin, name, type: 'web3-score' as const, builtIn: false, widget: undefined })

function held (id: string, origin: string, name: string): HeldCarried {
  return { id, name, origin, declarationId: 'blocker', hash: 'a'.repeat(64) }
}

/** A browser holding one integration and one extension from the site, and one of each from another site. */
function browser () {
  const integrations = [entry(SCORE, ORIGIN, 'Site score'), entry(`${OTHER}#score`, OTHER, 'Other score')]
  const extensions = [held(BLOCKER, ORIGIN, 'Carried blocker'), held('zyxwvutsrqponmlkzyxwvutsrqponmlk', OTHER, 'Other blocker')]
  const removedIntegrations: string[] = []
  const removedExtensions: string[] = []
  const plan = (chosen: { integrations?: readonly string[], extensions?: readonly string[] }, releaseIfLast: (origin: string) => Promise<'stays' | 'released' | 'stuck'> = async () => 'stays'): DeletePlan => ({
    refusals: [],
    steps: [
      integrationsStep({
        providedBy: (origin) => providedBy({ entries: () => integrations as never, privateSession: false }, origin),
        chosen: chosen.integrations ?? [],
        remove: async (id) => { removedIntegrations.push(id); return { ok: true } },
        releaseIfLast
      }),
      extensionsStep({
        carriedBy: (origin) => extensionsCarriedFrom(extensions, origin),
        chosen: chosen.extensions ?? [],
        remove: async (id) => { removedExtensions.push(id) }
      })
    ]
  })
  return { plan, removedIntegrations, removedExtensions, integrations, extensions }
}

describe('the Delete of a site that added an integration and carries an extension', () => {
  it('lists both, once each, for the site and no other', () => {
    const { integrations, extensions } = browser()
    expect(providedBy({ entries: () => integrations as never, privateSession: false }, ORIGIN).map((each) => each.id)).toEqual([SCORE])
    expect(extensionsCarriedFrom(extensions, ORIGIN)).toEqual([{ id: BLOCKER, name: 'Carried blocker' }])
    expect(extensionsCarriedFrom(extensions, 'https://nothing.example')).toEqual([])
  })

  it('removes neither when the person ticked nothing', async () => {
    const { plan, removedIntegrations, removedExtensions } = browser()
    expect(await deleteSiteData(plan({}), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(removedIntegrations).toEqual([])
    expect(removedExtensions).toEqual([])
  })

  it('removes only the extension when only the extension was ticked', async () => {
    const { plan, removedIntegrations, removedExtensions } = browser()
    expect(await deleteSiteData(plan({ extensions: [BLOCKER] }), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(removedExtensions).toEqual([BLOCKER])
    expect(removedIntegrations).toEqual([])
  })

  it('removes only the integration when only the integration was ticked', async () => {
    const { plan, removedIntegrations, removedExtensions } = browser()
    expect(await deleteSiteData(plan({ integrations: [SCORE] }), ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(removedIntegrations).toEqual([SCORE])
    expect(removedExtensions).toEqual([])
  })

  it('ignores an id that is not one of the site\'s, so another site\'s items cannot be removed through this one', async () => {
    const { plan, removedIntegrations, removedExtensions } = browser()
    await deleteSiteData(plan({ integrations: [`${OTHER}#score`, 'nothing'], extensions: ['zyxwvutsrqponmlkzyxwvutsrqponmlk'] }), ORIGIN)
    expect(removedIntegrations).toEqual([])
    expect(removedExtensions).toEqual([])
  })

  it('asks for what the site keeps only while it has an integration to be released once the ticked ones went, whatever was ticked', async () => {
    const release = vi.fn(async () => 'stays' as const)
    await deleteSiteData(browser().plan({}, release), ORIGIN)
    await deleteSiteData(browser().plan({ integrations: [SCORE] }, release), ORIGIN)
    expect(release.mock.calls).toEqual([[ORIGIN], [ORIGIN]])
  })

  it('names extensions when one cannot be removed, and the integration ticked beside it still goes', async () => {
    const { integrations, extensions } = browser()
    const removed: string[] = []
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({
      refusals: [],
      steps: [
        integrationsStep({ providedBy: (origin) => providedBy({ entries: () => integrations as never, privateSession: false }, origin), chosen: [SCORE], remove: async (id) => { removed.push(id); return { ok: true } }, releaseIfLast: async () => 'stays' }),
        extensionsStep({ carriedBy: (origin) => extensionsCarriedFrom(extensions, origin), chosen: [BLOCKER], remove: async () => { throw new Error('in use') } })
      ]
    }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['extensions'] })
    expect(removed).toEqual([SCORE])
  })

  it('tries every ticked extension when one is refused, then fails naming it', async () => {
    const second = held('mnopabcdefghijklmnopabcdefghijkl', ORIGIN, 'Second blocker')
    const removed: string[] = []
    const step = extensionsStep({
      carriedBy: (origin) => extensionsCarriedFrom([held(BLOCKER, ORIGIN, 'Carried blocker'), second], origin),
      chosen: [BLOCKER, second.id],
      remove: async (id) => { removed.push(id); if (id === BLOCKER) throw new Error('in use') }
    })
    await expect(step.run(ORIGIN)).rejects.toThrow(`Carried blocker (Error: in use)`)
    expect(removed).toEqual([BLOCKER, second.id])
  })

  it('is named extensions, and does nothing for a site that carries none', async () => {
    const remove = vi.fn(async () => {})
    const step = extensionsStep({ carriedBy: () => [], chosen: [BLOCKER], remove })
    expect(step.name).toBe('extensions')
    await step.run(ORIGIN)
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('a library of the site', () => {
  const LIBRARY = `${ORIGIN}#adder`
  const library = { id: LIBRARY, origin: ORIGIN, name: 'Shared adder', type: 'library' as const, builtIn: false, widget: undefined }

  it('is no item of the Delete: ticking its id removes nothing, and so can never be removed twice or fail', async () => {
    const removed: string[] = []
    const entries = [entry(SCORE, ORIGIN, 'Site score'), library]
    const step = integrationsStep({
      providedBy: (origin) => providedBy({ entries: () => entries as never, privateSession: false }, origin),
      chosen: [LIBRARY, SCORE],
      remove: async (id) => { removed.push(id); return { ok: true } },
      releaseIfLast: async () => 'stays'
    })
    await step.run(ORIGIN)
    expect(removed).toEqual([SCORE])
  })
})
