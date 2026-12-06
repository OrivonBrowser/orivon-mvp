import { describe, expect, it } from 'vitest'
import { BUILTIN_MODULES } from '../builtin-modules.js'
import { moduleFor } from '../builtin.js'

const [held] = BUILTIN_MODULES
const NAME = held?.name ?? ''

describe('which module draws a package\'s GUI', () => {
  it('is the built-in module for a built-in card, and for a card main says the build carries', () => {
    expect(NAME).not.toBe('')
    expect(moduleFor({ name: NAME, builtIn: true, hasGui: true })).toBe(NAME)
    expect(moduleFor({ name: NAME, builtIn: false, carried: true, hasGui: true })).toBe(NAME)
  })

  it('is none for a package no list of the build vouches for, however it is named: its own page is drawn instead', () => {
    expect(moduleFor({ name: NAME, builtIn: false, hasGui: true })).toBeUndefined()
    expect(moduleFor(undefined)).toBeUndefined()
  })

  it('is none without a GUI, and none for a name the build holds no module for', () => {
    expect(moduleFor({ name: NAME, builtIn: true, hasGui: false })).toBeUndefined()
    expect(moduleFor({ name: NAME, builtIn: false, carried: true, hasGui: false })).toBeUndefined()
    expect(moduleFor({ name: 'orivon.none-of-these', builtIn: false, carried: true, hasGui: true })).toBeUndefined()
    expect(moduleFor({ name: 'orivon.none-of-these', builtIn: true, hasGui: true })).toBeUndefined()
  })
})
