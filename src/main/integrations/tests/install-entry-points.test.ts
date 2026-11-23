import { describe, expect, it, vi } from 'vitest'
import { installAddress, installedFrom, libraryIdsOf, librariesOf, providedBy, createInstallEntryPoints } from '../install-entry-points.js'
import type { InstallRunResult } from '../install-runner.js'
import type { Integration } from '../../../contracts/index.js'
import { addWidget } from '../../../integrations/registry-edit.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { chooseHandler } from '../link-scheme-rows.js'
import { cryptoDeclaration, installed, nodeDeclaration, ORIGIN, OTHER_ORIGIN, builtIn, seeded } from './support.js'

describe('installAddress', () => {
  it.each([
    ['bisq.eth', 'https://bisq.eth/'],
    ['  bisq.eth  ', 'https://bisq.eth/'],
    ['https://bisq.eth', 'https://bisq.eth/'],
    ['https://site.example/some/page?x=1', 'https://site.example/'],
    ['http://127.0.0.1:8080/x', 'http://127.0.0.1:8080/'],
    ['Site.Example', 'https://site.example/'],
    ['site.example:8443', 'https://site.example:8443/']
  ])('reads %j as %j', (typed, address) => {
    expect(installAddress(typed)).toEqual({ ok: true, address })
  })

  it.each([
    '',
    '   ',
    'ftp://site.example',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:pass@site.example/',
    'two words.eth',
    'site.example\nother.example',
    'https://',
    'not a host',
    '//site.example',
    `https://${'a'.repeat(3000)}.example`
  ])('refuses %j', (typed) => {
    const result = installAddress(typed)
    expect(result.ok).toBe(false)
  })

  it('refuses what is not text', () => {
    expect(installAddress(undefined).ok).toBe(false)
    expect(installAddress(42).ok).toBe(false)
  })

  it('says of an address that is not a website\'s that it cannot name a publisher, and what to type instead', () => {
    const typed = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    expect(installAddress(typed)).toEqual({ ok: false, words: 'ipfs:// addresses cannot name a publisher, so no integration can be added from one. Type a name such as bisq.eth, or an https address.' })
    expect(installAddress('bzz://abc/index.html')).toMatchObject({ ok: false, words: expect.stringMatching(/^bzz:\/\/ addresses cannot name a publisher/) })
    expect(installAddress('ftp://site.example')).toMatchObject({ ok: false, words: expect.stringMatching(/^ftp:\/\/ addresses cannot name a publisher/) })
  })

  it('says of anything else that is no site\'s address that it is not one', () => {
    for (const typed of ['', 'two words.eth', 'https://user:pass@site.example/', '//site.example']) {
      expect(installAddress(typed)).toEqual({ ok: false, words: 'That is not the address of a site. Type a name such as bisq.eth, or an https address.' })
    }
  })
})

