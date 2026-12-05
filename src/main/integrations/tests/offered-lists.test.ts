import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { pinOfList } from '../../../wallet/address-list.js'
import { offeredListsOf } from '../item-run-checks.js'

const LEDGER = 'm/44\'/60\'/{i}\'/0/0'
const OTHER = 'm/44\'/60\'/0\'/0/{i}'
const row = (id: string, extra: Partial<IntegrationEntry> = {}): IntegrationEntry => ({ id, builtIn: false, type: 'address-list', key: 'ETH_0_1', name: `List ${id}`, state: 'on', principal: `integration:${id}`, ...extra }) as IntegrationEntry
const integrations = (rows: readonly IntegrationEntry[], pins: Record<string, string | undefined>): Parameters<typeof offeredListsOf>[0] => ({
  entries: () => rows,
  grants: { get: (principal: string) => (pins[principal] === undefined ? undefined : { listPins: { ETH_0_1: pins[principal] } }) }
}) as unknown as Parameters<typeof offeredListsOf>[0]
const pin = (template: string): string => pinOfList({ kind: 'derivation', id: 'x', code: 'ETH_0_1', label: 'x', pathTemplate: template })

describe('the Address lists the wallet offers a list being installed', () => {
  it('are the installed rows of the code that are on, with the template each was pinned at, under the row\'s name', () => {
    const offered = offeredListsOf(integrations([row('a'), row('b')], { 'integration:a': pin(LEDGER), 'integration:b': pin(OTHER) }), new Set())
    expect(offered('ETH_0_1')).toEqual([{ label: 'List a', pathTemplate: LEDGER }, { label: 'List b', pathTemplate: OTHER }])
  })

  it.each([
    ['a row of another code', row('a', { key: 'BTC_0_1' }), []],
    ['a row that is off', row('a', { state: 'off' }), []],
    ['a built-in row', row('a', { builtIn: true }), []],
    ['a row of another type', row('a', { type: 'crypto' }), []],
    ['a row the run replaces', row('a'), ['a']]
  ])('leave out %s', (_name, listed, replaced) => {
    expect(offeredListsOf(integrations([listed], { 'integration:a': pin(LEDGER) }), new Set(replaced))('ETH_0_1')).toEqual([])
  })

  it('leave out a list that only shows addresses, one with no pin, and a row with no principal', () => {
    const { principal: _none, ...noPrincipal } = row('c')
    const rows = [row('a'), row('b'), noPrincipal as IntegrationEntry]
    expect(offeredListsOf(integrations(rows, { 'integration:a': pinOfList({ kind: 'fixed', id: 'x', code: 'ETH_0_1', label: 'x' }), 'integration:c': pin(LEDGER) }), new Set())('ETH_0_1')).toEqual([])
  })

  it('offer nothing when there is no registry', () => {
    expect(offeredListsOf(undefined, new Set())('ETH_0_1')).toEqual([])
  })
})
