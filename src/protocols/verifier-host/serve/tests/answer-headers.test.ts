// The headers of a response made from a row's answer: the core's own are never replaced, and the answer's policy is sent beside the core's.
import { describe, expect, it } from 'vitest'
import { withAnswerHeaders } from '../answer-headers.js'

describe('withAnswerHeaders', () => {
  it('adds what the answer carried where the core sets nothing of that name, and never replaces the core\'s', () => {
    const core = { 'content-type': 'text/html', 'cache-control': 'no-cache', 'content-security-policy': 'treat-as-public-address' }
    expect(withAnswerHeaders(core, { headers: { 'content-language': 'it', 'cache-control': 'public', 'content-type': 'x/y' } })).toEqual({ ...core, 'content-language': 'it' })
  })

  it('sends the answer\'s policy beside the core\'s, in one header', () => {
    expect(withAnswerHeaders({ 'content-security-policy': 'a' }, { headers: { 'content-security-policy': "default-src 'none'" } })['content-security-policy']).toBe("a, default-src 'none'")
    expect(withAnswerHeaders({ 'content-security-policy': 'a' }, {})).toEqual({ 'content-security-policy': 'a' })
  })
})
