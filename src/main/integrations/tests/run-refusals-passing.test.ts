import { describe, expect, it } from 'vitest'
import { inUpdate, isPassingRefusal, nodeNotStarted } from '../run-refusals.js'

describe('the refusals that come and go', () => {
  it.each(['node-not-started', 'node-not-stopped', 'provider-silent', 'feed-unreadable', 'bundle-unavailable', 'not-saved'])('%s is passing: it says nothing about what the site carries', (code) => {
    expect(isPassingRefusal(code)).toBe(true)
  })

  it.each(['module-hash', 'module-invalid', 'module-wrong-code', 'file-missing', 'conformance-failed', 'contract-declaration', 'contract-code', 'declared-differently', 'node-unchecked', 'too-large', 'too-many-rows', 'extension-not-added', 'private-window', 'unreadable', 'a-code-nobody-listed'])('%s is lasting, and so is a code the list does not name', (code) => {
    expect(isPassingRefusal(code)).toBe(false)
  })
})

describe('the refusal of a host that did not start', () => {
  it('carries the host\'s reason as its detail and never in its words', () => {
    const refused = nodeNotStarted('Node a', 'the page did not load')
    expect(refused).toEqual({ code: 'node-not-started', words: 'Orivon could not start Node a to test it, so it is not added.', detail: 'the page did not load' })
  })

  it('has no detail when the host gave no reason', () => {
    expect(nodeNotStarted('Node a')).not.toHaveProperty('detail')
    expect(nodeNotStarted('Node a', '')).not.toHaveProperty('detail')
  })

  it('keeps the reason in the words of an update', () => {
    expect(inUpdate(nodeNotStarted('Node a', 'restarting'))).toEqual({ code: 'node-not-started', words: 'Orivon could not start an integration of this site to test it, so nothing of this site was updated.', detail: 'restarting' })
  })
})