describe('providedBy', () => {
  it('lists each integration an origin added once, with its type in words, and no built-in', () => {
    const entries = seeded(
      builtIn('wallet', 'crypto', 'BTC_0_1'),
      installed(cryptoDeclaration('gold', ['XMR_0_1', 'LTC_0_1']), 'XMR_0_1'),
      installed(cryptoDeclaration('gold', ['XMR_0_1', 'LTC_0_1']), 'LTC_0_1'),
      installed(nodeDeclaration('node', ['BTC_NET_0_1']), 'BTC_NET_0_1'),
      installed(cryptoDeclaration('theirs'), 'XMR_0_1', OTHER_ORIGIN)
    )
    expect(providedBy({ entries: () => entries, privateSession: false }, ORIGIN)).toEqual([
      { id: `${ORIGIN}#gold`, name: 'GOLD', typeWords: 'crypto', principal: `integration:${ORIGIN}#gold` },
      { id: `${ORIGIN}#node`, name: 'NODE', typeWords: 'network node', principal: `integration:${ORIGIN}#node` }
    ])
  })

  it('names a widget a widget, whatever type its row is kept under', () => {
    const base = seeded(installed(cryptoDeclaration('gold'), 'XMR_0_1'))
    const added = addWidget(base, { origin: ORIGIN, widget: { id: 'weather', name: 'Weather', entry: 'w.html' }, installedAt: 3 })
    if (!added.ok) throw new Error('refused')
    expect(providedBy({ entries: () => added.entries, privateSession: false }, ORIGIN)).toEqual([
      { id: `${ORIGIN}#gold`, name: 'GOLD', typeWords: 'crypto', principal: `integration:${ORIGIN}#gold` },
      { id: `${ORIGIN}#widget:weather`, name: 'Weather', typeWords: 'Widget' }
    ])
  })

  it('lists nothing for an origin that added nothing', () => {
    expect(providedBy({ entries: () => seeded(installed(cryptoDeclaration('gold'), 'XMR_0_1')), privateSession: false }, OTHER_ORIGIN)).toEqual([])
  })

  it('lists nothing in a private window, whatever the profile holds', () => {
    expect(providedBy({ entries: () => seeded(installed(cryptoDeclaration('gold'), 'XMR_0_1')), privateSession: true }, ORIGIN)).toEqual([])
  })

  const library = { type: 'library', id: 'adder', name: 'Shared adder', library: 'lib.add@1.0.0', module: 'lib/add.wasm', hash: 'a'.repeat(64) } as unknown as Integration
  const withLibrary = (): ReturnType<typeof seeded> => seeded(installed(cryptoDeclaration('gold'), 'XMR_0_1'), installed(library, keysOf(library)[0] ?? ''))

  it('lists no library: it can be neither kept nor removed on its own, and goes with the last integration of its site', () => {
    expect(providedBy({ entries: () => withLibrary(), privateSession: false }, ORIGIN).map((each) => each.id)).toEqual([`${ORIGIN}#gold`])
    expect(librariesOf({ entries: () => withLibrary(), privateSession: false, holdsUnreadable: () => false }, ORIGIN)).toEqual([{ id: `${ORIGIN}#adder`, name: 'Shared adder' }])
  })

  it('lists no library in a private window either, and no library of another site', () => {
    expect(librariesOf({ entries: () => withLibrary(), privateSession: true, holdsUnreadable: () => false }, ORIGIN).map((library) => library.name)).toEqual([])
    expect(librariesOf({ entries: () => withLibrary(), privateSession: false, holdsUnreadable: () => false }, OTHER_ORIGIN).map((library) => library.name)).toEqual([])
  })

  it('lists no library of a site that holds a row this build cannot read, which may be one of its libraries or one an integration of it uses', () => {
    const held = { entries: () => withLibrary(), privateSession: false, holdsUnreadable: (origin: string) => origin === ORIGIN }
    expect(librariesOf(held, ORIGIN)).toEqual([])
    expect([...libraryIdsOf(held, ORIGIN)]).toEqual([])
    expect(librariesOf(held, OTHER_ORIGIN)).toEqual([])
  })

  it('names the ids of the libraries of a site apart, none in a private window and none of another site', () => {
    expect([...libraryIdsOf({ entries: () => withLibrary(), privateSession: false, holdsUnreadable: () => false }, ORIGIN)]).toEqual([`${ORIGIN}#adder`])
    expect([...libraryIdsOf({ entries: () => withLibrary(), privateSession: true, holdsUnreadable: () => false }, ORIGIN)]).toEqual([])
    expect([...libraryIdsOf({ entries: () => withLibrary(), privateSession: false, holdsUnreadable: () => false }, OTHER_ORIGIN)]).toEqual([])
  })

  it('lists no row the browser made to remember the app chosen for a kind of link: that is a choice, not an installed integration', () => {
    const chosen = chooseHandler(withLibrary(), { scheme: 'magnet', origin: ORIGIN, name: 'site.example', now: 5 })
    if (!chosen.ok) throw new Error('refused')
    expect(chosen.entries.some((each) => each.type === 'link-scheme' && each.origin === ORIGIN && !each.builtIn)).toBe(true)
    expect(providedBy({ entries: () => chosen.entries, privateSession: false }, ORIGIN).map((each) => each.id)).toEqual([`${ORIGIN}#gold`])
  })
})

describe('installedFrom', () => {
  it('names what the profile holds for a site whatever the window: the private window\'s listing hides it, and what stays must still be spared', () => {
    const entries = seeded(builtIn('wallet', 'crypto', 'BTC_0_1'), installed(cryptoDeclaration('gold'), 'XMR_0_1'), installed(cryptoDeclaration('theirs'), 'XMR_0_1', OTHER_ORIGIN))
    expect(installedFrom(entries, ORIGIN).map((each) => each.principal)).toEqual([`integration:${ORIGIN}#gold`])
    expect(providedBy({ entries: () => entries, privateSession: true }, ORIGIN)).toEqual([])
  })
})

