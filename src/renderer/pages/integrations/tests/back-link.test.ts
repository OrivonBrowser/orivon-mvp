import { describe, expect, it } from 'vitest'
import { backFor, hasOwnTitle, isListPlace } from '../back-link.js'

describe('the link back', () => {
  it('goes to the index from every place, and from a package\'s Info when it was not reached from the list of every package', () => {
    expect(backFor({ view: 'type', type: 'search' }, null)).toEqual({ path: '/integrations', words: 'Integrations' })
    expect(backFor({ view: 'packages' }, { view: 'index' })).toEqual({ path: '/integrations', words: 'Integrations' })
    expect(backFor({ view: 'package', name: 'orivon.ipfs' }, null)).toEqual({ path: '/integrations', words: 'Integrations' })
    expect(backFor({ view: 'package', name: 'orivon.ipfs' }, { view: 'index' })).toEqual({ path: '/integrations', words: 'Integrations' })
  })

  it('goes from a package\'s Info back to the list of every package when that was the list the person last drew', () => {
    expect(backFor({ view: 'package', name: 'orivon.ipfs' }, { view: 'packages' })).toEqual({ path: '/integrations/packages', words: 'All packages' })
  })

  it('names the lists, and the places that draw their own title', () => {
    expect([{ view: 'index' }, { view: 'packages' }, { view: 'package', name: 'a.b' }, { view: 'health' }].map((place) => isListPlace(place as never))).toEqual([true, true, false, false])
    expect([{ view: 'index' }, { view: 'packages' }, { view: 'package', name: 'a.b' }, { view: 'entry', id: 'x' }, { view: 'type', type: 'tunnel' }, { view: 'loading' }, { view: 'health' }].map((place) => hasOwnTitle(place as never))).toEqual([false, true, true, true, true, true, false])
  })
})
