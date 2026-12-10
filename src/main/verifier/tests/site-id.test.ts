import { describe, expect, it } from 'vitest'
import { siteIdOfPrincipal } from '../site-id.js'

const SALT = 'ab'.repeat(32)
const GARDEN = 'https://garden.example'

describe('the id the calls made for a site carry', () => {
  // Vectors made once from the construction an earlier version scoped a site's names by: every feed the earlier version kept is carried under these ids, so a change here would strand them.
  it('is the same for a principal and a salt, as the earlier version made it', () => {
    expect(siteIdOfPrincipal(SALT, GARDEN)).toBe('F1BAsHDh5X94gCz07FF21lHbxqZ4Ja70iMBTjlCRi5g')
    expect(siteIdOfPrincipal(SALT, 'https://shop.example')).toBe('C56XvqkLALvU8fjNxRok7m8bjsJzEFPjEseOdgNQL7Y')
    expect(siteIdOfPrincipal('cd'.repeat(32), GARDEN)).toBe('4uKAC9q-BIxogrpmsOwZOrsVC0TpWEQtc1jXwiRg3kg')
    expect(siteIdOfPrincipal(SALT, GARDEN)).toBe(siteIdOfPrincipal(SALT, GARDEN))
  })

  it('is another for another principal and another for another salt, and names neither', () => {
    const id = siteIdOfPrincipal(SALT, GARDEN)
    expect(id).not.toBe(siteIdOfPrincipal(SALT, 'https://shop.example'))
    expect(id).not.toBe(siteIdOfPrincipal('cd'.repeat(32), GARDEN))
    expect(id).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(id).not.toContain('garden')
    expect(id).not.toContain(SALT)
  })
})
