import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HANDED_SPACES_FILE, hostedWiringOf } from '../hosted-wiring.js'

const stamp = (() => 'h'.repeat(43)) as never

describe('what the providers of the hosted integrations are wired from', () => {
  it('keeps the spaces handed to the hosts in the profile\'s folder, and names the space a call is kept in with the stamp it is given', () => {
    const replaceSalt = (): void => {}
    const wiring = hostedWiringOf({ stamp, profileFolder: '/profile', privateSession: false, replaceSalt })
    expect(wiring.spacesFile).toBe(join('/profile', HANDED_SPACES_FILE))
    expect(wiring.replaceSalt).toBe(replaceSalt)
    expect(typeof wiring.partitionOf).toBe('function')
  })

  it('keeps nothing between runs in a private session or with no profile folder', () => {
    expect(hostedWiringOf({ stamp, profileFolder: '/profile', privateSession: true, replaceSalt: undefined }).spacesFile).toBeUndefined()
    expect(hostedWiringOf({ stamp, profileFolder: undefined, privateSession: false, replaceSalt: undefined }).spacesFile).toBeUndefined()
    expect('replaceSalt' in hostedWiringOf({ stamp, profileFolder: undefined, privateSession: false, replaceSalt: undefined })).toBe(false)
  })
})
