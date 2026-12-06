import { describe, expect, it } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { packageFacts } from '../detail-deps.js'
import { createPackageNames } from '../package-names.js'

const PACKET = 'https://swarm.orivon.eth'
const SITE = 'https://swarm.example'

/** A context whose install holds only the names this test keeps, as far as the package facts read it. */
const contextOf = (names: ReturnType<typeof createPackageNames> | undefined): SubsystemContext =>
  ({ integrationInstall: names === undefined ? undefined : { packageNames: names } }) as unknown as SubsystemContext

describe('which packages the package facts say the build carries', () => {
  const names = createPackageNames({ userData: undefined, paired: (name, origin) => name === 'orivon.swarm' && origin === PACKET })
  names.keep({ origin: PACKET, name: 'orivon.swarm', title: 'Swarm' }, () => true)
  names.keep({ origin: SITE, name: 'orivon.swarm', title: 'Swarm' }, () => true)

  it('says so for the origin the build\'s list pairs with its name, and for no other origin', () => {
    const { carried } = packageFacts(contextOf(names))
    expect(carried?.(PACKET)).toBe(true)
    expect(carried?.(SITE)).toBe(false)
    expect(carried?.('https://nobody.example')).toBe(false)
  })

  it('says no while the install is not published, and a later ask sees it once it is', () => {
    const context = contextOf(undefined)
    const { carried } = packageFacts(context)
    expect(carried?.(PACKET)).toBe(false)
    ;(context as { integrationInstall?: unknown }).integrationInstall = { packageNames: names }
    expect(carried?.(PACKET)).toBe(true)
  })
})

describe('which packages the package facts say the build\'s list pairs with an origin', () => {
  const listed = [{ name: 'orivon.swarm', origin: PACKET, title: 'Swarm' }]

  it('are the list\'s, read at each ask, whether or not their origin holds anything', () => {
    const names = createPackageNames({ userData: undefined, listed: () => listed })
    expect(packageFacts(contextOf(names)).listed?.()).toEqual(listed)
    expect(names.list()).toEqual([])
  })

  it('are none while the install is not published, and a later ask sees them once it is', () => {
    const context = contextOf(undefined)
    const facts = packageFacts(context)
    expect(facts.listed?.()).toEqual([])
    ;(context as { integrationInstall?: unknown }).integrationInstall = { packageNames: createPackageNames({ userData: undefined, listed: () => listed }) }
    expect(facts.listed?.()).toEqual(listed)
  })
})
