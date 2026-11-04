import { describe, expect, it } from 'vitest'
import { runnerStatusWords, startRefusalWords } from '../runner-status.js'

describe('the status line of the node runner', () => {
  it('says a host that runs is running, and in the background when the person gave it that', () => {
    expect(runnerStatusWords({ state: 'running', condition: undefined, background: false })).toBe('Running')
    expect(runnerStatusWords({ state: 'running', condition: undefined, background: true })).toBe('Running in the background')
  })

  it('says a host on its way up or down, and one that is not there', () => {
    expect(runnerStatusWords({ state: 'starting', condition: { status: 'starting' }, background: false })).toBe('Starting')
    expect(runnerStatusWords({ state: 'sleeping', condition: undefined, background: true })).toBe('Stopping')
    expect(runnerStatusWords({ state: 'idle', condition: undefined, background: false })).toBe('Not running')
  })

  it('puts why before the state when the integration fails or needs the person', () => {
    expect(runnerStatusWords({ state: 'failed', condition: { status: 'failing', reason: 'did not answer 3 times', since: 1, strikes: 3 }, background: true })).toBe('Failing: did not answer 3 times')
    expect(runnerStatusWords({ state: 'idle', condition: { status: 'needs-setup', reason: 'too many integrations run' }, background: false })).toBe('Needs setup: too many integrations run')
  })

  it('says only why for a host Orivon could not start, since that is no setup the person owes', () => {
    expect(runnerStatusWords({ state: 'idle', condition: { status: 'needs-setup', reason: 'Could not start in the background', startFailed: true }, background: true })).toBe('Could not start in the background')
  })
})

describe('the words for a host that did not start', () => {
  it('says each reason the pool gives in a sentence a person can act on, and never the code', () => {
    const reasons = ['private-window', 'at-capacity', 'ending', 'restarting', 'closed', 'failed', 'anything else']
    for (const reason of reasons) {
      const words = startRefusalWords(reason)
      expect(words).toMatch(/^[A-Z][^_]*\.$/)
      expect(words).not.toContain(reason)
    }
    expect(startRefusalWords('private-window')).toBe('It is not allowed in private windows. Allow it from a normal window.')
    expect(startRefusalWords('ending')).toBe(startRefusalWords('restarting'))
  })
})
