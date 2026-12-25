import { describe, expect, it } from 'vitest'
import { backToBuiltIn, move, remove, removeIntegration, replaceActive } from '../registry-edit.js'
import type { IsOwn } from '../claim-order.js'
import { activeFor, entriesOf } from '../registry-model.js'
import { indexRevocations } from '../revocations.js'
import { turnOffRevoked } from '../revoked-rows.js'
import { ORIGIN, accepted, cryptoDeclaration, installed, installedId, seeded } from './fixtures.js'

// A row of a package the build carries is an installed row, told apart by its origin.
const SHIPPED = 'https://shipped.example'
const own: IsOwn = (entry) => entry.builtIn || entry.origin === SHIPPED
const BTC = 'BTC_0_1'
const shipped = installedId('ours', SHIPPED)
const theirs = installedId('theirs')

const rows = () => accepted(replaceActive(
  seeded(installed(cryptoDeclaration('ours', [BTC]), BTC, { origin: SHIPPED }), installed(cryptoDeclaration('theirs', [BTC]), BTC)),
  { id: theirs, key: BTC }))

describe('a shipped package row takes a key back as a built-in does', () => {
  it('when the active row is removed', () => {
    expect(activeFor(accepted(remove(rows(), { id: theirs, key: BTC }, own)), 'crypto', BTC)?.id).toBe(shipped)
    expect(activeFor(accepted(removeIntegration(rows(), theirs, own)), 'crypto', BTC)?.id).toBe(shipped)
  })

  it('on the way back to what the browser ships', () => {
    expect(activeFor(accepted(backToBuiltIn(rows(), 'crypto', BTC, own)), 'crypto', BTC)?.id).toBe(shipped)
  })

  it('when Orivon turns the active row off', () => {
    const list = indexRevocations({ issued: 1, entries: [{ kind: 'origin', value: ORIGIN, reason: 'A fake site.' }] })
    expect(activeFor(turnOffRevoked(rows(), list, own), 'crypto', BTC)?.id).toBe(shipped)
  })

  it('and no row of a site the build does not carry does', () => {
    const two = accepted(move(rows(), { id: theirs, key: BTC }, 0))
    const after = accepted(remove(two, { id: theirs, key: BTC }))
    expect(entriesOf(after, 'crypto', BTC).map((row) => row.state)).toEqual(['idle'])
  })
})
