import { describe, expect, it, vi } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import type { OfferedCandidate } from '../catalogue-service.js'
import { createIntegrationsService } from '../integrations-service.js'
import { packageCommands } from '../package-commands.js'
import type { FindPackageReply, PackageFacts } from '../package-commands.js'
import { createPackageNames } from '../package-names.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, nodeDeclaration, profile } from './support.js'

const PRICES = 'https://prices.example'

function candidate (address: string, name: string, level?: OfferedCandidate['level']): OfferedCandidate {
  const provides = { codes: [], recordTypes: [], namespaces: [], types: [] }
  return { entry: { address, name, summary: `${name} says`, provides, package: 'com.example.desk' }, catalogue: { id: 'builtin:cat', name: 'Explore' }, catalogueIndex: 0, position: 0, ...(level === undefined ? {} : { level }) }
}

function find (candidatesFor?: PackageFacts['candidatesFor']): (name: unknown) => Promise<FindPackageReply> {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  expect(service.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
  const names = createPackageNames({ userData: undefined })
  names.keep({ origin: PRICES, name: 'com.example.prices', title: 'Prices', info: { summary: 'Coin prices', gui: 'gui.html', description: 'Long words.' } }, () => true)
  const { handle } = packageCommands(service, { names, protocols: BUILTIN_PROTOCOLS, ...(candidatesFor === undefined ? {} : { candidatesFor }) }, {})
  return async (name) => await handle({ type: 'findPackage', name }) as FindPackageReply
}

describe('the findPackage request', () => {
  it('answers the card of an installed package, with its origin and no more than a card holds', async () => {
    const asked = await find()('com.example.prices')
    expect(asked.ok && asked.state === 'installed' ? asked.package : undefined).toMatchObject({ name: 'com.example.prices', title: 'Prices', origin: PRICES, builtIn: false, hasGui: true, verified: false })
    expect(asked.ok && asked.state === 'installed' && 'description' in asked.package).toBe(false)
  })

  it('answers a built-in package the same way, so the page draws its origin as built in', async () => {
    const asked = await find()('orivon.wallet')
    expect(asked.ok && asked.state === 'installed' ? asked.package : undefined).toMatchObject({ name: 'orivon.wallet', builtIn: true, hasGui: true })
  })

  it('answers the catalogue entries that offer a name nothing holds, each as the catalogue wrote it', async () => {
    const candidatesFor = vi.fn(async () => [candidate('desk.eth', 'Desk', 3), candidate(`ipfs://bafy${'a'.repeat(50)}`, 'By content', null), candidate('other.eth', 'Unrated')])
    const asked = await find(candidatesFor)('com.example.desk')
    expect(candidatesFor).toHaveBeenCalledExactlyOnceWith('com.example.desk')
    expect(asked).toEqual({
      ok: true,
      state: 'missing',
      candidates: [
        { name: 'Desk', summary: 'Desk says', address: 'desk.eth', catalogue: 'Explore', installable: true, level: 3 },
        { name: 'By content', summary: 'By content says', address: `ipfs://bafy${'a'.repeat(50)}`, catalogue: 'Explore', installable: false, level: null },
        { name: 'Unrated', summary: 'Unrated says', address: 'other.eth', catalogue: 'Explore', installable: true }
      ]
    })
  })

  it('makes no lookup for a name that is not a package name, and answers it as missing with nothing', async () => {
    const candidatesFor = vi.fn(async () => [candidate('desk.eth', 'Desk')])
    const ask = find(candidatesFor)
    for (const name of ['', 'Com.Example.Desk', 'nodots', 'a..b', 'com.example.desk/', `com.${'a'.repeat(300)}.x`]) expect(await ask(name), name).toEqual({ ok: true, state: 'missing', candidates: [] })
    expect(candidatesFor).not.toHaveBeenCalled()
  })

  it('refuses a name that is not text, and answers missing with nothing when no catalogue is read or the lookup fails', async () => {
    for (const name of [undefined, 5, null, {}, ['a.b']]) expect(await find()(name), String(name)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await find()('com.example.desk')).toEqual({ ok: true, state: 'missing', candidates: [] })
    const failing = vi.fn(async () => { throw new Error('the feed is gone') })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await find(failing)('com.example.desk')).toEqual({ ok: true, state: 'missing', candidates: [] })
    expect(warn).toHaveBeenCalledOnce()
    warn.mockRestore()
  })

  it('is unavailable while the browser has no names to read', async () => {
    const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    const { handle } = packageCommands(service, undefined, {})
    expect(await handle({ type: 'findPackage', name: 'com.example.desk' })).toEqual({ ok: false, reason: 'unavailable' })
  })
})
