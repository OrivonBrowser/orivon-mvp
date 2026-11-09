import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationsDomain } from '../integrations-domain.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { keptCommands } from '../kept-commands.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { KEPT_NO_SITE_NOTE, KEPT_RECORDS_NOTE, numbered } from '../kept-words.js'
import type { PageList } from '../page-rows.js'
import { builtIn, profile } from './support.js'

const caller = { page: 'settings' as const, contents: {} as WebContents }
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
    expect(list.kept?.[0]?.confirm).toContain('a newer version of Orivon will no longer find it in grants.json')
    expect(list.kept?.[0]?.confirm).toContain('their grants, their use of an Account and the choice to run them for the site')
  })

  it('gives each kept site a note of its own in the report, which the other sites\' notes do not share', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[${kept('one')},${kept('two').replaceAll(KEPT_ORIGIN, 'https://other.example')}]}`)
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return String(noted.length) })
    await listOf(domainOver(open(userData)))
    expect(noted.map((problem) => problem.summary)).toEqual([numbered(KEPT_RECORDS_NOTE, 1), numbered(KEPT_RECORDS_NOTE, 2)])
    expect(new Set(noted.map((problem) => problem.summary)).size).toBe(2)
  })

  it('says on the card of a site that a record it shares with another site goes from that site\'s card too', async () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.json'), `{"version":1,"grants":[{"principal":"integration:https://other.example#two","origin":"${KEPT_ORIGIN}","declarationId":"zzz","type":"teleport"}]}`)
    const list = await listOf(domainOver(open(userData)))
    const card = list.kept?.find((site) => site.origin === KEPT_ORIGIN)
    expect(card?.words).toContain('also names https://other.example')
    expect(card?.confirm).toContain('also names https://other.example')
    expect(list.kept?.find((site) => site.origin === 'https://other.example')?.words).toContain(`also names ${KEPT_ORIGIN}`)
  })

  it('lists the copies the set-asides kept, newest first, once there are some', async () => {
    const { userData, service } = withKept()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(join(userData, 'integrations', 'grants.set-aside-5.json'), '{}')
    const ask = domainOver(service)
    expect((await listOf(ask)).copies).toEqual([{ name: 'grants.set-aside-5.json', at: 5 }])
    const reply = await ask({ type: 'setAsideKept', origin: KEPT_ORIGIN }) as { copy: string }
    expect((await listOf(ask)).copies?.map((copy) => copy.name)).toEqual([reply.copy, 'grants.set-aside-5.json'])
  })

  it('answers what the set-aside of the shell did beyond the file: the release of the site, and what could not be taken back', async () => {
    const { service } = withKept()
    const domain = integrationsDomain({ service, modules: [], setAside: async () => ({ ok: true, records: 1, copy: 'grants.set-aside-9.json', copies: ['grants.set-aside-9.json'], freed: 2, release: 'stuck', leftover: 'the choice' }) })
    expect(await domain.handle({ type: 'setAsideKept', origin: KEPT_ORIGIN }, caller)).toEqual({ ok: true, copy: 'grants.set-aside-9.json', copies: ['grants.set-aside-9.json'], records: 1, release: 'stuck', leftover: 'the choice' })
    const refused = integrationsDomain({ service, modules: [], setAside: async () => ({ ok: false, reason: 'unavailable' }) })
    expect(await refused.handle({ type: 'setAsideKept', origin: KEPT_ORIGIN }, caller)).toEqual({ ok: false, reason: 'unavailable' })
    const notSaved = integrationsDomain({ service, modules: [], setAside: async () => ({ ok: false, reason: 'not-saved' }) })
    expect(await notSaved.handle({ type: 'setAsideKept', origin: KEPT_ORIGIN }, caller)).toEqual({ ok: false, reason: 'not-saved' })
    const unusable = integrationsDomain({ service, modules: [], setAside: async () => ({ ok: false, reason: 'list-unreadable' }) })
    expect(await unusable.handle({ type: 'setAsideKept', origin: KEPT_ORIGIN }, caller)).toMatchObject({ ok: false, reason: 'list-unreadable', detail: expect.stringContaining('start with a new list') })
    const half = integrationsDomain({ service, modules: [], setAside: async () => ({ ok: false, reason: 'half-set-aside', copy: 'installed.set-aside-9.json', detail: 'the disk refused' }) })
    expect(await half.handle({ type: 'setAsideKept', origin: KEPT_ORIGIN }, caller)).toEqual({ ok: false, reason: 'half-set-aside', detail: 'installed.set-aside-9.json' })
  })

  it('notes them once in the report for each site, in words that name no site', async () => {
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'kept-grants') noted.push(problem); return String(noted.length) })
    try {
      const ask = domainOver(withKept().service)
      await listOf(ask)
      await listOf(ask)
      expect(noted).toHaveLength(1)
      expect(noted[0]).toMatchObject({ area: 'integration', code: 'grants-kept', summary: numbered(KEPT_RECORDS_NOTE, 1) })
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

  describe('the records and rows that name no site', () => {
    const withNone = (privateSession = false): { userData: string, service: IntegrationsService } => {
      const userData = profile()
      mkdirSync(join(userData, 'integrations'), { recursive: true })
      writeFileSync(join(userData, 'integrations', 'grants.json'), '{"version":1,"grants":[{ "type": "teleport", "note": "names nobody" }]}')
      writeFileSync(join(userData, 'integrations', 'installed.json'), '{"version":1,"entries":[{ "type": "teleport", "note": "names nobody either" }]}')
      return { userData, service: open(userData, privateSession) }
    }

    it('have a card of their own in the list, counting both files, and no site\'s card', async () => {
      expect((await listOf(domainOver(open()))).keptNoSite).toBeUndefined()
      const list = await listOf(domainOver(withNone().service))
      expect(list.kept).toBeUndefined()
      expect(list.keptNoSite).toMatchObject({ records: 2 })
      expect(list.keptNoSite?.words).toContain('2 records that this version of Orivon cannot read are kept and name no site.')
      expect(list.keptNoSite?.words).toContain('a copy of each of grants.json and installed.json is kept first')
      expect(list.keptNoSite?.confirm).toContain('Press again to set them aside.')
    })

    it('are noted once in the report, in words that name no site', async () => {
      const noted: NewProblem[] = []
      setProblemNoter((problem) => { if (problem.code === 'grants-kept-no-site') noted.push(problem); return 'note' })
      const ask = domainOver(withNone().service)
      await listOf(ask)
      await listOf(ask)
      expect(noted).toHaveLength(1)
      expect(noted[0]).toMatchObject({ area: 'integration', summary: KEPT_NO_SITE_NOTE })
    })

    it('keep their report note for the first time there is something to say, however often the page asked while there was nothing', () => {
      const noted: NewProblem[] = []
      setProblemNoter((problem) => { if (problem.code === 'grants-kept-no-site') noted.push(problem); return 'note' })
      let records = 0
      const commands = keptCommands({ keptSites: () => [], keptHoldOf: () => ({ records, rows: 0, stays: false, bundle: false }), setAsideCopies: () => [], setAsideKept: () => ({ ok: false, reason: 'unknown-entry' }) }, {})
      commands.fields()
      commands.fields()
      expect(noted).toHaveLength(0)
      records = 2
      commands.fields()
      commands.fields()
      expect(noted).toHaveLength(1)
    })

    it('are set aside on request, with a copy of each file, and the card goes', async () => {
      const { userData, service } = withNone()
      const ask = domainOver(service)
      const reply = await ask({ type: 'setAsideNoSite' }) as { ok: true, copies: string[], records: number }
      expect(reply).toMatchObject({ ok: true, records: 2 })
      expect(reply.copies).toHaveLength(2)
      expect(readFileSync(join(userData, 'integrations', 'grants.json'), 'utf8')).not.toContain('teleport')
      expect((await listOf(ask)).keptNoSite).toBeUndefined()
      expect(await ask({ type: 'setAsideNoSite' })).toEqual({ ok: false, reason: 'unknown-entry' })
    })

    it('are never set aside by naming a site, and the request that names none takes the shell\'s set-aside', async () => {
      const { service } = withNone()
      const asked: Array<string | null> = []
      const domain = integrationsDomain({ service, modules: [], setAside: async (origin) => { asked.push(origin); return { ok: true, records: 2, copy: 'a', copies: ['a'], freed: 0 } } })
      expect(await domain.handle({ type: 'setAsideKept', origin: '' }, caller)).toEqual({ ok: false, reason: 'invalid-request' })
      expect(await domain.handle({ type: 'setAsideKept' }, caller)).toEqual({ ok: false, reason: 'invalid-request' })
      expect(await domain.handle({ type: 'setAsideNoSite', origin: 'https://site.example' }, caller)).toMatchObject({ ok: true })
      expect(asked).toEqual([null])
    })

    it('are refused in a private window', async () => {
      const { service } = withNone(true)
      expect(await domainOver(service)({ type: 'setAsideNoSite' })).toEqual({ ok: false, reason: 'private-session' })
    })
  })
})
