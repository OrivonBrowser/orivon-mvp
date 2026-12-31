// The words of a page name a host as the name it stands for.

import { afterEach, describe, expect, it } from 'vitest'
import { ADDRESSES } from '../../../address.js'
import { NAME_FORMS } from '../../../name-forms.js'
import { shownHost } from '../shown-host.js'

afterEach(() => { NAME_FORMS.set([]) })

describe('what a page calls a host', () => {
  it('is the written name under a form in force, and the host otherwise', () => {
    expect(shownHost('alice--place.example')).toBe('alice--place.example')
    NAME_FORMS.set([{ namespace: '.example', sign: '@', places: ['between'], row: 'r', by: 'b' }])
    expect(shownHost('alice--place.example')).toBe('alice@place')
    expect(shownHost('example.com')).toBe('example.com')
    expect(ADDRESSES.displayOrigin('https://alice--place.example')).toBe('alice@place')
  })
})
