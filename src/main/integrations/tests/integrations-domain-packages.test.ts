import { describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { integrationsDomain } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import type { PackageReply, PackagesReply } from '../package-commands.js'
import { createPackageNames } from '../package-names.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
const PRICES = 'https://prices.example'

function service (): IntegrationsService {
  const made = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  made.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1')])
  expect(made.install(installed(nodeDeclaration('feed', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', PRICES)).ok).toBe(true)
  return made
}

function domainOver (made: IntegrationsService, scoreOf?: (origin: string) => Promise<{ level: number, by: string } | undefined>): ReturnType<typeof integrationsDomain> {
  const names = createPackageNames({ userData: undefined })
  names.keep({ origin: PRICES, name: 'com.example.prices', title: 'Prices' }, () => true)
  return integrationsDomain({
    service: made,
    modules: [],
    packages: { names, protocols: BUILTIN_PROTOCOLS },
    ...(scoreOf === undefined ? {} : { detail: { scoreOf } as never })
  })
}

describe('the integrations domain: packages', () => {
  it('answers the packages request with every package as a card', async () => {
    const answer = await domainOver(service()).handle({ type: 'packages' }, caller) as PackagesReply
    const names = answer.ok ? answer.packages.map((card) => card.name) : []
    // Swarm, ENS, EthFS and .og stand for the protocols the browser serves with no row of theirs in this registry, and the extensions package for the files it carries.
    expect(names).toEqual(['orivon.ipfs', 'orivon.swarm', 'orivon.ens', 'orivon.ethfs', 'orivon.og', 'orivon.extensions', 'com.example.prices'])
  })

  it('answers the package request with the Info detail and the score of the site', async () => {
    const scoreOf = vi.fn(async () => ({ level: 2, by: 'Attila' }))
    const answer = await domainOver(service(), scoreOf).handle({ type: 'package', name: 'com.example.prices' }, caller) as PackageReply
    expect(answer.ok && answer.package.title).toBe('Prices')
    expect(answer.ok && answer.level).toEqual({ level: 2, by: 'Attila' })
  })

  it('answers that the packages are unavailable in a build that gives the domain none of what they read', async () => {
    const domain = integrationsDomain({ service: service(), modules: [] })
    expect(await domain.handle({ type: 'packages' }, caller)).toEqual({ ok: false, reason: 'unavailable' })
  })

  it('leaves the other requests to the rest of the domain', async () => {
    const answer = await domainOver(service()).handle({ type: 'context' }, caller)
    expect(answer).toMatchObject({ isPrivate: false })
  })
})
