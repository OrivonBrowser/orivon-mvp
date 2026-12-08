import { describe, expect, it } from 'vitest'
import type { ConfirmedCall } from '../../../../standards/registry.js'
import { ALLOW, CANNOT_BE_TAKEN_BACK, NOT_NOW, TITLE, confirmSheet, shortAddress } from '../confirm-sheet.js'

const CONFIRMED: ConfirmedCall = {
  moduleCode: 'FIXTURE_PUBLISH_0_1',
  title: 'Fixture publishing',
  group: 'publish',
  words: 'Publish files from this computer',
  learns: 'which folders the site announces',
  privacy: 'that this computer serves these files',
  risk: 6,
  address: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
  scan: true
}

describe('the sheet of a call the person confirms', () => {
  it('says what the standard says of the group, in the standard\'s words, and that it may not be taken back', () => {
    const spec = confirmSheet(CONFIRMED, { origin: 'https://alpha.eth' })
    expect(spec).toMatchObject({ kind: 'consent', warning: true, title: TITLE, origin: 'https://alpha.eth', risk: 'medium' })
    expect(spec.message).toBe(`This site asks to: Publish files from this computer. ${CANNOT_BE_TAKEN_BACK}`)
    expect(spec.detail).toBe('What this tells about you: that this computer serves these files')
  })

  it('shows the address by its two ends, so a long one is not cut at one', () => {
    const spec = confirmSheet(CONFIRMED, { origin: 'https://alpha.eth' })
    expect(spec.facts?.[1]).toBe('Address: bafybeigdyrzt5...tqy55fbzdi')
    expect(shortAddress('short')).toBe('short')
    expect(shortAddress('x'.repeat(28))).toBe('x'.repeat(28))
    expect(shortAddress(`${'a'.repeat(14)}${'m'.repeat(10)}${'z'.repeat(10)}`)).toBe(`${'a'.repeat(14)}...${'z'.repeat(10)}`)
  })

  it('puts the way out first, in focus, and guards the main answer', () => {
    const spec = confirmSheet(CONFIRMED, { origin: 'https://alpha.eth' })
    expect(spec.buttons[NOT_NOW]).toBe('Not now')
    expect(spec.buttons[ALLOW]).toBe('Allow')
    expect(spec).toMatchObject({ cancelId: NOT_NOW, focus: NOT_NOW, guarded: [ALLOW] })
  })

  it('names an integration that asks for itself, and says so when it is not known', () => {
    expect(confirmSheet(CONFIRMED, { integration: 'Tool' }).message).toContain('The integration Tool asks to')
    expect(confirmSheet(CONFIRMED, {}).message).toContain('An integration asks to')
    expect(confirmSheet(CONFIRMED, { integration: 'Tool' }).origin).toBeUndefined()
  })
})
