import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { KEPT_RECORDS_NOTE } from '../kept-words.js'
import type { PageList } from '../page-rows.js'
import { builtIn, profile } from './support.js'

const caller = { page: 'integrations' as const, contents: {} as WebContents }
const KEPT_ORIGIN = 'https://site.example'

afterEach(() => { setProblemNoter(() => undefined) })

function open (userData = profile(), privateSession = false): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  service.seedBuiltIns([builtIn('ipfs-node', 'network-node', 'IPFS_0_1')])
  return service
}

const domainOver = (service: IntegrationsService) => {
  const domain = integrationsDomain({ service, modules: [] })
  return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
}

const listOf = async (ask: (command: unknown) => Promise<unknown>): Promise<PageList> => await ask({ type: 'list' }) as PageList

describe('the integrations domain: records this version cannot read', () => {
  const kept = (id: string): string => `{ "principal": "integration:${KEPT_ORIGIN}#${id}", "origin": "${KEPT_ORIGIN}", "declarationId": "${id}", "type": "teleport", "bundleHash": "sha256:feed", "big": 12345678901234567890 }`
  const withKept = (privateSession = false): { userData: string, service: IntegrationsService } => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${kept('future')}]}`)
    return { userData, service: open(userData, privateSession) }
  }

  it('lists the site they are kept for with what they hold and the way out, and nothing when none is kept', async () => {
    expect((await listOf(domainOver(open()))).kept).toBeUndefined()
    const list = await listOf(domainOver(withKept().service))
    expect(list.kept).toHaveLength(1)
    expect(list.kept?.[0]).toMatchObject({ origin: KEPT_ORIGIN, records: 1 })
    expect(list.kept?.[0]?.words).toContain('set it aside')
    expect(list.kept?.[0]?.words).toContain('a copy of grants.json is kept first')
  })

  it('notes them once in the report for each site, in words that name no site', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { noted.push(problem); return String(noted.length) })
    try {
      const ask = domainOver(withKept().service)
      await listOf(ask)
      await listOf(ask)
      expect(noted).toHaveLength(1)
      expect(noted[0]).toMatchObject({ area: 'integration', code: 'grants-kept', summary: KEPT_RECORDS_NOTE })
      expect(noted[0]?.summary).not.toContain('site.example')
      await listOf(domainOver(open()))
      expect(noted).toHaveLength(1)
    } finally {
      setProblemNoter(() => undefined)
    }
  })

  it('sets them aside on request, answers the copy it kept, and stops listing the site', async () => {
    const { userData, service } = withKept()
    const ask = domainOver(service)
    const reply = await ask({ type: 'setAsideKept', origin: KEPT_ORIGIN }) as { ok: true, copy: string, records: number }
    expect(reply).toMatchObject({ ok: true, records: 1 })
    expect(readFileSync(join(userData, 'integrations', reply.copy), 'utf8')).toContain('"declarationId": "future"')
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).not.toContain('future')
    expect((await listOf(ask)).kept).toBeUndefined()
    expect(await ask({ type: 'setAsideKept', origin: KEPT_ORIGIN })).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('is refused in a private window, for a site none is kept for and for a request that names no site, and changes nothing', async () => {
    const { userData, service } = withKept(true)
    const ask = domainOver(service)
    expect(await ask({ type: 'setAsideKept', origin: KEPT_ORIGIN })).toEqual({ ok: false, reason: 'private-session' })
    expect(await domainOver(withKept().service)({ type: 'setAsideKept', origin: 'https://other.example' })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask({ type: 'setAsideKept' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await ask({ type: 'setAsideKept', origin: 7 })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).toContain('future')
  })
})
