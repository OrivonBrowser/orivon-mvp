import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { addedByBuildOf } from '../preinstalled-adds.js'

const protocol = (id: string, ...schemes: string[]): Integration => ({ type: 'protocol', id, name: id, schemes, entry: 'protocol.html' }) as Integration

describe('what the build adds', () => {
  const added = addedByBuildOf('https://one.example', [protocol('reader', 'one', 'two'), protocol('node', 'three')])

  it('is the scheme the packet lists for a declaration of the site it is added from', () => {
    expect(added('https://one.example', 'reader', 'one')).toBe(true)
    expect(added('https://one.example', 'reader', 'two')).toBe(true)
    expect(added('https://one.example', 'node', 'three')).toBe(true)
  })

  it('is no scheme the packet does not list, whichever declaration of the site it is asked for', () => {
    expect(added('https://one.example', 'reader', 'three')).toBe(false)
    expect(added('https://one.example', 'node', 'one')).toBe(false)
    expect(added('https://one.example', 'reader', 'four')).toBe(false)
  })

  it('is no declaration the packet does not list, and none of another site, whatever id and scheme it holds', () => {
    expect(added('https://one.example', 'trade', 'one')).toBe(false)
    expect(added('https://two.example', 'reader', 'one')).toBe(false)
    expect(added('https://one.example.evil.example', 'reader', 'one')).toBe(false)
  })

  it('is no row of a declaration that is not a protocol, though its id is listed', () => {
    const only = addedByBuildOf('https://one.example', [{ type: 'standard', id: 'reader', name: 'reader' } as unknown as Integration])
    expect(only('https://one.example', 'reader', 'one')).toBe(false)
  })

  it('is nothing when the packet lists nothing', () => {
    expect(addedByBuildOf('https://one.example', [])('https://one.example', 'reader', 'one')).toBe(false)
  })
})
