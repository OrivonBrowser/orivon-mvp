// A group of a key code is a switch only where an install would still offer it: an integration whose output a tab loads, or that answers a group other principals may call, is offered none of an address code, as one that declares a network is.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { plannedUses } from '../planned-uses.js'
import { groupRowsOf } from '../use-groups.js'
import { standardsWith, withUses } from './plan-support.js'
import { nodeDeclaration, resolverDeclaration } from './support.js'

const read = standardsWith()
const optional = { code: 'ETH_0_1', optional: true }
const rowsOf = (declaration: Integration): ReadonlyArray<{ readonly id: string, readonly switchable: boolean }> =>
  groupRowsOf(declaration, plannedUses(declaration, read), [], false, read.view).get('ETH_0_1') ?? []

describe('the switches of a key code an integration uses', () => {
  it('are offered to one that passes no data on: a tunnel provides nothing', () => {
    const rows = rowsOf(withUses<Integration>({ type: 'tunnel', id: 't', name: 'T', kinds: ['tcp'] }, optional))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.switchable)).toBe(true)
  })

  it('are not offered to a node that answers chain reads, which any site or integration may call', () => {
    const rows = rowsOf(withUses(nodeDeclaration('n', ['ETH_NET_0_1']), optional))
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.some((row) => row.switchable)).toBe(false)
  })

  it('are not offered to a protocol, a name resolver or a node that answers the reads of IPFS, which a tab loads', () => {
    const tabs: Integration[] = [
      withUses<Integration>({ type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html' }, optional),
      withUses(resolverDeclaration('r', ['fix']), optional),
      withUses(nodeDeclaration('n', ['IPFS_0_2']), optional)
    ]
    for (const declaration of tabs) {
      const rows = rowsOf(declaration)
      expect(rows.length, declaration.type).toBeGreaterThan(0)
      expect(rows.some((row) => row.switchable), declaration.type).toBe(false)
    }
  })

  it('are offered, for the plan group, to the storage node a tab loads: it pays from the calling site\'s address', () => {
    const writer = withUses(nodeDeclaration('n', ['ETHFS_0_1']), { code: 'ETH_0_1_PLAN', optional: true })
    const rows = groupRowsOf(writer, plannedUses(writer, read), [], false, read.view).get('ETH_0_1_PLAN') ?? []
    expect(rows.map((row) => row.id)).toEqual(['plan'])
    expect(rows.every((row) => row.switchable)).toBe(true)
  })
})
