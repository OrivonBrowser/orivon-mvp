import { describe, expect, it } from 'vitest'
import { hostFieldsOf, rowKnownIn } from '../load-choices.js'

const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'

describe('rowKnownIn', () => {
  const source = (id: string, order: number) => ({ id, key: 'ipfs', type: 'data-gathering', state: 'on', order, builtIn: id.startsWith('builtin:') })
  const held = [source('builtin:load-ipfs-node', 0), source('builtin:load-https', 1)]

  it('knows the rows of the registry\'s load order, and not a row it does not hold', () => {
    const known = rowKnownIn({ entries: () => held, revocationOf: () => undefined })
    expect(known('ipfs-node')).toBe(true)
    expect(known('https')).toBe(true)
    expect(known(SWARM_ROW)).toBe(false)
  })

  it('does not know a row of a source Orivon turned off', () => {
    const known = rowKnownIn({ entries: () => held, revocationOf: (entry) => entry.id === 'builtin:load-https' ? 'Turned off.' : undefined })
    expect(known('ipfs-node')).toBe(true)
    expect(known('https')).toBe(false)
  })

  it('knows any row id the table can spell until the registry is there', () => {
    const known = rowKnownIn(undefined)
    expect(known(SWARM_ROW)).toBe(true)
    expect(known('not-a-row')).toBe(false)
  })
})

describe('hostFieldsOf', () => {
  it('names only what the person chose', () => {
    expect(hostFieldsOf({ crossCheck: false })).toEqual({})
    expect(hostFieldsOf({ from: 'ipfs-node', crossCheck: false })).toEqual({ loadFrom: 'ipfs-node' })
    expect(hostFieldsOf({ from: 'https', crossCheck: true })).toEqual({ loadFrom: 'https', crossCheck: true })
    expect(hostFieldsOf({ crossCheck: true })).toEqual({ crossCheck: true })
  })

  it('says that a site keeps data only when it does', () => {
    expect(hostFieldsOf({ crossCheck: false, holdsSiteData: true })).toEqual({ holdsSiteData: true })
    expect(hostFieldsOf({ from: 'https', crossCheck: false })).toEqual({ loadFrom: 'https' })
  })
})
