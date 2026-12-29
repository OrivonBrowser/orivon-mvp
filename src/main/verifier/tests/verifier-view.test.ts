import { describe, expect, it } from 'vitest'
import { hostConditionWords } from '../verifier-view.js'

describe('hostConditionWords', () => {
  it('says the verifier has not loaded a name in the tab yet while the host is up, with no word of any light client', () => {
    expect(hostConditionWords(undefined)).toBe('The verifier has not loaded it in this tab yet.')
  })

  it('says the verifier is not running, and why, while the host is down', () => {
    expect(hostConditionWords('it exited with code 1')).toBe('The verifier is not running: it exited with code 1.')
  })
})
