import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { packageCommands } from '../package-commands.js'
import type { PackageCommandDeps, PackageFacts, PackagePictureReply, PackageReply, PackagesReply } from '../package-commands.js'
import { createPackageNames } from '../package-names.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { cryptoDeclaration, installed, nodeDeclaration, profile } from './support.js'

const PRICES = 'https://prices.example'

function open (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  expect(service.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
  expect(service.install(installed(cryptoDeclaration('xmr'), 'XMR_0_1', PRICES)).ok).toBe(true)
  return service
}

function commands (over: Partial<PackageFacts> & { readonly addCarried?: PackageCommandDeps['addCarried'], readonly scoreOf?: (origin: string) => Promise<{ level: number, by: string } | undefined>, readonly iconsOf?: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>> } = {}): { readonly handle: ReturnType<typeof packageCommands>['handle'], readonly service: IntegrationsService } {
  const service = open()
  const names = createPackageNames({ userData: undefined })
  names.keep({ origin: PRICES, name: 'com.example.prices', title: 'Prices', info: { summary: 'Coin prices', description: 'Reads feeds.', homepage: 'https://example.com/prices', picture: 'banner.svg', gui: 'gui.html' } }, () => true)
  const { scoreOf, iconsOf, addCarried, ...facts } = over
  return {
    service,
    handle: packageCommands(service, { names, protocols: BUILTIN_PROTOCOLS, ...facts }, { ...(scoreOf === undefined ? {} : { scoreOf }), ...(iconsOf === undefined ? {} : { iconsOf }) }, addCarried).handle
  }
}

const listOf = async (handle: ReturnType<typeof commands>['handle']): Promise<PackagesReply> => await handle({ type: 'packages' }) as PackagesReply
const infoOf = async (handle: ReturnType<typeof commands>['handle'], name: unknown): Promise<PackageReply> => await handle({ type: 'package', name }) as PackageReply

describe('the packages request', () => {
  it('answers every package as a card, the built-ins first and the installed after, with no more than a card holds', async () => {
    const { handle } = commands()
    const answer = await listOf(handle)
    expect(answer.ok).toBe(true)
    const cards = answer.ok ? answer.packages : []
    expect(cards[0]).toMatchObject({ name: 'orivon.wallet', builtIn: true })
    const prices = cards.find((card) => card.name === 'com.example.prices')
    expect(prices).toMatchObject({ title: 'Prices', origin: PRICES, site: 'prices.example', builtIn: false, hasGui: true, summary: 'Coin prices' })
    expect(prices?.members.map((member) => member.type)).toEqual(['crypto', 'network-node'])
    expect(prices).not.toHaveProperty('description')
    expect(prices).not.toHaveProperty('homepage')
  })

  it('carries the pictures main vetted, once for each package that names one', async () => {
    const picturesFor = vi.fn(async () => new Map([[PRICES, 'data:image/svg+xml;base64,AAAA']]))
    const { handle, service } = commands({ picturesFor })
    const answer = await listOf(handle)
    expect(picturesFor).toHaveBeenCalledWith([{ origin: PRICES, title: 'Prices', path: 'banner.svg' }], service.entries())
    expect(answer.ok && answer.packages.find((card) => card.origin === PRICES)?.picture).toBe('data:image/svg+xml;base64,AAAA')
  })

  it('leaves the pictures out when asked to, and still says which package has one', async () => {
    const picturesFor = vi.fn(async () => new Map([[PRICES, 'data:image/svg+xml;base64,AAAA']]))
    const answer = await commands({ picturesFor }).handle({ type: 'packages', pictures: false }) as PackagesReply
    expect(picturesFor).not.toHaveBeenCalled()
    const prices = answer.ok ? answer.packages.find((card) => card.origin === PRICES) : undefined
    expect(prices?.hasPicture).toBe(true)
    expect(prices).not.toHaveProperty('picture')
    expect(answer.ok && answer.packages.filter((card) => card.hasPicture === true).map((card) => card.name)).toEqual(['com.example.prices'])
  })

  it('carries the icons of the installed members by their registry ids, and none when there are none', async () => {
    const iconsOf = vi.fn(async () => new Map([[`${PRICES}#feed`, 'data:image/png;base64,BBBB']]))
    const answer = await listOf(commands({ iconsOf }).handle)
    expect(answer.ok && answer.icons).toEqual({ [`${PRICES}#feed`]: 'data:image/png;base64,BBBB' })
    const plain = await listOf(commands().handle)
    expect(plain.ok && plain).not.toHaveProperty('icons')
  })

  it('asks for the icons of the installed members beside the built-in rows, whose marks and names an icon is vetted against', async () => {
    const iconsOf = vi.fn(async (_entries: readonly IntegrationEntry[]) => new Map([[`${PRICES}#feed`, 'data:image/png;base64,BBBB']]))
    const { handle, service } = commands({ iconsOf })
    await listOf(handle)
    const asked = iconsOf.mock.calls[0]?.[0] ?? []
    expect(asked.filter((row) => !row.builtIn).map((row) => row.id).sort()).toEqual([`${PRICES}#feed`, `${PRICES}#xmr`])
    expect(asked.filter((row) => row.builtIn).map((row) => row.id)).toEqual(service.entries().filter((row) => row.builtIn).map((row) => row.id))
  })

  it('still answers when the pictures or the icons cannot be read: the cards are drawn with their marks', async () => {
    const failing = async (): Promise<never> => { throw new Error('the files are gone') }
    const answer = await listOf(commands({ picturesFor: failing, iconsOf: failing }).handle)
    expect(answer.ok && answer.packages.some((card) => card.name === 'com.example.prices')).toBe(true)
    expect(answer.ok && answer.packages.some((card) => card.picture !== undefined)).toBe(false)
  })

  it('is unavailable without what it reads, and is not for any other request', async () => {
    const service = open()
    const handle = packageCommands(service, undefined, {}).handle
    expect(await handle({ type: 'packages' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await handle({ type: 'package', name: 'orivon.ipfs' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await commands().handle({ type: 'list' })).toBeUndefined()
  })
})

describe('the packagePicture request', () => {
  const pictureOf = async (handle: ReturnType<typeof commands>['handle'], name: unknown): Promise<PackagePictureReply> => await handle({ type: 'packagePicture', name }) as PackagePictureReply

  it('answers the vetted picture of the one package named, reading only its site\'s file', async () => {
    const picturesFor = vi.fn(async () => new Map([[PRICES, 'data:image/svg+xml;base64,AAAA']]))
    const { handle, service } = commands({ picturesFor })
    expect(await pictureOf(handle, 'com.example.prices')).toEqual({ ok: true, picture: 'data:image/svg+xml;base64,AAAA' })
    expect(picturesFor).toHaveBeenCalledExactlyOnceWith([{ origin: PRICES, title: 'Prices', path: 'banner.svg' }], service.entries())
  })

  it('answers no picture for a built-in, for a name no package has, and for a file that is refused or cannot be read', async () => {
    const picturesFor = vi.fn(async () => new Map<string, string>())
    const { handle } = commands({ picturesFor })
    expect(await pictureOf(handle, 'orivon.ipfs')).toEqual({ ok: true })
    expect(await pictureOf(handle, 'com.example.nothing')).toEqual({ ok: true })
    expect(await pictureOf(handle, 'com.example.prices')).toEqual({ ok: true })
    expect(picturesFor).toHaveBeenCalledTimes(1)
    const failing = commands({ picturesFor: async () => { throw new Error('the files are gone') } }).handle
    expect(await pictureOf(failing, 'com.example.prices')).toEqual({ ok: true })
  })

  it('refuses a name that is not written as a package name without looking, and is unavailable without what it reads', async () => {
    const { handle } = commands()
    for (const name of [undefined, 5, '', 'Not A Name', 'x'.repeat(300)]) expect(await pictureOf(handle, name), String(name)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await pictureOf(packageCommands(open(), undefined, {}).handle, 'orivon.ipfs')).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('the package request', () => {
  it('answers the Info detail of an installed package: what a card leaves out, and the Web3 Score level of its site', async () => {
    const scoreOf = vi.fn(async () => ({ level: 3, by: 'Attila' }))
    const answer = await infoOf(commands({ scoreOf }).handle, 'com.example.prices')
    expect(scoreOf).toHaveBeenCalledWith(PRICES)
    expect(answer.ok && answer.package).toMatchObject({ name: 'com.example.prices', title: 'Prices', description: 'Reads feeds.', homepage: 'https://example.com/prices', hasGui: true })
    expect(answer.ok && answer.level).toEqual({ level: 3, by: 'Attila' })
    expect(answer.ok && answer.package.members.map((member) => member.entry)).toEqual([`${PRICES}#xmr`, `${PRICES}#feed`])
  })

  it('answers a built-in package with no level, as the browser\'s own has no site to score', async () => {
    const scoreOf = vi.fn(async () => ({ level: 3, by: 'Attila' }))
    const answer = await infoOf(commands({ scoreOf }).handle, 'orivon.wallet')
    expect(scoreOf).not.toHaveBeenCalled()
    expect(answer.ok && answer.package).toMatchObject({ name: 'orivon.wallet', builtIn: true, hasGui: true })
    expect(answer.ok && answer).not.toHaveProperty('level')
  })

  it('leaves out the level when the providers do not answer, or fail', async () => {
    const silent = await infoOf(commands({ scoreOf: async () => undefined }).handle, 'com.example.prices')
    expect(silent.ok && silent).not.toHaveProperty('level')
    const failing = await infoOf(commands({ scoreOf: async () => { throw new Error('no providers') } }).handle, 'com.example.prices')
    expect(failing.ok && failing.package.name).toBe('com.example.prices')
    expect(failing.ok && failing).not.toHaveProperty('level')
  })

  it('answers that a package is not installed when no package has the name', async () => {
    expect(await infoOf(commands().handle, 'com.example.nothing')).toEqual({ ok: false, reason: 'not-installed' })
  })

  it('refuses a name that is not written as a package name, or is not text, without looking', async () => {
    const { handle } = commands()
    for (const name of [undefined, 5, '', 'Not A Name', 'x'.repeat(300), { name: 'orivon.ipfs' }]) expect(await infoOf(handle, name), String(name)).toEqual({ ok: false, reason: 'invalid-request' })
  })
})

describe('the extensions a package carries', () => {
  const caller = { contents: {} } as never
  const offered = [{ id: 'blocker', name: 'Blocker', added: false }, { id: 'other', name: 'Other', added: true }]

  it('are listed on the Info detail of an installed package, read from its site, and never on a card or a built-in', async () => {
    const carriedFor = vi.fn(async () => offered)
    const { handle } = commands({ carriedFor })
    const answer = await infoOf(handle, 'com.example.prices')
    expect(carriedFor).toHaveBeenCalledExactlyOnceWith(PRICES)
    expect(answer.ok && answer.package.carries).toEqual(offered)
    const list = await listOf(handle)
    expect(list.ok && list.packages.some((card) => 'carries' in card)).toBe(false)
    const builtIn = await infoOf(handle, 'orivon.ipfs')
    expect(builtIn.ok && builtIn.package).not.toHaveProperty('carries')
    expect(carriedFor).toHaveBeenCalledTimes(1)
  })

  it('leave the detail as it was when the site carries none or cannot be read', async () => {
    const none = await infoOf(commands({ carriedFor: async () => [] }).handle, 'com.example.prices')
    expect(none.ok && none.package).not.toHaveProperty('carries')
    const failing = await infoOf(commands({ carriedFor: async () => { throw new Error('offline') } }).handle, 'com.example.prices')
    expect(failing.ok && failing.package.name).toBe('com.example.prices')
    expect(failing.ok && failing.package).not.toHaveProperty('carries')
  })

  it('are added through the package named, one the site carries and the browser does not hold, in the tab that asked', async () => {
    const addCarried = vi.fn(async () => ({ ok: true }) as const)
    const { handle } = commands({ carriedFor: async () => offered, addCarried })
    expect(await handle({ type: 'addCarried', name: 'com.example.prices', id: 'blocker' }, caller)).toEqual({ ok: true })
    expect(addCarried).toHaveBeenCalledExactlyOnceWith({ origin: PRICES }, 'blocker', caller)
  })

  it('are refused when they are held already, are not the package\'s, or the request is not what a page asks', async () => {
    const addCarried = vi.fn(async () => ({ ok: true }) as const)
    const { handle } = commands({ carriedFor: async () => offered, addCarried })
    const invalid = { ok: false, reason: 'invalid-request' }
    expect(await handle({ type: 'addCarried', name: 'com.example.prices', id: 'other' }, caller)).toEqual(invalid)
    expect(await handle({ type: 'addCarried', name: 'com.example.prices', id: 'unknown' }, caller)).toEqual(invalid)
    expect(await handle({ type: 'addCarried', name: 'orivon.ipfs', id: 'blocker' }, caller)).toEqual(invalid)
    expect(await handle({ type: 'addCarried', name: 'com.example.nothing', id: 'blocker' }, caller)).toEqual(invalid)
    for (const name of [undefined, 5, 'Not A Name']) expect(await handle({ type: 'addCarried', name, id: 'blocker' }, caller), String(name)).toEqual(invalid)
    for (const id of [undefined, 5, 'x'.repeat(300)]) expect(await handle({ type: 'addCarried', name: 'com.example.prices', id }, caller), String(id)).toEqual(invalid)
    expect(addCarried).not.toHaveBeenCalled()
  })

  it('are unavailable without what adds them or without the tab that asked', async () => {
    expect(await commands({ carriedFor: async () => offered }).handle({ type: 'addCarried', name: 'com.example.prices', id: 'blocker' }, caller)).toEqual({ ok: false, reason: 'unavailable' })
    expect(await commands({ addCarried: async () => ({ ok: true }) }).handle({ type: 'addCarried', name: 'com.example.prices', id: 'blocker' }, caller)).toEqual({ ok: false, reason: 'unavailable' })
    const addCarried = vi.fn(async () => ({ ok: true }) as const)
    expect(await commands({ carriedFor: async () => offered, addCarried }).handle({ type: 'addCarried', name: 'com.example.prices', id: 'blocker' })).toEqual({ ok: false, reason: 'unavailable' })
    expect(addCarried).not.toHaveBeenCalled()
  })
})

describe('a package the build carries that holds nothing', () => {
  const FRESH = 'https://fresh.orivon.eth'
  const caller = { contents: {} } as never
  const listed = (): readonly { readonly name: string, readonly origin: string, readonly title: string }[] => [{ name: 'orivon.fresh', origin: FRESH, title: 'Fresh' }]
  const offered = [{ id: 'blocker', name: 'Blocker', added: false }]

  it('stays on the shelf with no integration, and its Info page offers what its site carries: Add is asked for the site as the carrier', async () => {
    const addCarried = vi.fn(async () => ({ ok: true }) as const)
    const carriedFor = vi.fn(async () => offered)
    const { handle } = commands({ listed, carriedFor, addCarried })
    const shelf = await listOf(handle)
    expect(shelf.ok && shelf.packages.find((card) => card.name === 'orivon.fresh')).toMatchObject({ title: 'Fresh', origin: FRESH, carried: true, members: [] })
    const info = await infoOf(handle, 'orivon.fresh')
    expect(info.ok && info.package).toMatchObject({ name: 'orivon.fresh', members: [], carries: offered })
    expect(carriedFor).toHaveBeenCalledWith(FRESH)
    expect(await handle({ type: 'addCarried', name: 'orivon.fresh', id: 'blocker' }, caller)).toEqual({ ok: true })
    expect(addCarried).toHaveBeenCalledExactlyOnceWith({ origin: FRESH }, 'blocker', caller)
    const found = await handle({ type: 'findPackage', name: 'orivon.fresh' })
    expect(found).toMatchObject({ ok: true, state: 'installed', package: { name: 'orivon.fresh' } })
  })

  it('is no package without the list, and none in a private window, which adds nothing and draws what it drew before', async () => {
    const { handle } = commands({ carriedFor: async () => offered })
    expect(await infoOf(handle, 'orivon.fresh')).toEqual({ ok: false, reason: 'not-installed' })
    const service = createIntegrationsService({ userData: profile(), privateSession: true, log: () => {} })
    const facts: PackageFacts = { names: createPackageNames({ userData: undefined }), protocols: BUILTIN_PROTOCOLS, listed, carriedFor: async () => offered }
    const privately = packageCommands(service, facts, {}, async () => ({ ok: true }))
    expect(await infoOf(privately.handle, 'orivon.fresh')).toEqual({ ok: false, reason: 'not-installed' })
    expect(await privately.handle({ type: 'addCarried', name: 'orivon.fresh', id: 'blocker' }, caller)).toEqual({ ok: false, reason: 'private-session' })
  })
})
