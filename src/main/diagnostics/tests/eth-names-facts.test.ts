import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { ethNamesFacts, ethNamesWords } from '../eth-names-facts.js'
import type { EthNamesReading } from '../eth-names-facts.js'
import { reportMarkdown } from '../report-text.js'
import { buildPayload } from '../report-payload.js'
import { FACTS, sources } from './report-fixtures.js'

const DNS = { setting: 'quad9Fallback', answering: 'system' }

describe('ethNamesFacts', () => {
  const eth = ethNamesFacts(FACTS.ethNames, DNS)

  it('states each thing as a number, a flag or a word, under these names only', () => {
    expect(eth).toEqual({
      lightClient: { state: 'failed', failure: 'clock-behind', failedStarts: 2, msToFirstSync: null, olderHeadMinutes: null },
      checkpoint: { source: 'release', ageHours: 25, problem: null, fetchProblem: null },
      clock: { measured: true, secondsBehind: 31 },
      ownServers: { execution: false, consensus: false },
      servers: [{ role: 'execution', place: 2, answered: 3, refused: 0, silent: 1, nameNotFound: 0, unreachable: 0 }],
      secureDns: DNS,
      ipfsNode: { source: 'node', state: 'ready', reason: null, peers: 12 },
      pageLoads: { opened: 1, failedAtName: 2, failedAtContent: 0, last: { at: 'name', code: 'not-synced', ms: 20_004 } }
    })
    expect(buildDiagnostics(FACTS).ethNames.lightClient.state).toBe('failed')
  })

  it('carries no site name, server address or path, whatever it is given', () => {
    const secret = 'https://mine.secret-site.eth/home/ann/key-abc123'
    const hostile = {
      lightClient: { state: secret, failure: secret, failedStarts: secret, msToFirstSync: secret, olderHeadMinutes: secret },
      checkpoint: { source: secret, ageSeconds: secret, problem: secret, fetchProblem: secret, url: secret },
      clockLeadMs: secret,
      ownServers: { execution: secret, consensus: secret },
      servers: [
        { role: secret, place: 1, answered: 1 },
        { role: 'checkpoint', place: secret, answered: secret, refused: secret, silent: 0, nameNotFound: 0, unreachable: 0, url: secret }
      ],
      ipfsNode: { source: secret, state: secret, reason: `the IPFS node's file x is missing from ${secret}`, peers: secret },
      pageLoads: { opened: secret, failedAtName: secret, failedAtContent: secret, last: { at: secret, code: secret, ms: secret, host: secret } },
      extra: secret
    } as unknown as EthNamesReading
    const out = ethNamesFacts(hostile, { setting: secret, answering: secret })
    const text = `${JSON.stringify(out)}\n${ethNamesWords(out).join('\n')}`
    expect(text).not.toMatch(/secret|mine|ann|abc123|https/)
    expect(out.ipfsNode.reason).toBe('files-missing')
  })

  it('says how old the block names are read from is, while a backup beacon server is followed', () => {
    const older = ethNamesFacts({ ...FACTS.ethNames, lightClient: { ...FACTS.ethNames.lightClient, olderHeadMinutes: 7 } }, DNS)
    expect(older.lightClient.olderHeadMinutes).toBe(7)
    expect(ethNamesWords(older)).toContain('Reading names from a block 7 minutes old, through a backup beacon server.')
  })

  it('says nothing of a server the person set', () => {
    const own = ethNamesFacts({ ...FACTS.ethNames, ownServers: { execution: true, consensus: false } }, DNS)
    expect(own.servers).toEqual([])
    expect(ethNamesWords(own)).toContain('The person uses their own Ethereum servers; those are not counted.')
  })

  it('is said in plain words in the copied text and nowhere when the technical details are left out', () => {
    expect(ethNamesWords(eth)).toContain('Clock: 31 s behind the servers.')
    expect(reportMarkdown(buildPayload(sources()))).toContain('## .eth names')
    expect(reportMarkdown(buildPayload(sources({ choices: { ...sources().choices, diagnostics: false } })))).not.toContain('## .eth names')
  })
})
