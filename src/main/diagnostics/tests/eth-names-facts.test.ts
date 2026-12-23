import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { ethNamesFacts, ethNamesWords } from '../eth-names-facts.js'
import type { EthNamesReading } from '../eth-names-facts.js'
import { IPFS_NODE_IDENTITY } from '../../../protocols/ipfs-node/protocol.js'
import { signInReason } from '../../verifier/local-node-controller.js'
import { reportMarkdown } from '../report-text.js'
import { buildPayload } from '../report-payload.js'
import { FACTS, sources } from './report-fixtures.js'

const DNS = { setting: 'quad9Fallback', answering: 'system' }

describe('ethNamesFacts', () => {
  const eth = ethNamesFacts(FACTS.ethNames, DNS)

  it('states each thing as a number, a flag or a word, under these names only', () => {
    expect(eth).toEqual({
      extraRoots: null,
      lightClient: { state: 'failed', failure: 'clock-behind', failedStarts: 2, msToFirstSync: null, olderHeadMinutes: null },
      checkpoint: { source: 'release', ageHours: 25, problem: null, fetchProblem: null },
      clock: { measured: true, secondsBehind: 31 },
      ownServers: { execution: false, consensus: false },
      servers: [{ role: 'execution', place: 2, answered: 3, cut: 0, refused: 0, silent: 1, nameNotFound: 0, unreachable: 0 }],
      secureDns: { ...DNS, forSeconds: null, failedTries: null },
      nodeDns: { ipfs: { lastAnswer: 'system', changes: 3, notPublic: 2, wrongCertificate: 1, resting: true }, swarm: null },
      ipfsNode: { source: 'node', state: 'ready', reason: null, peers: 12, path: 'proxy' },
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
      nodeDns: { ipfs: { lastAnswer: secret, changes: secret, notPublic: secret, wrongCertificate: secret, resting: secret, host: secret }, swarm: { lastAnswer: 'system', address: secret } },
      ipfsNode: { source: secret, state: secret, reason: `the IPFS node's file x is missing from ${secret}`, peers: secret, path: secret },
      pageLoads: { opened: secret, failedAtName: secret, failedAtContent: secret, last: { at: secret, code: secret, ms: secret, host: secret } },
      extra: secret
    } as unknown as EthNamesReading
    const out = ethNamesFacts(hostile, { setting: secret, answering: secret, forSeconds: secret as unknown as number, failedTries: secret as unknown as number })
    const text = `${JSON.stringify(out)}\n${ethNamesWords(out).join('\n')}`
    expect(text).not.toMatch(/secret|mine|ann|abc123|https/)
    expect(out.ipfsNode.reason).toBe('files-missing')
  })

  it('says how old the block names are read from is, while a backup beacon server is followed', () => {
    const older = ethNamesFacts({ ...FACTS.ethNames, lightClient: { ...FACTS.ethNames.lightClient, olderHeadMinutes: 7 } }, DNS)
    expect(older.lightClient.olderHeadMinutes).toBe(7)
    expect(ethNamesWords(older)).toContain('Reading names from a block 7 minutes old, through a backup beacon server.')
  })

  it('says which way the node leaves this computer, and that a proxy asked it for a sign-in', () => {
    expect(ethNamesWords(ethNamesFacts(FACTS.ethNames, DNS))).toContain('IPFS: from node; the node is ready, connecting the way the system\'s proxy settings say, 12 peers.')
    const stopped = ethNamesFacts({ ...FACTS.ethNames, ipfsNode: { source: 'node', state: 'off', reason: signInReason(IPFS_NODE_IDENTITY) } }, DNS)
    expect(stopped.ipfsNode).toMatchObject({ reason: 'proxy-sign-in', path: null })
  })

  it('counts the roots the computer adds, once they were read', () => {
    const counted = ethNamesFacts({ ...FACTS.ethNames, extraRoots: 3 }, DNS)
    expect(counted.extraRoots).toBe(3)
    expect(ethNamesWords(counted)).toContain('Certificate roots this computer\'s store adds to Orivon\'s list: 3.')
  })

  it('says how each node looks names up, and since when the browser answers as it does', () => {
    const words = ethNamesWords(ethNamesFacts(FACTS.ethNames, { ...DNS, forSeconds: 40, failedTries: 1 }))
    expect(words).toContain('Secure DNS: set to quad9Fallback; answering now: system, for 40 s after 1 failed try.')
    expect(words).toContain("IPFS node's DNS: last answered by this computer's DNS, changed 3 times; this computer's answers dropped as wrong: 3 (not a public address: 2, certificate for another name: 1); DNS over HTTPS is resting now.")
    expect(words).toContain("Swarm node's DNS: nothing seen.")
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