describe('the entry points of an install', () => {
  const installedResult: InstallRunResult = { outcome: 'installed', ids: [`${ORIGIN}#gold`], bundleHash: undefined }

  function build (options: { isPrivate?: boolean, result?: InstallRunResult } = {}) {
    const install = vi.fn(async (_request: unknown) => options.result ?? installedResult)
    const points = createInstallEntryPoints({ install: { install }, integrations: { privateSession: options.isPrivate ?? false } })
    return { install, points }
  }

  it('installFrom reads the typed address as an origin and asks the install for everything the site offers', async () => {
    const { install, points } = build()
    expect(await points.installFrom('site.example')).toEqual({ ok: true })
    expect(install).toHaveBeenCalledWith({ hintedUrl: 'https://site.example/' })
  })

  it('installFrom passes the tab that asked, so the question opens there', async () => {
    const { install, points } = build()
    const caller = { window: () => undefined, stillOn: () => true, contents: {} } as never
    await points.installFrom('site.example', caller)
    expect(install).toHaveBeenCalledWith({ hintedUrl: 'https://site.example/', caller })
  })

  it('installFrom refuses an address that names no site, and asks nothing', async () => {
    const { install, points } = build()
    expect(await points.installFrom('ftp://site.example')).toMatchObject({ ok: false, reason: 'invalid-request' })
    expect(install).not.toHaveBeenCalled()
  })

  it('installFrom in a private window refuses with the private words, and asks nothing', async () => {
    const { install, points } = build({ isPrivate: true })
    expect(await points.installFrom('site.example')).toEqual({ ok: false, reason: 'private-session', detail: 'Integrations cannot be added in a private window. Add them in a normal window.' })
    expect(install).not.toHaveBeenCalled()
  })

  it('addOne asks for the one integration, by its id, of the origin the popup is about', async () => {
    const { install, points } = build()
    expect(await points.addOne(ORIGIN, 'gold')).toEqual({ outcome: 'installed' })
    expect(install).toHaveBeenCalledWith({ hintedUrl: `${ORIGIN}/`, ids: ['gold'] })
  })

  it('addOne hands a widget\'s id to the widgets and never to the install', async () => {
    const install = vi.fn(async (_request: unknown) => installedResult)
    const add = vi.fn(async () => ({ outcome: 'installed' as const }))
    const caller = { window: () => undefined, stillOn: () => true, contents: {} } as never
    const points = createInstallEntryPoints({ install: { install }, integrations: { privateSession: false }, widgets: { add } })
    expect(await points.addOne(ORIGIN, 'widget:weather', caller)).toEqual({ outcome: 'installed' })
    expect(add).toHaveBeenCalledWith(ORIGIN, 'widget:weather', caller)
    expect(install).not.toHaveBeenCalled()
  })

  it('addOne of a widget in a build with no widgets refuses, and in a private window never reaches them', async () => {
    const { install, points } = build()
    expect(await points.addOne(ORIGIN, 'widget:weather')).toEqual({ outcome: 'refused', words: 'Orivon could not add it.' })
    expect(install).not.toHaveBeenCalled()
    const add = vi.fn(async () => ({ outcome: 'installed' as const }))
    const private_ = createInstallEntryPoints({ install: { install }, integrations: { privateSession: true }, widgets: { add } })
    expect(await private_.addOne(ORIGIN, 'widget:weather')).toMatchObject({ outcome: 'refused' })
    expect(add).not.toHaveBeenCalled()
  })

  it('addOne in a private window refuses with the private words, and asks nothing', async () => {
    const { install, points } = build({ isPrivate: true })
    expect(await points.addOne(ORIGIN, 'gold')).toEqual({ outcome: 'refused', words: 'Integrations cannot be added in a private window. Add them in a normal window.' })
    expect(install).not.toHaveBeenCalled()
  })

  it('says what a person who declined, and a refusal, are told', async () => {
    expect(await build({ result: { outcome: 'cancelled' } }).points.addOne(ORIGIN, 'gold')).toEqual({ outcome: 'cancelled' })
    const refused: InstallRunResult = { outcome: 'refused', refusals: [{ code: 'already-added', words: 'Gold is added already.' }, { code: 'not-saved', words: 'It could not be saved.' }] }
    expect(await build({ result: refused }).points.addOne(ORIGIN, 'gold')).toEqual({ outcome: 'refused', words: 'Gold is added already. It could not be saved.' })
    expect(await build({ result: refused }).points.installFrom('site.example')).toEqual({ ok: false, reason: 'failed', detail: 'Gold is added already. It could not be saved.' })
  })

  it('a cancelled installFrom is not a failure: nothing went wrong, nothing was added', async () => {
    expect(await build({ result: { outcome: 'cancelled' } }).points.installFrom('site.example')).toEqual({ ok: true })
  })

  it('an install that throws is a failure with no words of its own', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const points = createInstallEntryPoints({ install: { install: async () => { throw new Error('disk') } }, integrations: { privateSession: false } })
    expect(await points.installFrom('site.example')).toEqual({ ok: false, reason: 'failed' })
    expect(await points.addOne(ORIGIN, 'gold')).toEqual({ outcome: 'refused', words: 'Orivon could not add it.' })
    error.mockRestore()
  })
})
