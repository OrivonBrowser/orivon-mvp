import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import { ASK_EACH_TIME, DONT_OPEN_THROUGH_ORIVON, PAYMENT_SHEET_ID, PAYMENT_SHEET_NAME, ROUTED_SCHEMES, askEachTimeId, askEachTimeRow, linkSchemesSource, systemRow } from '../builtins/link-schemes.js'
import { describeBuiltins } from '../builtins/index.js'
import type { BuiltinEnv } from '../builtins/index.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { chooseHandler, forgetHandler } from '../link-scheme-rows.js'
import { builtinEnv, seedBuiltins } from '../seed-builtins.js'
import { installed, profile } from './support.js'

const APP = 'https://torrent.example'
const TORRENT: Integration = { type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet'] }
const env = (extra: Partial<BuiltinEnv> = {}): BuiltinEnv => ({ modules: [], ...extra })
const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const start = (service: IntegrationsService): void => { seedBuiltins(service, builtinEnv(service)) }
const rows = (service: IntegrationsService, scheme: string): string[] => entriesOf(service.entries(), 'link-scheme', scheme).map((row) => `${row.name}:${row.state}`)

describe('the rows of asking each time', () => {
  it('has one for each scheme the browser routes', () => {
    const asking = linkSchemesSource(env()).filter((row) => row.id === askEachTimeId(row.key))
    expect(asking.map((row) => row.key)).toEqual(ROUTED_SCHEMES)
    expect(asking.every((row) => row.type === 'link-scheme' && row.name === ASK_EACH_TIME)).toBe(true)
    // Each scheme also has the row of sending its links to the system, and bitcoin: the payment sheet.
    expect(describeBuiltins(env()).filter((row) => row.type === 'link-scheme')).toHaveLength(ROUTED_SCHEMES.length * 2 + 1)
  })

  it('gives each scheme an id of its own, spelling a plus or a dot as a hyphen', () => {
    expect(askEachTimeId('magnet')).toBe('builtin:ask-magnet')
    expect(askEachTimeId('web+app.x')).toBe('builtin:ask-web-app-x')
    expect(new Set(linkSchemesSource(env()).map((row) => row.id)).size).toBe(ROUTED_SCHEMES.length * 2 + 1)
  })

  it('gives a scheme named like an Object member one Ask each time row and seeds without throwing', () => {
    expect(linkSchemesSource(env({ linkSchemes: () => ['constructor'] })).filter((row) => row.key === 'constructor')).toEqual([askEachTimeRow('constructor'), systemRow('constructor')])
  })

  it('adds a scheme the registry holds a row for, once', () => {
    expect(linkSchemesSource(env({ linkSchemes: () => ['tel', 'magnet', 'tel'] })).filter((row) => row.id === askEachTimeId(row.key)).map((row) => row.key)).toEqual([...ROUTED_SCHEMES, 'tel'])
  })

  it('is the active row of every scheme at the first start, except the one the browser takes itself', () => {
    const service = open(profile())
    start(service)
    for (const scheme of ROUTED_SCHEMES.filter((each) => each !== 'bitcoin')) expect(rows(service, scheme)).toEqual([`${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
  })

  it('keeps an integration the person installs from becoming the app a link goes to by arriving', () => {
    const service = open(profile())
    start(service)
    expect(service.install(installed(TORRENT, 'magnet', APP)).ok).toBe(true)
    expect(rows(service, 'magnet')).toEqual([`${ASK_EACH_TIME}:on`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'Torrent:idle'])
  })

  it('comes back at each start for a scheme an app was chosen for, with that app still the active row', () => {
    const dir = profile()
    const first = open(dir)
    start(first)
    expect(first.change((entries) => chooseHandler(entries, { scheme: 'mailto', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    const second = open(dir)
    start(second)
    expect(rows(second, 'mailto')).toEqual([`${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'torrent.example:on'])
  })

  it('serves a private session whose registry holds no choice, by asking each time', () => {
    const dir = profile()
    const normal = open(dir)
    start(normal)
    expect(normal.change((entries) => chooseHandler(entries, { scheme: 'magnet', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    // As the copier leaves the folder: the chosen app stays behind and the file names the scheme whose active row that was.
    const file = join(dir, 'integrations', 'installed.json')
    writeFileSync(file, JSON.stringify({ ...(JSON.parse(readFileSync(file, 'utf8')) as object), handBack: [{ type: 'link-scheme', key: 'magnet' }] }))
    const privateSession = open(dir, true)
    start(privateSession)
    expect(rows(privateSession, 'magnet')).toEqual([`${ASK_EACH_TIME}:on`])
  })
})

describe('the payment sheet row of bitcoin: links', () => {
  it('is the first row of the scheme and the active one at the first start, with asking each time one click away', () => {
    const service = open(profile())
    start(service)
    expect(rows(service, 'bitcoin')).toEqual([`${PAYMENT_SHEET_NAME}:on`, `${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
    expect(linkSchemesSource(env()).filter((row) => row.key === 'bitcoin').map((row) => row.id)).toEqual([PAYMENT_SHEET_ID, askEachTimeId('bitcoin'), systemRow('bitcoin').id])
  })

  it('is idle while an app the person chose holds the scheme, and is the row the way back leads to', () => {
    const service = open(profile())
    start(service)
    expect(service.change((entries) => chooseHandler(entries, { scheme: 'bitcoin', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    expect(rows(service, 'bitcoin')).toEqual([`${PAYMENT_SHEET_NAME}:idle`, `${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`, 'torrent.example:on'])
    expect(service.change((entries) => forgetHandler(entries, 'bitcoin')).ok).toBe(true)
    expect(rows(service, 'bitcoin')).toEqual([`${PAYMENT_SHEET_NAME}:on`, `${ASK_EACH_TIME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
  })

  it('leaves a profile whose registry already holds Ask each time as the active row where it was', () => {
    const dir = profile()
    const earlier = open(dir)
    earlier.seedBuiltIns([askEachTimeRow('bitcoin'), askEachTimeRow('magnet')])
    expect(earlier.change((entries) => chooseHandler(entries, { scheme: 'magnet', origin: APP, name: 'torrent.example', now: 1 })).ok).toBe(true)
    const later = open(dir)
    start(later)
    expect(rows(later, 'bitcoin')).toEqual([`${ASK_EACH_TIME}:on`, `${PAYMENT_SHEET_NAME}:idle`, `${DONT_OPEN_THROUGH_ORIVON}:idle`])
  })
})
