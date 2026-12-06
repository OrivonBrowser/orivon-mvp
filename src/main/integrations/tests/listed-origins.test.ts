import { describe, expect, it } from 'vitest'
import { carriedOriginsOf, isListedOrigin } from '../listed-origins.js'
import type { ListedNames } from '../listed-origins.js'

const PACKET = 'https://fixture.orivon.eth'
const OTHER = 'https://other.example'

/** Names as a profile keeps them: `kept` by origin, and the build pairing `orivon.fixture` with the packet's origin only. */
const names = (kept: Record<string, string>): ListedNames => ({
  of: (origin) => {
    const name = kept[origin]
    return name === undefined ? undefined : { origin, name, title: 'A package' }
  },
  paired: (name, origin) => name === 'orivon.fixture' && origin === PACKET
})

describe('the origins the build lists', () => {
  it('are those that keep a name under the browser\'s prefix which the build pairs with them', () => {
    expect(isListedOrigin(names({ [PACKET]: 'orivon.fixture' }), PACKET)).toBe(true)
  })

  it('are not an origin whose name the build pairs with another origin, nor one whose name is an ordinary one', () => {
    expect(isListedOrigin(names({ [OTHER]: 'orivon.fixture' }), OTHER)).toBe(false)
    expect(isListedOrigin(names({ [PACKET]: 'Fixture prices' }), PACKET)).toBe(false)
  })

  it('are none while the names are not there yet, or the origin keeps no name, or there is no origin', () => {
    expect(isListedOrigin(undefined, PACKET)).toBe(false)
    expect(isListedOrigin(names({}), PACKET)).toBe(false)
    expect(isListedOrigin(names({ [PACKET]: 'orivon.fixture' }), undefined)).toBe(false)
  })
})

describe('the question of whether an origin is carried', () => {
  it('reads the install subsystem at each question, so the answer follows its publication', () => {
    const context: { integrationInstall: { packageNames: ListedNames } | undefined } = { integrationInstall: undefined }
    const carried = carriedOriginsOf(context)
    expect(carried(PACKET)).toBe(false)
    context.integrationInstall = { packageNames: names({ [PACKET]: 'orivon.fixture' }) }
    expect(carried(PACKET)).toBe(true)
    expect(carried(OTHER)).toBe(false)
    expect(carried(undefined)).toBe(false)
  })
})
