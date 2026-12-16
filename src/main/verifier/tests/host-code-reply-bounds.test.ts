// A failure of a read for a principal's code echoes words a page chose (the path) or a source sent, and main refuses a whole reply
// whose reason is longer than a source message may be: the host clips every reason where it makes one.

import { describe, expect, it } from 'vitest'
import { ResolutionError, SourceOffered } from '../../../protocols/resolution/records.js'
import { codeFailure } from '../../../protocols/verifier-host/code-reads.js'
import { MAX_SOURCE_MESSAGE } from '../../../protocols/verifier-host/protocol.js'
import { isHostReplyValue } from '../host-messages.js'

const LONG = 'é'.repeat(300)

describe('a code read\'s failure, however long its words', () => {
  it.each([
    ['a missing path that echoes the path the page chose', new ResolutionError('not-found', `${encodeURIComponent(LONG)} is not in this site`)],
    ['a failed proof with a long message', new ResolutionError('unverifiable', 'x'.repeat(5000))],
    ['a row\'s offer, which is an unavailable failure', new SourceOffered('ipfs-node', 'z'.repeat(5000))],
    ['a plain fault', new Error('y'.repeat(5000))]
  ])('answers %s with a reply main accepts', (_name, error) => {
    const reply = codeFailure(error)
    expect(isHostReplyValue('record-fetch', reply)).toBe(true)
    expect(reply.ok ? 0 : reply.reason.length).toBeLessThanOrEqual(MAX_SOURCE_MESSAGE)
  })
})
