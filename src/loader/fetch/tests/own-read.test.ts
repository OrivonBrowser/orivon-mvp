import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { OWN_READ_HEADER } from '../content-root.js'
import { asOwnRead, ownReadToken } from '../own-read.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('the mark on the main process\'s own reads of a host a protocol serves', () => {
  it('is a secret of at least 128 bits that is the same for the whole run', () => {
    expect(ownReadToken()).toMatch(/^[0-9a-f]{48}$/)
    expect(ownReadToken()).toBe(ownReadToken())
  })

  it.each([
    'https://kept.eth/app.js',
    'https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon/',
    'https://sub.name.eth/'
  ])('is added to a read of %s, beside the headers given', (url) => {
    expect(asOwnRead(url, { 'x-orivon-content-root': 'bafy' })).toEqual({ 'x-orivon-content-root': 'bafy', [OWN_READ_HEADER]: ownReadToken() })
    expect(asOwnRead(url)).toEqual({ [OWN_READ_HEADER]: ownReadToken() })
  })

  it.each([
    'https://example.com/app.js',
    'http://kept.eth/app.js',
    'https://gateway.example/ipfs/bafy',
    'not a url'
  ])('is never sent to %s: the secret reaches no server but the verifier\'s own', (url) => {
    expect(asOwnRead(url, { accept: '*/*' })).toEqual({ accept: '*/*' })
    expect(asOwnRead(url)).toEqual({})
  })

  it('does not change the headers it was given', () => {
    const given = { accept: '*/*' }
    asOwnRead('https://kept.eth/', given)
    expect(given).toEqual({ accept: '*/*' })
  })
})

describe('the mark on a read of a host the front has answered', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })
  const everyName = (): void => { NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }, { key: '.eth', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]) }

  it('is never sent to a host the chain answered with an address or the engine, a launch-mapped name included', () => {
    everyName()
    for (const decision of ['address', 'engine'] as const) {
      NAME_ROUTER.record('kept.eth', decision, undefined)
      expect(asOwnRead('https://kept.eth/app.js'), decision).toEqual({})
    }
    NAME_ROUTER.record('kept.eth', 'content', undefined)
    expect(asOwnRead('https://kept.eth/app.js')).toEqual({ [OWN_READ_HEADER]: ownReadToken() })
  })

  it('is never sent to a name the launch did not map, whatever the front decided or nobody has: only the launch-mapped set is the shell\'s to serve', () => {
    everyName()
    expect(asOwnRead('https://shop.example.com/')).toEqual({})
    NAME_ROUTER.record('shop.example.com', 'content', undefined)
    expect(asOwnRead('https://shop.example.com/')).toEqual({})
  })

  it('is still sent to a launch-mapped name no front has decided yet', () => {
    everyName()
    expect(asOwnRead('https://kept.eth/app.js')).toEqual({ [OWN_READ_HEADER]: ownReadToken() })
  })
})
