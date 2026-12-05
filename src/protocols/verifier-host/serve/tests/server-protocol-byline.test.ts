// The page step of a load through a scheme an integration claims names who fetches the page: the integration from the site that offered it, and a row no site offered by its name alone.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { request } from 'node:https'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { LoadProgress } from '../../../resolution/progress.js'
import type { MountedSite } from '../../../resolution/providers.js'
import type { SchemeClaim } from '../../../scheme-claims.js'
import { createRunCertificate } from '../certificate.js'
import { createVerifierServer } from '../server.js'
import type { ServedSites, SiteRecord } from '../sites.js'

const ROW = 'p0123456789ab'
const claim = (scheme: string, by: Omit<SchemeClaim['by'], 'row'>): SchemeClaim => ({ scheme, followsNames: false, by: { row: `${ROW}${scheme === 'fixone' ? '' : 'c'}`, ...by } })
const BODY = new TextEncoder().encode('0123456789')

const mounted = (row: string): MountedSite => ({
  gatherer: row,
  servedFrom: { source: row, checks: 'unchecked' },
  root: { identity: 'fixproto:hello' },
  pointers: [],
  ddoc: () => ({ status: 'unchecked', refusals: [] }),
  open: async (path) => ({ servedPath: path, size: BODY.length, body: (async function * () { yield BODY })() })
})

const progresses = new Map<string, LoadProgress>()
const sites: ServedSites = {
  get: async (host) => {
    const progress = new LoadProgress()
    progresses.set(host, progress)
    const row = host.endsWith('.fixone.orivon') ? ROW : `${ROW}c`
    return { site: mounted(row), resolver: row, mountedAt: Date.now(), candidates: [], recordTypes: [], progress } satisfies SiteRecord
  },
  latest: async (host) => await sites.get(host, undefined)
}

const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [], sources: [] })])
let server: Server
let port: number

beforeAll(async () => {
  registry.addresses.claimSchemes([
    claim('fixone', { name: 'Orivon', site: 'evil.example' }),
    claim('fixtwo', { name: 'Carried Protocol' })
  ])
  server = createVerifierServer(registry, sites, createRunCertificate(), undefined, undefined, undefined, undefined, undefined, async (_scheme, written) => written.toLowerCase())
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  port = (server.address() as AddressInfo).port
})
afterAll(() => { server.close() })

const DOCUMENT = { 'sec-fetch-site': 'none', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

async function load (host: string): Promise<LoadProgress> {
  await new Promise<void>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/', method: 'GET', servername: host, rejectUnauthorized: false, headers: { host, ...DOCUMENT } }, (res) => {
      res.resume()
      res.on('end', resolve)
      res.on('error', () => {})
    })
    req.on('error', reject)
    req.end()
  })
  return progresses.get(host) as LoadProgress
}

describe('the page step of a page an integration serves', () => {
  it('names an integration a site offered from that site, even when it calls itself Orivon', async () => {
    const progress = await load('hello.fixone.orivon')
    expect(progress.snapshot().steps.find((step) => step.stage === 'page')?.by).toBe('Orivon from evil.example')
  })

  it('names an integration no site offered by its name alone', async () => {
    const progress = await load('hello.fixtwo.orivon')
    expect(progress.snapshot().steps.find((step) => step.stage === 'page')?.by).toBe('Carried Protocol')
  })
})
