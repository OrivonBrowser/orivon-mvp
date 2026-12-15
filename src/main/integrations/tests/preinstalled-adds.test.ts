import { describe, expect, it } from 'vitest'
import { addedByBuildOf } from '../preinstalled-adds.js'

describe('what the build adds', () => {
  const added = addedByBuildOf([{ origin: 'https://one.example', ids: ['reader', 'node'] }, { origin: 'https://two.example', ids: ['trade'] }])

  it('is the declaration its list names from the site its list names', () => {
    expect(added('https://one.example', 'reader')).toBe(true)
    expect(added('https://one.example', 'node')).toBe(true)
    expect(added('https://two.example', 'trade')).toBe(true)
  })

  it('is no other declaration of a site it lists, and no declaration of another site, whatever id it holds', () => {
    expect(added('https://one.example', 'trade')).toBe(false)
    expect(added('https://two.example', 'reader')).toBe(false)
    expect(added('https://three.example', 'reader')).toBe(false)
    expect(added('https://one.example.evil.example', 'reader')).toBe(false)
  })

  it('is nothing when the list is empty', () => {
    expect(addedByBuildOf([])('https://one.example', 'reader')).toBe(false)
  })
})
