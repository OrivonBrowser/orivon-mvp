import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { move, setState } from '../../../integrations/registry-edit.js'
import { ATTILA_DECLARATION } from '../../../packages/attila/integration/declaration.js'
import { SCORE_KEY, createScoreSources, scoreSourcesFrom, scoreSourcesOf } from '../builtins/scores.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { ListedNames } from '../listed-origins.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'

/** The origin a build's list pairs with a package that offers a provider, and the id of the row it adds. */
const LISTED_ORIGIN = 'https://listed.example'
const LISTED_ID = `${LISTED_ORIGIN}#${ATTILA_DECLARATION.id}`
const ADDRESS = ATTILA_DECLARATION.address
const kann = (address: string): Integration => ({ type: 'web3-score', id: 'kann', name: 'Kann', address })
const isListed = (origin: string): boolean => origin === LISTED_ORIGIN

function start (userData = profile(), privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(service, builtinEnv())
  return service
}

/** A registry that holds the listed package's provider, as the build's first-start install leaves it, and so allowed in private windows only if `inPrivate`. */
function withListedProvider (service: IntegrationsService, inPrivate = false): void {
  expect(service.install(installed(ATTILA_DECLARATION, SCORE_KEY, LISTED_ORIGIN)).ok).toBe(true)
  if (inPrivate) expect(service.setPrivateWindows(LISTED_ID, true).ok).toBe(true)
}

describe('the Web3 Score providers the registry lists', () => {
  it('has no row of the type before one is added: the build describes no provider of its own', () => {
    const service = start()
    expect(service.entries().filter((row) => row.type === 'web3-score')).toEqual([])
    expect(scoreSourcesOf(service.entries())).toEqual([])
  })

  it('lists the providers that are on, in the person\'s order, with the address each declaration names, and marks the one of a listed package', () => {
    const service = start()
    withListedProvider(service)
    expect(service.install(installed(kann('https://kann.example/score'), SCORE_KEY, 'https://kann.example')).ok).toBe(true)
    expect(scoreSourcesOf(service.entries(), isListed)).toEqual([
      { id: LISTED_ID, name: 'Attila', address: ADDRESS, listed: true },
      { id: 'https://kann.example#kann', name: 'Kann', address: 'https://kann.example/score' }
    ])
    expect(service.change((entries) => move(entries, { id: 'https://kann.example#kann', key: SCORE_KEY }, 0)).ok).toBe(true)
    expect(scoreSourcesOf(service.entries(), isListed).map((source) => source.name)).toEqual(['Kann', 'Attila'])
  })

  it('marks no source when the build lists nothing for the row\'s origin, whatever the row is called', () => {
    const service = start()
    withListedProvider(service)
    expect(scoreSourcesOf(service.entries())).toEqual([{ id: LISTED_ID, name: 'Attila', address: ADDRESS }])
    expect(scoreSourcesOf(service.entries(), () => false)).toEqual([{ id: LISTED_ID, name: 'Attila', address: ADDRESS }])
  })

  it('leaves out a provider that is off, and one that asks, since a lookup about every page cannot wait for an answer', () => {
    const service = start()
    withListedProvider(service)
    service.install(installed(kann('https://kann.example/score'), SCORE_KEY, 'https://kann.example'))
    service.change((entries) => setState(entries, { id: LISTED_ID, key: SCORE_KEY }, 'off'))
    expect(scoreSourcesOf(service.entries()).map((source) => source.name)).toEqual(['Kann'])
    service.change((entries) => setState(entries, { id: 'https://kann.example#kann', key: SCORE_KEY }, 'ask'))
    expect(scoreSourcesOf(service.entries())).toEqual([])
  })

  it('has no provider to ask before the registry has started', () => {
    expect(scoreSourcesFrom(undefined)).toEqual([])
  })

  it('reads the build\'s list through the record of package names, once the install that holds it exists', () => {
    const service = start()
    withListedProvider(service)
    const names: ListedNames = { of: (origin) => origin === LISTED_ORIGIN ? { origin, name: 'orivon.listed', title: 'Listed' } : undefined, paired: (name, origin) => name === 'orivon.listed' && origin === LISTED_ORIGIN }
    let held: ListedNames | undefined
    const sources = createScoreSources(() => service, () => held)
    expect(sources.list()).toEqual([{ id: LISTED_ID, name: 'Attila', address: ADDRESS }])
    held = names
    expect(sources.list()).toEqual([{ id: LISTED_ID, name: 'Attila', address: ADDRESS, listed: true }])
    held = { ...names, paired: () => false }
    expect(sources.list()).toEqual([{ id: LISTED_ID, name: 'Attila', address: ADDRESS }])
  })

  it('lists in a private session a provider only if the person let it in, as for any added one', () => {
    const dir = profile()
    const normal = start(dir)
    withListedProvider(normal)
    normal.install(installed(kann('https://kann.example/score'), SCORE_KEY, 'https://kann.example'))
    expect(scoreSourcesOf(start(dir, true).entries())).toEqual([])
    normal.setPrivateWindows('https://kann.example#kann', true)
    expect(scoreSourcesOf(start(dir, true).entries()).map((source) => source.name)).toEqual(['Kann'])
    normal.setPrivateWindows(LISTED_ID, true)
    expect(scoreSourcesOf(start(dir, true).entries()).map((source) => source.name)).toEqual(['Attila', 'Kann'])
  })
})

describe('the wait before the providers are read', () => {
  it('waits on the pre-install\'s try of a provider when the install has published one, and on nothing before it has', async () => {
    let installed: (() => Promise<void>) | undefined
    const waited: string[] = []
    const sources = createScoreSources(() => undefined, () => undefined, () => installed)
    await sources.joined()
    installed = async () => { waited.push('waited') }
    await sources.joined()
    expect(waited).toEqual(['waited'])
  })
})
