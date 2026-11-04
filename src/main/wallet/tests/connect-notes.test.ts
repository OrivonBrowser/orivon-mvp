import { describe, expect, it } from 'vitest'
import { createConnectNotes } from '../connect-notes.js'

const SITE = 'https://dapp.example'

describe('the notes a shim leaves on a question', () => {
  it('name the purposes for one site and one code only, and end when the shim says so', () => {
    const notes = createConnectNotes()
    const end = notes.note(SITE, 'BTC_0_1', ['ordinals'])

    expect(notes.purposes(SITE, 'BTC_0_1')).toEqual(['ordinals'])
    expect(notes.purposes('https://other.example', 'BTC_0_1')).toEqual([])
    expect(notes.purposes(SITE, 'ETH_0_1')).toEqual([])

    end()
    expect(notes.purposes(SITE, 'BTC_0_1')).toEqual([])
  })

  it('are counted, so two tabs asking at once keep the note until the last of them ends it', () => {
    const notes = createConnectNotes()
    const first = notes.note(SITE, 'BTC_0_1', ['ordinals'])
    const second = notes.note(SITE, 'BTC_0_1', ['ordinals'])

    first()
    expect(notes.purposes(SITE, 'BTC_0_1')).toEqual(['ordinals'])
    second()
    expect(notes.purposes(SITE, 'BTC_0_1')).toEqual([])
  })

  it('end once: a second end of the same note takes nothing from the other tab', () => {
    const notes = createConnectNotes()
    const first = notes.note(SITE, 'BTC_0_1', ['ordinals'])
    notes.note(SITE, 'BTC_0_1', ['ordinals'])

    first()
    first()
    expect(notes.purposes(SITE, 'BTC_0_1')).toEqual(['ordinals'])
  })

  it('keep each purpose on its own count', () => {
    const notes = createConnectNotes()
    const wide = notes.note(SITE, 'BTC_0_1', ['ordinals', 'extra'])
    notes.note(SITE, 'BTC_0_1', ['ordinals'])

    wide()
    expect(notes.purposes(SITE, 'BTC_0_1')).toEqual(['ordinals'])
  })
})
