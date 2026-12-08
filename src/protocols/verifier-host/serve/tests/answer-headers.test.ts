// The headers of a response made from a row's answer: the core's own are never replaced, and the answer's policy is sent beside the core's.
import { describe, expect, it } from 'vitest'
import { entityTagOf, withAnswerHeaders } from '../answer-headers.js'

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

describe('entityTagOf', () => {
  const ROW = 'p0123456789ab'

  it('is the root alone for a page no row served', () => {
    expect(entityTagOf('bafyroot', undefined, {})).toBe('"bafyroot"')
  })

  it('names the row, the root and the version the row answered: one identity at two versions gives two tags, and one version gives one', () => {
    const first = entityTagOf('cid:feed', ROW, { version: 'update-1' })
    expect(first).toBe(`"${ROW}/cid:feed@update-1"`)
    expect(entityTagOf('cid:feed', ROW, { version: 'update-2' })).not.toBe(first)
    expect(entityTagOf('cid:feed', ROW, { version: 'update-1' })).toBe(first)
  })

  it('names the mount when the row answered no version: the same identity across two mounts gives two tags, so a later mount is never answered 304 from an earlier one', () => {
    const one = {}
    const other = {}
    const first = entityTagOf('cid:feed', ROW, one)
    expect(entityTagOf('cid:feed', ROW, one)).toBe(first)
    expect(entityTagOf('cid:feed', ROW, other)).not.toBe(first)
    expect(first).toMatch(new RegExp(`^"${ROW}/cid:feed#[A-Za-z0-9_-]{16,}"$`))
  })

  it('does not take a version for a mount token: a row that answers the mount\'s own tag as its version is still told apart', () => {
    const mount = {}
    const token = /#([A-Za-z0-9_-]+)"$/.exec(entityTagOf('cid:feed', ROW, mount))?.[1] ?? ''
    expect(token).not.toBe('')
    expect(entityTagOf('cid:feed', ROW, { version: token })).not.toBe(entityTagOf('cid:feed', ROW, mount))
  })
})
