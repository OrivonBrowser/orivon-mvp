// Where a built-in network node stands among the rows of its code when the browser describes it at a start. The registry file holds the installed rows and, for each built-in, only the place and mode the person kept; the
// built-in rows themselves are described again at every start. An installed row added to the code before that numbers the code's rows by the rows then there, so the place kept for a built-in has to be read as a place
// among the rows now there, and a row that stood after the built-in never answers before it.
import { describe, expect, it } from 'vitest'
import { move } from '../../../integrations/registry-edit.js'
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
