// An installed link-scheme row is the person's consent for its own scheme, given in the install question: the site it belongs
// to is a candidate for that scheme with no capability grant, and for no other scheme. What a row means is
// ../../integrations/tests/link-scheme-rows.test.ts's job; this is what the directory and the host do with it.
import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Manifest } from '../../../contracts/index.js'
import type { AppLinkOption } from '../../sessions/external-links.js'
import { fakeTab } from '../../sessions/tests/fake-tab.js'
import { createAppDirectory, type DirectoryBroker } from '../app-directory.js'
import { OpenUrlQueue } from '../open-url-queue.js'
import { SchemeChoices } from '../scheme-choices.js'
import { createSchemeRouting } from '../scheme-routing.js'

const SITE = 'https://fixlink.example'
const NOBODY = 'https://nobody.example'
const MAGNET = 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567'
const MAIL = 'mailto:someone@example.com'

/** A broker that has loaded nothing and granted nothing: every site here is a candidate by its row alone. */
function emptyBroker (manifest?: Manifest): DirectoryBroker {
  const app: Pick<Broker['app'], 'registeredOriginsSync' | 'hasGrantsSync' | 'manifest'> = {
    registeredOriginsSync: () => manifest === undefined ? [] : [NOBODY],
    hasGrantsSync: () => false,
    manifest: async () => {
      if (manifest === undefined) throw new Error('not registered')
      return manifest
    }
  }
  return { app }
}

/** The rows the person installed, as the registry reads them: a row there, and `on` says whether it is switched off. */
function rows (initial: Record<string, readonly string[]> = { [SITE]: ['magnet'] }): { declared: (scheme: string) => readonly AppLinkOption[], declaresAny: (origin: string) => boolean, remove: (origin: string) => void } {
  const installed = new Map(Object.entries(initial))
  return {
    declared: (scheme) => [...installed].filter(([, schemes]) => schemes.includes(scheme)).map(([origin]) => ({ origin, name: 'Link app' })),
    declaresAny: (origin) => (installed.get(origin) ?? []).length > 0,
    remove: (origin) => { installed.delete(origin) }
  }
}

function build (broker: DirectoryBroker = emptyBroker()): ReturnType<typeof wire> & { remove: (origin: string) => void } {
  const installed = rows()
  return { ...wire(broker, installed), remove: installed.remove }
}

function wire (broker: DirectoryBroker, installed: ReturnType<typeof rows>) {
  const choices = new SchemeChoices(null)
  const queue = new OpenUrlQueue()
  const confirmDefault = vi.fn(async (_tab: unknown, _question: { scheme: string, origin: string, replaces?: string | undefined }) => true)
  const showApp = vi.fn()
  const apps = createAppDirectory(() => broker, installed.declared, installed.declaresAny)
  const { routing, host } = createSchemeRouting({ apps, choices, queue, chooseApp: async () => ({ kind: 'cancel' as const }), confirmDefault, showApp, takeActivation: () => true })
  return { apps, routing, host, choices, queue, confirmDefault, showApp }
}

const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

describe('the directory, for a site that holds no grant', () => {
  it('offers the site its installed row names, for that scheme only', async () => {
    const { apps } = build()
    expect(await apps.appsFor('magnet')).toEqual([{ origin: SITE, name: 'Link app' }])
    expect(await apps.appAt(SITE, 'magnet')).toEqual({ origin: SITE, name: 'Link app' })
    expect(await apps.appsFor('mailto')).toEqual([])
    expect(await apps.appAt(SITE, 'mailto')).toBeUndefined()
    expect(await apps.appAt(NOBODY, 'magnet')).toBeUndefined()
  })

  it('says whether a row of the site names a scheme, and any scheme when none is asked about', () => {
    const { apps } = build()
    expect([apps.declares(SITE, 'magnet'), apps.declares(SITE, 'mailto'), apps.declares(SITE), apps.declares(NOBODY, 'magnet'), apps.declares(NOBODY)]).toEqual([true, false, true, false, false])
  })

  it('never says it for a scheme the browser keeps for itself', () => {
    const rowOf = rows({ [SITE]: ['https', 'orivon'] })
    const apps = createAppDirectory(() => emptyBroker(), rowOf.declared, rowOf.declaresAny)
    expect([apps.declares(SITE, 'https'), apps.declares(SITE, 'orivon')]).toEqual([false, false])
  })

  it('stops offering the site once its row is gone', async () => {
    const { apps, remove } = build()
    remove(SITE)
    expect(await apps.appsFor('magnet')).toEqual([])
    expect(await apps.appAt(SITE, 'magnet')).toBeUndefined()
    expect(apps.declares(SITE, 'magnet')).toBe(false)
    expect(apps.declares(SITE)).toBe(false)
  })

  it('still needs a grant for what only a manifest lists', async () => {
    const manifest = { orivonApiVersion: 0, id: 'x.y', name: 'Mail', version: '1.0.0', entry: 'index.html', capabilities: { protocols: ['mailto'] } } as Manifest
    const apps = createAppDirectory(() => emptyBroker(manifest), rows().declared, rows().declaresAny)
    expect(await apps.appAt(NOBODY, 'mailto')).toBeUndefined()
    expect(await apps.appsFor('mailto')).toEqual([])
  })
})

describe('the host, for a site that holds no grant', () => {
  it('delivers a link of the row\'s scheme to the site, and of no other scheme', async () => {
    const { routing, queue, showApp } = build()
    const tab = fakeTab()
    routing.open(SITE, MAGNET, tab)
    routing.open(SITE, MAIL, tab)
    await settle()
    expect(queue.pending(SITE)).toBe(1)
    expect(showApp).toHaveBeenCalledTimes(1)
    expect(showApp).toHaveBeenCalledWith(SITE, tab)
  })

  it('delivers nothing once the row is gone: the answer is read again at the moment of delivery', async () => {
    const { routing, queue, remove } = build()
    remove(SITE)
    routing.open(SITE, MAGNET, fakeTab())
    await settle()
    expect(queue.pending(SITE)).toBe(0)
  })

  it('asks the person and records the default for the row\'s scheme', async () => {
    const { host, choices, confirmDefault } = build()
    const tab = fakeTab()
    expect(await host.requestHandler(SITE, 'magnet', { contents: () => tab })).toBe(true)
    expect(confirmDefault).toHaveBeenCalledWith(tab, { scheme: 'magnet', origin: SITE, replaces: undefined })
    expect(choices.get('magnet')).toBe(SITE)
    expect(await host.isHandler(SITE, 'magnet')).toBe(true)
  })

  it('refuses without asking for a scheme its row does not name, and for a site with no row', async () => {
    const { host, confirmDefault } = build()
    expect(await host.requestHandler(SITE, 'mailto', { contents: () => fakeTab() })).toBe(false)
    expect(await host.requestHandler(NOBODY, 'magnet', { contents: () => fakeTab() })).toBe(false)
    expect(confirmDefault).not.toHaveBeenCalled()
  })

  it('is no longer the handler of a scheme once its row is gone, though it was chosen', async () => {
    const { host, choices, remove } = build()
    choices.set('magnet', SITE)
    expect(await host.isHandler(SITE, 'magnet')).toBe(true)
    remove(SITE)
    expect(await host.isHandler(SITE, 'magnet')).toBe(false)
  })

  it('says to the control channel which sites hold a row, so it may reach them without a grant', () => {
    const { host } = build()
    expect([host.declares(SITE, 'magnet'), host.declares(SITE, 'mailto'), host.declares(SITE), host.declares(NOBODY)]).toEqual([true, false, true, false])
  })
})
