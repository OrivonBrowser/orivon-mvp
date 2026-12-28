// Where a built-in network node, and a built-in of a one-list type, stands among the rows of its code or list when the browser describes it at a start. The registry file holds the installed rows and, for each built-in, only the place and mode the person kept; the
// built-in rows themselves are described again at every start. An installed row added to the code before that numbers the code's rows by the rows then there, so the place kept for a built-in has to be read as a place
// among the rows now there, and a row that stood after the built-in never answers before it.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { move, moveInList } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { builtIn, installed, nodeDeclaration, profile } from './support.js'

const CODE = 'BTC_PRICE_0_1'
const FEEDS = ['alpha', 'beta', 'gamma'].map((name) => builtIn(name, 'network-node', CODE))
const DESK = installed(nodeDeclaration('desk', [CODE]), CODE)
const DESK_REF = { id: 'https://site.example#desk', key: CODE }
const GAMMA_REF = { id: 'builtin:gamma', key: CODE }
const PRICES = installed(nodeDeclaration('prices', [CODE]), CODE, 'https://nodes.example')

const open = (userData: string): IntegrationsService => createIntegrationsService({ userData, privateSession: false, log: () => {} })
/** The rows a call for the code walks, in the order it walks them, each with its number. */
const walk = (service: IntegrationsService): string[] => service.providersFor('network-node', CODE).map((row) => `${row.name}:${String(row.order)}`)

/** A profile whose browser described the three feeds and then had the desk installed, as the next start reads it: the file holds the desk and what was kept for each feed. */
function earlierProfile (): { readonly dir: string, readonly before: IntegrationsService } {
  const dir = profile()
  const before = open(dir)
  before.seedBuiltIns(FEEDS)
  expect(before.install(DESK).ok).toBe(true)
  return { dir, before }
}

describe('the place of a built-in network node among the rows of its code', () => {
  it('stays ahead of the installed rows that stood after it, when another installed row joined the code before the built-ins were described', () => {
    const service = open(earlierProfile().dir)
    expect(service.install(PRICES).ok).toBe(true)
    service.seedBuiltIns(FEEDS)
    expect(walk(service)).toEqual(['ALPHA:0', 'BETA:1', 'GAMMA:2', 'DESK:3', 'PRICES:4'])
  })

  it('stays ahead of the installed rows for each built-in when the person reordered the built-ins, whatever order the browser describes them in', () => {
    const { dir, before } = earlierProfile()
    expect(before.change((rows) => move(rows, GAMMA_REF, 0)).ok).toBe(true)
    const service = open(dir)
    expect(service.install(PRICES).ok).toBe(true)
    service.seedBuiltIns(FEEDS)
    expect(walk(service)).toEqual(['GAMMA:0', 'ALPHA:1', 'BETA:2', 'DESK:3', 'PRICES:4'])
  })

  it('keeps the numbers of a code in which nothing was added since the start', () => {
    const service = open(earlierProfile().dir)
    service.seedBuiltIns(FEEDS)
    expect(walk(service)).toEqual(['ALPHA:0', 'BETA:1', 'GAMMA:2', 'DESK:3'])
  })

  it('leaves an installed row the person put first, and one the person put between two built-ins, where they put it', () => {
    const { dir, before } = earlierProfile()
    expect(before.change((rows) => move(rows, DESK_REF, 0)).ok).toBe(true)
    const first = open(dir)
    first.seedBuiltIns(FEEDS)
    expect(walk(first)).toEqual(['DESK:0', 'ALPHA:1', 'BETA:2', 'GAMMA:3'])
    expect(first.change((rows) => move(rows, DESK_REF, 1)).ok).toBe(true)
    const between = open(dir)
    between.seedBuiltIns(FEEDS)
    expect(walk(between)).toEqual(['ALPHA:0', 'DESK:1', 'BETA:2', 'GAMMA:3'])
  })
})

const RECORDS = ['alpha', 'beta', 'gamma']
const SOURCES = RECORDS.map((name) => builtIn(name, 'data-gathering', name))
const gatherer = (id: string, record: string, origin?: string): ReturnType<typeof installed> => installed({ type: 'data-gathering', id, name: id.toUpperCase(), records: [record], endpoint: `https://${id}.example` } as Integration, record, origin)
const SHELF = gatherer('shelf', 'arw')
const SHELF_REF = { id: 'https://site.example#shelf', key: 'arw' }
const STORE = gatherer('store', 'bzz', 'https://nodes.example')
const SOURCE_REF = { id: 'builtin:gamma', key: 'gamma' }
/** The rows of the one list, in the order the list is walked, each with its number. */
const listed = (service: IntegrationsService): string[] => entriesOfType(service.entries(), 'data-gathering').map((row) => `${row.name}:${String(row.order)}`)

/** A profile whose browser described the three sources and then had the shelf installed, as the next start reads it. */
function earlierList (): { readonly dir: string, readonly before: IntegrationsService } {
  const dir = profile()
  const before = open(dir)
  before.seedBuiltIns(SOURCES)
  expect(before.install(SHELF).ok).toBe(true)
  return { dir, before }
}

describe('the place of a built-in of a one-list type among the rows of its list', () => {
  it('stays ahead of the installed rows that stood after it, when another installed row joined the list before the built-ins were described', () => {
    const service = open(earlierList().dir)
    expect(service.install(STORE).ok).toBe(true)
    service.seedBuiltIns(SOURCES)
    expect(listed(service)).toEqual(['ALPHA:0', 'BETA:1', 'GAMMA:2', 'SHELF:3', 'STORE:4'])
  })

  it('stays ahead of the installed rows for each built-in when the person reordered the built-ins, whatever order the browser describes them in', () => {
    const { dir, before } = earlierList()
    expect(before.change((rows) => moveInList(rows, SOURCE_REF, 0)).ok).toBe(true)
    const service = open(dir)
    expect(service.install(STORE).ok).toBe(true)
    service.seedBuiltIns(SOURCES)
    expect(listed(service)).toEqual(['GAMMA:0', 'ALPHA:1', 'BETA:2', 'SHELF:3', 'STORE:4'])
  })

  it('leaves an installed row the person put first, and one the person put between two built-ins, where they put it', () => {
    const { dir, before } = earlierList()
    expect(before.change((rows) => moveInList(rows, SHELF_REF, 0)).ok).toBe(true)
    const first = open(dir)
    first.seedBuiltIns(SOURCES)
    expect(listed(first)).toEqual(['SHELF:0', 'ALPHA:1', 'BETA:2', 'GAMMA:3'])
    expect(first.change((rows) => moveInList(rows, SHELF_REF, 1)).ok).toBe(true)
    const between = open(dir)
    between.seedBuiltIns(SOURCES)
    expect(listed(between)).toEqual(['ALPHA:0', 'SHELF:1', 'BETA:2', 'GAMMA:3'])
  })

  it('keeps the place the person gave an installed row between two built-ins when another installed row joined the list before the built-ins were described', () => {
    const { dir, before } = earlierList()
    expect(before.change((rows) => moveInList(rows, SHELF_REF, 1)).ok).toBe(true)
    const service = open(dir)
    expect(service.install(STORE).ok).toBe(true)
    service.seedBuiltIns(SOURCES)
    expect(listed(service)).toEqual(['ALPHA:0', 'SHELF:1', 'BETA:2', 'GAMMA:3', 'STORE:4'])
  })
})
