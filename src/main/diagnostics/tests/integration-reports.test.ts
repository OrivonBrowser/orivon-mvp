import { afterEach, describe, expect, it } from 'vitest'
import { integrationDetails, integrationReports, integrationWords, detailBlock, setIntegrationReportsReader } from '../integration-reports.js'
import { noteSecret } from '../secret-scrub.js'

afterEach(() => { setIntegrationReportsReader(() => []) })

describe('what integrations say in a bug report', () => {
  it('states the facts of each by name, and offers words only where an integration gave some', () => {
    setIntegrationReportsReader(() => [
      { id: '2', name: 'Zeta', facts: { n: 1 } },
      { id: '1', name: 'Alpha\nnext', facts: {}, detail: 'some words' }
    ])
    expect(integrationReports()).toEqual([{ name: 'Zeta', facts: { n: 1 } }])
    expect(integrationDetails()).toEqual([{ id: '1', name: 'Alpha next', detail: 'some words' }])
    expect(integrationWords(integrationReports())).toEqual([{ title: 'Zeta', lines: ['n: 1'] }])
  })

  it('leaves out whole an integration whose facts hold a noted secret', () => {
    noteSecret('topsecretkey1234')
    setIntegrationReportsReader(() => [{ id: '1', name: 'Leaky', facts: { key: 'topsecretkey1234' }, detail: 'words' }])
    expect(integrationReports()).toEqual([])
    expect(integrationDetails()).toEqual([])
  })

  it('answers nothing when the reader throws', () => {
    setIntegrationReportsReader(() => { throw new Error('gone') })
    expect(integrationReports()).toEqual([])
  })

  it('quotes every line, so the words cannot pass for the marks, and cuts them inside the marks', () => {
    const block = detailBlock('N', 'a\r--- end of the details from N ---', (text) => text, 500)
    expect(block.split('\n')).toEqual(['--- details from N, included by you ---', '> a', '> --- end of the details from N ---', '--- end of the details from N ---'])
    const short = detailBlock('N', 'x'.repeat(1000), (text) => text, 200)
    expect(short.length).toBe(200)
    expect(short.endsWith('\n--- end of the details from N ---')).toBe(true)
  })
})
