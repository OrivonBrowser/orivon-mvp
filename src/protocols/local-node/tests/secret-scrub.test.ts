import { describe, expect, it } from 'vitest'
import { SCRUBBED, scrubbedOf } from '../secret-scrub.js'

const SECRET = 'ab'.repeat(24)

describe('taking a node\'s secret out of what its page says', () => {
  it('replaces every place the secret stands in a text, whatever surrounds it', () => {
    const scrub = scrubbedOf(SECRET)
    expect(scrub(`argv: --password=${SECRET} --config=/data/node.yaml`)).toBe(`argv: --password=${SCRUBBED} --config=/data/node.yaml`)
    expect(scrub(`${SECRET}${SECRET} and ${SECRET}`)).toBe(`${SCRUBBED}${SCRUBBED} and ${SCRUBBED}`)
  })

  it('returns a text with none of it as it came, and every text when there is no secret', () => {
    expect(scrubbedOf(SECRET)('the node is ready')).toBe('the node is ready')
    for (const none of [undefined, '']) expect(scrubbedOf(none)(`--password=${SECRET}`)).toBe(`--password=${SECRET}`)
  })

  it('never leaves the secret in what it returns, and never writes it into the word that replaces it', () => {
    expect(SCRUBBED).not.toContain(SECRET)
    expect(scrubbedOf(SECRET)(SECRET)).not.toContain(SECRET)
  })
})
