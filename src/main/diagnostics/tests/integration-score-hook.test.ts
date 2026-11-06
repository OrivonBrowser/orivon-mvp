import { afterEach, describe, expect, it } from 'vitest'
import { integrationScoreReadings, setIntegrationScoreReader } from '../integration-score-hook.js'

afterEach(() => { setIntegrationScoreReader(() => []) })

describe('reading the integrations\' verdicts before the integrations folder has filled the hook, or in a unit test', () => {
  it('finds none', () => {
    expect(integrationScoreReadings()).toEqual([])
  })
})

describe('reading the integrations\' verdicts once the hook is filled', () => {
  it('gives what the reader says, as it is now', () => {
    let outcome = 'asking'
    setIntegrationScoreReader(() => [{ row: 'installed', type: 'catalogue', filedBy: 'declaration', outcome }])
    expect(integrationScoreReadings()[0]?.outcome).toBe('asking')
    outcome = 'no-score'
    expect(integrationScoreReadings()[0]?.outcome).toBe('no-score')
  })

  it('never throws into the report that asked, which is still a report without it', () => {
    setIntegrationScoreReader(() => { throw new Error('the registry is gone') })
    expect(integrationScoreReadings()).toEqual([])
  })
})
