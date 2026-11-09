import { describe, expect, it, vi } from 'vitest'
import { deleteSiteData } from '../delete-site-data.js'
import { feedKeysFor, feedKeyPrincipals, feedOwners } from '../feed-principals.js'

const ORIGIN = 'https://site.example'
const SCORE = { id: `${ORIGIN}#score`, principal: 'integration:score' }
const NAMES = { id: `${ORIGIN}#names`, principal: 'integration:names' }
const WIDGET = { id: `${ORIGIN}#widget` }

describe('whose feed keys a Delete drops', () => {
  it('takes the site\'s own principal, the ones that kept files and each integration the person ticked', () => {
    expect(feedKeyPrincipals({ origin: ORIGIN, keeping: ['code:a'], ticked: [SCORE.principal], installed: [] })).toEqual([ORIGIN, 'code:a', SCORE.principal])
  })

  it('never takes the principal of an integration that stays installed, even when it kept files', () => {
    expect(feedKeyPrincipals({ origin: ORIGIN, keeping: [SCORE.principal, 'code:a'], ticked: [], installed: [SCORE.principal, NAMES.principal] })).toEqual([ORIGIN, 'code:a'])
  })

  it('leaves the keys of a ticked integration whose removal was refused, since it is still installed', () => {
    expect(feedKeyPrincipals({ origin: ORIGIN, keeping: [], ticked: [SCORE.principal, NAMES.principal], installed: [NAMES.principal] })).toEqual([ORIGIN, SCORE.principal])
  })

  it('names each principal once', () => {
    expect(feedKeyPrincipals({ origin: ORIGIN, keeping: [ORIGIN, 'code:a', 'code:a'], ticked: ['code:a'], installed: [] })).toEqual([ORIGIN, 'code:a'])
  })
})

describe('whose feeds the question counts', () => {
  it('splits the site\'s own principals from the integrations installed from it, and counts a principal of both as an integration\'s', () => {
    expect(feedOwners(ORIGIN, [SCORE.principal, 'code:a'], [SCORE.principal, NAMES.principal])).toEqual({ own: [ORIGIN, 'code:a'], integrations: [SCORE.principal, NAMES.principal] })
  })

  it('has no integration for a site that installed none', () => {
    expect(feedOwners(ORIGIN, [], [])).toEqual({ own: [ORIGIN], integrations: [] })
  })
})

describe('the step that removes the feed keys of a Delete', () => {
  /** A Delete of the site with the integrations in `installed` (as the registry lists them while the steps run) and `choice` ticked. */
  function rig (options: { installed: () => ReadonlyArray<{ id: string, principal?: string }>, integrations: readonly string[], feedKeys: boolean, keeping?: readonly string[] }) {
    const drop = vi.fn(async (_principal: string) => 1)
    const step = feedKeysFor({ installed: options.installed, keeping: () => options.keeping ?? [], drop, choice: { integrations: options.integrations, feedKeys: options.feedKeys } }, ORIGIN)
    return { drop, run: async () => await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN) }
  }

  it('keeps the keys of an integration the person left installed, and drops the site\'s own', async () => {
    const { drop, run } = rig({ installed: () => [SCORE, NAMES], integrations: [], feedKeys: true })
    expect(await run()).toEqual({ ok: true, failed: [] })
    expect(drop.mock.calls.map((call) => call[0])).toEqual([ORIGIN])
  })

  it('drops the keys of the integration the person ticked and removes, and keeps the one left', async () => {
    let installed = [SCORE, NAMES]
    const { drop, run } = rig({ installed: () => installed, integrations: [SCORE.id], feedKeys: true })
    installed = [NAMES]
    await run()
    expect(drop.mock.calls.map((call) => call[0])).toEqual([ORIGIN, SCORE.principal])
  })

  it('keeps the keys of a ticked integration that is still installed when the step runs, because its removal was refused', async () => {
    const { drop, run } = rig({ installed: () => [SCORE], integrations: [SCORE.id], feedKeys: true })
    await run()
    expect(drop.mock.calls.map((call) => call[0])).toEqual([ORIGIN])
  })

  it('has no principal for a widget, which runs as its site', async () => {
    const { drop, run } = rig({ installed: () => [WIDGET], integrations: [WIDGET.id], feedKeys: true })
    await run()
    expect(drop.mock.calls.map((call) => call[0])).toEqual([ORIGIN])
  })

  it('drops the keys of a principal that kept files and is no integration', async () => {
    const { drop, run } = rig({ installed: () => [], integrations: [], feedKeys: true, keeping: ['code:a'] })
    await run()
    expect(drop.mock.calls.map((call) => call[0])).toEqual([ORIGIN, 'code:a'])
  })

  it('drops nothing unless the keys were ticked, whatever integrations were', async () => {
    const { drop, run } = rig({ installed: () => [], integrations: [SCORE.id], feedKeys: false })
    await run()
    expect(drop).not.toHaveBeenCalled()
  })
})
