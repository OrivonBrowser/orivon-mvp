// The pattern the report checks of an AI agent's specs share, proved on its own: it names every spelling of a content id and none of the report's own
// words. Nothing here launches Electron.
import { describe, expect, it } from 'vitest'
import { holdsAgentWords } from './agent-leak-words-support.js'

const V1 = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const V0 = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

describe('the words an AI agent\'s report must not hold', () => {
  it.each([
    ['a file the model named', '{"file":"Note.TXT"}'],
    ['a task the person gave', 'Keep the note safe'],
    ['an ipfs address', '"ipfs://anything"'],
    ['a content id of the base32 spelling', `{"id":"${V1}"}`],
    ['a content id of the raw base32 spelling', '{"id":"bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy"}'],
    ['a content id of the base58 spelling, which has no scheme and no bafy', `{"id":"${V0}"}`],
    ['a base58 content id inside other text', `read /${V0}/index.html`]
  ])('finds %s', (_name, text) => {
    expect(holdsAgentWords(text)).toBe(true)
  })

  it.each([
    ['counts by outcome and section', '{"plan":{"accepted":{"write":2}},"read":{"declined":{"ipfs":1}}}'],
    ['a word that begins as a base58 id does but is shorter', `Qm${V0.slice(2, 40)}`],
    ['a word of the right length with a character base58 has none of', `Qm${'0'.repeat(44)}`],
    ['a word of the right length that does not begin with Qm', `Xm${V0.slice(2)}`],
    ['nothing', '']
  ])('leaves %s alone', (_name, text) => {
    expect(holdsAgentWords(text)).toBe(false)
  })

  it('reads the base58 alphabet exactly, even though the other words are matched without regard to case', () => {
    for (const bad of ['0', 'O', 'I', 'l']) expect(holdsAgentWords(`Qm${bad}${V0.slice(3)}`), bad).toBe(false)
    expect(holdsAgentWords(`qm${V0.slice(2)}`)).toBe(false)
  })
})
