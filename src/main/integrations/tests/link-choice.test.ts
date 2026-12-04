import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import type { Integration } from '../../../contracts/index.js'
import { backToBuiltIn } from '../../../integrations/registry-edit.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { ASK_EACH_TIME, DONT_OPEN_THROUGH_ORIVON, PAYMENT_SHEET_ID, PAYMENT_SHEET_NAME, ROUTED_SCHEMES, askEachTimeId, askEachTimeRow, linkSchemesSource, systemRowId } from '../builtins/link-schemes.js'
import { integrationsDomain } from '../integrations-domain.js'
import type { IntegrationsDomainDeps } from '../integrations-domain.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { chooseHandler, forgetHandler, linkChoiceOf, linkOpeners, setLinkChoice } from '../link-scheme-rows.js'
import { linkSchemeFile } from '../../../standards/link-schemes/index.js'
import { pageList } from '../page-rows.js'
import type { PageList } from '../page-rows.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'

const APP = 'https://torrent.example'
const TORRENT: Integration = { type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet'] }
const caller = { page: 'settings' as const, contents: {} as WebContents }

function open (privateSession = false, userData = profile()): IntegrationsService {
  const service = createIntegrationsService({ userData, privateSession, log: () => {} })
  seedBuiltins(service, builtinEnv(service))
  return service
}
const withTorrent = (): IntegrationsService => {
  const service = open()
  expect(service.install(installed(TORRENT, 'magnet', APP)).ok).toBe(true)
  return service
}
const rows = (service: IntegrationsService, scheme: string): string[] => entriesOf(service.entries(), 'link-scheme', scheme).map((row) => `${row.name}:${row.state}`)
const choiceOf = (service: IntegrationsService, scheme: string): string => linkChoiceOf(service.entries(), scheme)
const set = (service: IntegrationsService, scheme: string, choice: 'ask' | 'orivon' | 'system', id?: string): boolean =>
  service.change((entries) => setLinkChoice(entries, { scheme, choice, id })).ok
const backToAsking = (service: IntegrationsService, scheme: string): string[] => {
  expect(service.change((entries) => backToBuiltIn(entries, 'link-scheme', scheme)).ok).toBe(true)
  return rows(service, scheme)
}
const idOf = (service: IntegrationsService, scheme: string, name: string): string => (entriesOf(service.entries(), 'link-scheme', scheme).find((row) => row.name === name) as IntegrationEntry).id

describe('the built-in rows of a link scheme', () => {
  it('are two for every scheme: Ask each time, active, and Do not open through Orivon, idle', () => {
    const service = open()
    for (const scheme of ROUTED_SCHEMES.filter((each) => each !== 'bitcoin')) expect(rows(service, scheme), scheme).toEqual([`${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
  })

  it('give mailto: the same three choices as the schemes the browser reads itself, asking each time to begin with', () => {
    expect(ROUTED_SCHEMES).toContain('mailto')
    expect(choiceOf(open(), 'mailto')).toBe('ask')
  })

  it('open bitcoin: on the payment sheet, with asking and the system one click away, in that order', () => {
    const service = open()
    expect(rows(service, 'bitcoin')).toEqual([`${PAYMENT_SHEET_NAME}:on`, `${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
    expect(linkSchemesSource({ modules: [] }).filter((row) => row.key === 'bitcoin').map((row) => row.id)).toEqual([PAYMENT_SHEET_ID, askEachTimeId('bitcoin'), systemRowId('bitcoin')])
  })

  it('join a profile that already holds Ask each time, as the active row it was, and never come first', () => {
    const dir = profile()
    const earlier = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
    earlier.seedBuiltIns([askEachTimeRow('bitcoin'), askEachTimeRow('magnet')])
    expect(earlier.change((entries) => chooseHandler(entries, { scheme: 'magnet', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    const later = open(false, dir)
    expect(rows(later, 'magnet')).toEqual([`${ASK_EACH_TIME}:idle`, 'torrent.example:on', `${DONT_OPEN_THROUGH_ORIVON}:idle`])
    expect(rows(later, 'bitcoin')).toEqual([`${ASK_EACH_TIME}:on`, `${PAYMENT_SHEET_NAME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
    expect(backToAsking(later, 'magnet')).toEqual([`${ASK_EACH_TIME}:on`, 'torrent.example:idle', `${DONT_OPEN_THROUGH_ORIVON}:idle`])
  })

  it('stay as the person left them across a restart', () => {
    const dir = profile()
    const first = open(false, dir)
    expect(set(first, 'magnet', 'system')).toBe(true)
    const second = open(false, dir)
    expect(rows(second, 'magnet')).toEqual([`${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:on`])
    expect(choiceOf(second, 'magnet')).toBe('system')
  })
})

describe('a private window', () => {
  it('starts without the system row, so it asks each time, until the person lets the row into private windows', () => {
    const dir = profile()
    const normal = open(false, dir)
    expect(set(normal, 'magnet', 'system')).toBe(true)
    const privateWindow = open(true, dir)
    expect(rows(privateWindow, 'magnet')).toEqual([`${ASK_EACH_TIME}:on`])
    expect(choiceOf(privateWindow, 'magnet')).toBe('ask')
    expect(normal.setPrivateWindows(idOf(normal, 'magnet', DONT_OPEN_THROUGH_ORIVON), true).ok).toBe(true)
    expect(choiceOf(open(true, dir), 'magnet')).toBe('system')
  })

  it('cannot make the choice, as it can change no row, and the profile is left as it was', () => {
    const dir = profile()
    const privateWindow = open(true, dir)
    expect(set(privateWindow, 'nostr', 'system')).toBe(false)
    expect(choiceOf(privateWindow, 'nostr')).toBe('ask')
    expect(choiceOf(open(false, dir), 'nostr')).toBe('ask')
  })
})

describe('the choice a scheme has', () => {
  it('is Ask each time for magnet:, nostr: and mailto:, and Open through Orivon for bitcoin:, which the payment sheet opens', () => {
    const service = open()
    expect(['magnet', 'nostr', 'mailto'].map((scheme) => choiceOf(service, scheme))).toEqual(['ask', 'ask', 'ask'])
    expect(choiceOf(service, 'bitcoin')).toBe('orivon')
  })

  it('is Ask each time for a scheme whose group has no active row', () => {
    const service = open()
    expect(service.change((entries) => ({ ok: true, entries: entries.map((row) => row.type === 'link-scheme' && row.key === 'magnet' ? { ...row, state: 'idle' as const } : row) })).ok).toBe(true)
    expect(choiceOf(service, 'magnet')).toBe('ask')
  })

  it('is Open through Orivon while an app the person chose, or an integration they installed, is the active row', () => {
    const service = withTorrent()
    expect(set(service, 'magnet', 'orivon')).toBe(true)
    expect(choiceOf(service, 'magnet')).toBe('orivon')
    expect(set(service, 'magnet', 'ask')).toBe(true)
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'mailto', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(choiceOf(service, 'mailto')).toBe('orivon')
  })

  it('goes to Ask each time when the integration that was opening the scheme is removed, and when the app that was chosen is taken back', () => {
    const service = withTorrent()
    const torrent = idOf(service, 'magnet', 'Torrent')
    expect(set(service, 'magnet', 'orivon', torrent)).toBe(true)
    expect(service.uninstall(torrent).ok).toBe(true)
    expect(rows(service, 'magnet')).toEqual([`${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'nostr', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(service.change((entries) => forgetHandler(entries, 'nostr')).ok).toBe(true)
    expect(rows(service, 'nostr')).toEqual([`${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
  })

  it('returns to the payment sheet, not to the system, when an app chosen for bitcoin: is taken back from the system choice', () => {
    const service = open()
    expect(set(service, 'bitcoin', 'system')).toBe(true)
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'bitcoin', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(rows(service, 'bitcoin')).toEqual([`${PAYMENT_SHEET_NAME}:idle`, `${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'torrent.example:on'])
    expect(service.change((entries) => forgetHandler(entries, 'bitcoin')).ok).toBe(true)
    expect(choiceOf(service, 'bitcoin')).toBe('orivon')
  })
})

describe('setting the choice', () => {
  it('makes the system the active row and every other row idle, then Ask each time again', () => {
    const service = withTorrent()
    expect(set(service, 'magnet', 'system')).toBe(true)
    expect(rows(service, 'magnet')).toEqual([`${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:on`, 'Torrent:idle'])
    expect(choiceOf(service, 'magnet')).toBe('system')
    expect(set(service, 'magnet', 'ask')).toBe(true)
    expect(rows(service, 'magnet')).toEqual([`${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'Torrent:idle'])
  })

  it('opens through the integration named, or through the first one that can when none is named', () => {
    const service = withTorrent()
    expect(service.install(installed({ ...TORRENT, id: 'second', name: 'Second' }, 'magnet', 'https://second.example')).ok).toBe(true)
    expect(set(service, 'magnet', 'orivon', idOf(service, 'magnet', 'Second'))).toBe(true)
    expect(rows(service, 'magnet')).toEqual([`${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'Torrent:idle', 'Second:on'])
    expect(set(service, 'magnet', 'system')).toBe(true)
    expect(set(service, 'magnet', 'orivon')).toBe(true)
    expect(rows(service, 'magnet').filter((row) => row.endsWith(':on'))).toEqual(['Torrent:on'])
  })

  it('opens bitcoin: through the payment sheet by default, and asks each time with Ask each time, never the sheet', () => {
    const service = open()
    expect(set(service, 'bitcoin', 'ask')).toBe(true)
    expect(rows(service, 'bitcoin')).toEqual([`${PAYMENT_SHEET_NAME}:idle`, `${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
    expect(set(service, 'bitcoin', 'orivon')).toBe(true)
    expect(rows(service, 'bitcoin')[0]).toBe(`${PAYMENT_SHEET_NAME}:on`)
  })

  it('refuses Open through Orivon for a scheme nothing inside Orivon opens, and for a row that is not one that opens it', () => {
    const service = withTorrent()
    expect(service.change((entries) => setLinkChoice(entries, { scheme: 'nostr', choice: 'orivon' })).ok).toBe(false)
    expect(service.change((entries) => setLinkChoice(entries, { scheme: 'nostr', choice: 'orivon' }))).toEqual({ ok: false, reason: 'wrong-state' })
    expect(service.change((entries) => setLinkChoice(entries, { scheme: 'magnet', choice: 'orivon', id: askEachTimeId('magnet') }))).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(service.change((entries) => setLinkChoice(entries, { scheme: 'magnet', choice: 'orivon', id: idOf(service, 'bitcoin', PAYMENT_SHEET_NAME) }))).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(choiceOf(service, 'magnet')).toBe('ask')
  })

  it('never makes a group for a scheme the registry holds no rows of', () => {
    const service = open()
    for (const choice of ['ask', 'system'] as const) expect(service.change((entries) => setLinkChoice(entries, { scheme: 'unheard', choice }))).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(entriesOf(service.entries(), 'link-scheme', 'unheard')).toEqual([])
  })

  it('adds the system row to a scheme an integration brought and the next start has not described yet', () => {
    const service = open()
    const odd: Integration = { type: 'link-scheme', id: 'odd', name: 'Odd', schemes: ['web+odd'] }
    expect(service.install(installed(odd, 'web+odd', APP)).ok).toBe(true)
    expect(rows(service, 'web+odd')).toEqual(['Odd:on'])
    expect(set(service, 'web+odd', 'system')).toBe(true)
    expect(rows(service, 'web+odd')).toEqual(['Odd:idle', `${DONT_OPEN_THROUGH_ORIVON}:on`])
    expect(set(service, 'web+odd', 'ask')).toBe(true)
    expect(rows(service, 'web+odd')).toEqual(['Odd:idle', `${DONT_OPEN_THROUGH_ORIVON}:idle`, `${ASK_EACH_TIME}:on`])
  })

  it('gives the active row to an app the person chose, which the system row then leaves idle, and sweeps it once another row is active', () => {
    const service = open()
    expect(set(service, 'mailto', 'system')).toBe(true)
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'mailto', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(rows(service, 'mailto')).toEqual([`${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'torrent.example:on'])
    expect(set(service, 'mailto', 'system')).toBe(true)
    expect(rows(service, 'mailto')).toEqual([`${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:on`])
  })
})

describe('the rows that can open a scheme', () => {
  it('are the integrations installed for it and the payment sheet of bitcoin:, never the two plain rows', () => {
    const service = withTorrent()
    expect(linkOpeners(service.entries(), 'magnet').map((row) => row.name)).toEqual(['Torrent'])
    expect(linkOpeners(service.entries(), 'nostr')).toEqual([])
    expect(linkOpeners(service.entries(), 'bitcoin').map((row) => row.name)).toEqual([PAYMENT_SHEET_NAME])
  })

  it('leave out a row switched off, a row Orivon turned off and the row made to remember an app that is no longer the active one', () => {
    const service = withTorrent()
    const torrent = idOf(service, 'magnet', 'Torrent')
    expect(linkOpeners(service.entries(), 'magnet', (row) => row.id === torrent)).toEqual([])
    expect(service.change((entries) => ({ ok: true, entries: entries.map((row) => row.id === torrent ? { ...row, state: 'off' as const } : row) })).ok).toBe(true)
    expect(linkOpeners(service.entries(), 'magnet')).toEqual([])
    const chosen = open()
    expect(chosen.change((entries) => chooseHandler(entries, { scheme: 'mailto', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(linkOpeners(chosen.entries(), 'mailto').map((row) => row.name)).toEqual(['torrent.example'])
    expect(set(chosen, 'mailto', 'ask')).toBe(true)
    expect(linkOpeners(chosen.entries(), 'mailto')).toEqual([])
  })
})

describe('the snapshot of a link scheme group', () => {
  const list = (service: IntegrationsService, revoked: (row: IntegrationEntry) => string | undefined = () => undefined): PageList => pageList(service.entries(), [], undefined, revoked)
  const groupOf = (page: PageList, scheme: string): PageList['groups'][number] => page.groups.find((group) => group.type === 'link-scheme' && group.key === scheme) as PageList['groups'][number]

  /** What the scheme's file says its links open: the words the group carries as `about`. */
  const aboutOf = (scheme: string): string => (linkSchemeFile(scheme) as NonNullable<ReturnType<typeof linkSchemeFile>>).about

  it('carries the choice and, for a scheme nothing opens, no opener, so the page shows Open through Orivon disabled', () => {
    expect(groupOf(list(open()), 'magnet').linkChoice).toEqual({ current: 'ask', openers: [], about: aboutOf('magnet') })
    expect(groupOf(list(open()), 'mailto').linkChoice).toEqual({ current: 'ask', openers: [], about: aboutOf('mailto') })
  })

  it('names the payment sheet as the opener of bitcoin:, which is the choice at the first start', () => {
    expect(groupOf(list(open()), 'bitcoin').linkChoice).toEqual({ current: 'orivon', openers: [{ id: PAYMENT_SHEET_ID, key: 'bitcoin' }], about: aboutOf('bitcoin') })
  })

  it('says what the links of every scheme with a file open, in the words of its file and in the order of the files, and sends none for a scheme with no file', () => {
    const service = open()
    expect(service.install(installed({ type: 'link-scheme', id: 'fixlink', name: 'Fixlink', schemes: ['fixlink'] }, 'fixlink', 'https://fixlink.example')).ok).toBe(true)
    const schemes = list(service).groups.filter((group) => group.type === 'link-scheme')
    expect(schemes.map((group) => group.key)).toEqual([...ROUTED_SCHEMES, 'fixlink'])
    expect(schemes.map((group) => group.linkChoice?.about)).toEqual([...ROUTED_SCHEMES.map(aboutOf), undefined])
    expect(Object.hasOwn(groupOf(list(service), 'fixlink').linkChoice as object, 'about')).toBe(false)
  })

  it('follows each choice made, and lists an integration as an opener while it is installed and on', () => {
    const service = withTorrent()
    const torrent = { id: idOf(service, 'magnet', 'Torrent'), key: 'magnet' }
    expect(groupOf(list(service), 'magnet').linkChoice).toEqual({ current: 'ask', openers: [torrent], about: aboutOf('magnet') })
    expect(set(service, 'magnet', 'system')).toBe(true)
    expect(groupOf(list(service), 'magnet').linkChoice).toEqual({ current: 'system', openers: [torrent], about: aboutOf('magnet') })
    expect(set(service, 'magnet', 'orivon')).toBe(true)
    expect(groupOf(list(service), 'magnet').linkChoice).toEqual({ current: 'orivon', openers: [torrent], about: aboutOf('magnet') })
    expect(groupOf(list(service, (row) => row.id === torrent.id ? 'revoked' : undefined), 'magnet').linkChoice?.openers).toEqual([])
  })

  it('is on no group of another type', () => {
    expect(list(open()).groups.filter((group) => group.type !== 'link-scheme').every((group) => group.linkChoice === undefined)).toBe(true)
  })
})

describe('the setLinkChoice request', () => {
  const ask = (service: IntegrationsService, extra: Partial<IntegrationsDomainDeps> = {}) => {
    const domain = integrationsDomain({ service, modules: [], ...extra })
    return async (command: unknown): Promise<unknown> => await domain.handle(command, caller)
  }

  it('sets each of the three choices and the snapshot says so', async () => {
    const service = withTorrent()
    const send = ask(service)
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'system' })).toEqual({ ok: true })
    expect(choiceOf(service, 'magnet')).toBe('system')
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'orivon', id: idOf(service, 'magnet', 'Torrent') })).toEqual({ ok: true })
    expect(((await send({ type: 'list' })) as PageList).groups.find((group) => group.type === 'link-scheme' && group.key === 'magnet')?.linkChoice?.current).toBe('orivon')
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'ask' })).toEqual({ ok: true })
    expect(choiceOf(service, 'magnet')).toBe('ask')
  })

  it('refuses a request that is not exactly that, changing nothing', async () => {
    const service = withTorrent()
    const send = ask(service)
    const before = JSON.stringify(service.entries())
    for (const bad of [
      { type: 'setLinkChoice' }, { type: 'setLinkChoice', scheme: 'magnet' }, { type: 'setLinkChoice', scheme: 'magnet', choice: 'always' },
      { type: 'setLinkChoice', scheme: 7, choice: 'ask' }, { type: 'setLinkChoice', scheme: '', choice: 'ask' }, { type: 'setLinkChoice', scheme: 'm'.repeat(200), choice: 'ask' },
      { type: 'setLinkChoice', scheme: 'magnet', choice: 'orivon', id: 5 }, { type: 'setLinkChoice', scheme: 'magnet', choice: 'orivon', id: '' },
      { type: 'setLinkChoice', scheme: 'magnet', choice: 'system', id: idOf(service, 'magnet', 'Torrent') }
    ]) expect(await send(bad), JSON.stringify(bad)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(JSON.stringify(service.entries())).toBe(before)
  })

  it('refuses a scheme the gate never hands to a program, and one the registry holds no rows of', async () => {
    const service = open()
    const send = ask(service)
    for (const scheme of ['javascript', 'file', 'https', 'orivon', 'orvint', 'nothing-here']) expect(await send({ type: 'setLinkChoice', scheme, choice: 'system' }), scheme).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('refuses Open through Orivon where nothing opens the scheme, and a row Orivon turned off', async () => {
    const service = withTorrent()
    const torrent = idOf(service, 'magnet', 'Torrent')
    const send = ask(service, { revocationOf: (row) => row.id === torrent ? 'revoked' : undefined })
    expect(await send({ type: 'setLinkChoice', scheme: 'nostr', choice: 'orivon' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'orivon', id: torrent })).toEqual({ ok: false, reason: 'turned-off' })
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'orivon' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(choiceOf(service, 'magnet')).toBe('ask')
  })

  it('tells the browser each scheme whose choice it set, also when the choice was the one already held, and not one it refused', async () => {
    const service = withTorrent()
    const told: string[] = []
    const send = ask(service, { linkChosen: (scheme) => { told.push(scheme) } })
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'ask' })).toEqual({ ok: true })
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'system' })).toEqual({ ok: true })
    expect(await send({ type: 'setLinkChoice', scheme: 'nostr', choice: 'orivon' })).toEqual({ ok: false, reason: 'wrong-state' })
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'always' })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(await send({ type: 'setLinkChoice', scheme: 'javascript', choice: 'system' })).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(told).toEqual(['magnet', 'magnet'])
  })

  it('moves the same active row the make-default control moves', async () => {
    const service = withTorrent()
    const send = ask(service)
    const torrent = idOf(service, 'magnet', 'Torrent')
    expect(await send({ type: 'makeDefault', id: torrent, key: 'magnet' })).toEqual({ ok: true })
    expect(choiceOf(service, 'magnet')).toBe('orivon')
    expect(await send({ type: 'setLinkChoice', scheme: 'magnet', choice: 'system' })).toEqual({ ok: true })
    expect(rows(service, 'magnet').filter((row) => row.endsWith(':on'))).toEqual([`${DONT_OPEN_THROUGH_ORIVON}:on`])
  })
})
