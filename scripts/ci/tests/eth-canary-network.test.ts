// test:changed reads src/packages/helios/integration/endpoints.ts src/packages/ipfs/node/config.ts src/packages/helios/e2e/e2e-eth-live.test.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FILTERED, FILTER_ADDRESS, filteredAnswer, question } from '../eth-canary-filter.mjs'
import { hostsIn } from '../eth-canary-ipv6.mjs'
import { OTHER_SITES, SITES } from '../eth-canary-sites.mjs'
import { ASKED_FILES, ROWS, blockAges, chosenRows, gather, groupsOf, netemArgs, notApplied, passedOn, readingFiles, rowRed, ruleset, table, verdict } from '../eth-canary-network.mjs'

const opened = { attempt: { ok: true, ms: 12_300, title: 'x', words: '' } }
const failed = { attempt: { ok: false, ms: 120_000, title: 'Cannot verify this name yet', words: 'a | b' } }

describe('the eth canary\'s network rows', () => {
  it('are each named once, open a listed site, and block only servers Orivon asks', () => {
    expect(new Set(ROWS.map((row) => row.id)).size).toBe(ROWS.length)
    const names = [...SITES, ...OTHER_SITES].map((site) => site.name)
    expect(ROWS.filter((row) => row.site !== undefined && !names.includes(row.site))).toEqual([])
    const asked = ASKED_FILES.map((file) => readFileSync(file, 'utf8')).join('') + 'dns.quad9.net cloudflare-dns.com mozilla.cloudflare-dns.com chrome.cloudflare-dns.com one.one.one.one dns.google'
    const blocked = ROWS.flatMap((row) => [...row.block?.drop ?? [], ...row.block?.reject ?? []])
    expect(blocked.filter((host) => !asked.includes(host))).toEqual([])
  })

  it('knows by name the servers of the light client, of the name lookups and of the IPFS node, so that a frozen or translated one is told', () => {
    const known = hostsIn(ASKED_FILES.map((file) => readFileSync(file, 'utf8')))
    expect(known).toEqual(expect.arrayContaining(['ethereum-beacon-api.publicnode.com', 'lodestar-mainnet.chainsafe.io', 'cloudflare-dns.com', 'delegated-ipfs.dev']))
  })

  it('takes the rows asked for, two to a job, and refuses one it does not have', () => {
    const nightly = ROWS.filter((row) => row.onDemand !== true).map((row) => row.id)
    expect(chosenRows('').map((row) => row.id)).toEqual(nightly)
    expect(nightly).not.toContain('mem-3g')
    expect(chosenRows('all')).toHaveLength(nightly.length)
    expect(groupsOf(chosenRows('plain, drop-quad9,delay-300'))).toEqual(['plain,drop-quad9', 'delay-300'])
    expect(() => chosenRows('nope')).toThrow('nope')
    expect(groupsOf(chosenRows('plain', 3))).toEqual(['plain', 'plain.2', 'plain.3'])
    expect(groupsOf(chosenRows('plain,delay-300', 2))).toEqual(['plain,delay-300', 'plain.2,delay-300.2'])
    expect(chosenRows('plain.2')[0]?.run).toBe(2)
    expect(() => chosenRows('plain', 0)).toThrow('repeat')
  })

  it('adds the delay one way, and loses and narrows both ways', () => {
    expect(netemArgs({ delayMs: 300 })).toEqual({ up: ['delay', '300ms', 'limit', '10000'], down: [] })
    expect(netemArgs({ delayMs: 600, lossPct: 2 }).down).toEqual(['loss', '2%', 'limit', '10000'])
    expect(netemArgs({ rateKbit: 512 })).toEqual({ up: ['rate', '512kbit', 'limit', '100'], down: ['rate', '512kbit', 'limit', '100'] })
  })

  it('blocks only what is forwarded from the namespace', () => {
    const rules = ruleset({ drop: ['192.0.2.1'], reject: ['192.0.2.2'], udp: true, resolver: '192.0.2.53' })
    expect(rules).toContain('hook forward')
    expect(rules).toContain('iifname "veth-eth" ip daddr { 192.0.2.1 } counter drop')
    expect(rules).toContain('reject with tcp reset')
    expect(rules).toContain('ip daddr 192.0.2.53 udp dport 53 accept')
    expect(rules.split('\n').filter((line) => /drop$|reject with/.test(line) && !line.includes('veth-eth'))).toEqual([])
  })

  it('passes on inside only what the load needs', () => {
    expect(passedOn({ PATH: '/bin', ORIVON_X: '1', GITHUB_TOKEN: 'no', CI: 'true', LANG: undefined })).toEqual(['PATH=/bin', 'ORIVON_X=1', 'CI=true'])
  })

  it('knows the spec\'s line for the page\'s first file', () => {
    expect(readFileSync('src/packages/helios/e2e/e2e-eth-live.test.ts', 'utf8')).toContain("the page's files are being asked for")
    expect(readingFiles('[eth live] vitalik.eth: the page\'s files are being asked for')).toBe(true)
    expect(readingFiles('[main] [verifier] light client synced')).toBe(false)
  })

  it('reads how old the blocks were', () => {
    expect(blockAges({ log: ['x the newest block the servers gave is 362 seconds old, though'], state: 'Following the chain: block 1, produced just now.' })).toBe('refused a block 362 s old; head produced just now')
    expect(blockAges({ log: ['newest block the servers gave is 120 seconds old', 'newest block the servers gave is 168 seconds old'] })).toBe('refused blocks 120 s and 168 s old')
    expect(blockAges({})).toBe('')
  })

  it('says a block that did not take, never a pass', () => {
    const reached = { control: 'connected', controlMs: 20, blocked: [{ address: '192.0.2.1', got: 'timed out' }] }
    expect(notApplied({ id: 'x', block: { drop: ['a'] } }, reached)).toBeUndefined()
    expect(notApplied({ id: 'x' }, { ...reached, blocked: [{ address: '192.0.2.1', got: 'connected' }] })).toContain('192.0.2.1')
    expect(notApplied({ id: 'x' }, { ...reached, blocked: [{ address: '192.0.2.1', got: 'timed out', refused: true }] })).toContain('192.0.2.1')
    expect(notApplied({ id: 'x' }, { ...reached, control: 'timed out' })).toContain('could not be reached')
    expect(notApplied({ id: 'x', netem: { delayMs: 300 } }, reached)).toContain('300 ms')
    expect(notApplied({ id: 'x', block: { udp: true } }, { ...reached, udpOther: 'answered', udpResolver: 'answered' })).toContain('UDP')
    expect(verdict({ ...opened, notApplied: 'no' })).toBe('not applied')
  })

  it('is red for a row that should have opened or could not be tried, and not for one known to fail', () => {
    expect(rowRed({ id: 'x' }, failed)).toBe(true)
    expect(rowRed({ id: 'x', known: 'why' }, failed)).toBe(false)
    expect(rowRed({ id: 'x', known: 'why' }, { notApplied: 'no' })).toBe(true)
    expect(rowRed({ id: 'x', known: 'why' }, { error: 'no result' })).toBe(true)
    expect(rowRed({ id: 'x' }, opened)).toBe(false)
  })

  it('shows when a page was readable and when whole, and keeps a known mark that opened once', () => {
    const files = { asked: 3, arrived: 2, arrivedBytes: 1_200_000, neededBytes: 3_400_000, unsized: 0, missing: ['https://vitalik.eth/a.png'] }
    const slow = { attempt: { ...failed.attempt, steps: { readableMs: 30_000 }, files }, linkBytes: 9_000_000 }
    const text = table([{ id: 'a', outcome: slow, known: 'why' }, { id: 'b', site: 'swarm.eth', outcome: opened, known: 'slow' }])
    expect(text).toContain('| a | vitalik.eth | failed | 30.0 s | not in 120 s | 2/3 files, 1.20 of 3.40 MB; link carried 9.00 MB |')
    expect(text).toContain('missing: https://vitalik.eth/a.png')
    expect(text).toContain('| b | swarm.eth | opened | never | 12.3 s | - | known to fail, and it opened this time: the mark stays')
    expect(text).not.toContain('| Opened |')
  })

  it('adds up the repeats of a row', () => {
    expect(table([{ id: 'a', run: 1, outcome: opened }, { id: 'a', run: 2, outcome: failed }])).toContain('| a | 1/2 | never, never | 12.3 s, not in 120 s |')
  })

  it('gathers every job\'s rows in the list\'s order', () => {
    const folder = mkdtempSync(join(tmpdir(), 'rows-'))
    try {
      for (const [job, id] of [['one', 'delay-300'], ['two', 'plain']]) {
        mkdirSync(join(folder, job as string))
        writeFileSync(join(folder, job as string, 'rows.json'), JSON.stringify([{ id, outcome: opened }]))
      }
      expect(gather(folder).map((entry: { id: string }) => entry.id)).toEqual(['plain', 'delay-300'])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })
})

describe('the filtering provider', () => {
  /** One question, as a resolver sends it: id 7, recursion wanted. */
  const query = (name: string, type: number): Buffer => Buffer.concat([
    Buffer.from([0, 7, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]),
    ...name.split('.').map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])),
    Buffer.from([0, 0, type, 0, 1])
  ])

  it('answers its names with its own server or this computer, and no other type', () => {
    for (const [name, address] of Object.entries(FILTERED)) {
      const answer = filteredAnswer(query(name, 1))
      expect(answer?.readUInt16BE(0)).toBe(7)
      expect(answer?.readUInt16BE(6)).toBe(1)
      expect(answer?.subarray(-4).join('.')).toBe(address)
    }
    expect(Object.values(FILTERED)).toContain(FILTER_ADDRESS)
    expect(filteredAnswer(query('delegated-ipfs.dev', 28))?.readUInt16BE(6)).toBe(0)
  })

  it('passes on every other name, and what is not one plain question', () => {
    expect(filteredAnswer(query('dns.google', 1))).toBeUndefined()
    expect(question(query('Trustless-Gateway.link', 1))?.name).toBe('trustless-gateway.link')
    expect(question(Buffer.alloc(5))).toBeUndefined()
  })

  it('says a name does not exist when that is what the provider answers', () => {
    const answer = filteredAnswer(query('gone.example', 1), { 'gone.example': null })
    expect(answer?.readUInt16BE(2)).toBe(0x8183)
    expect(answer?.readUInt16BE(6)).toBe(0)
  })

  it('has its rows: alone, on a slow line, with Quad9 blocked, and with every other kind of blocking', () => {
    expect(ROWS.filter((row) => row.filtered !== undefined).map((row) => row.id)).toEqual(['filtered-dns', 'filtered-dns-slow', 'filtered-dns-quad9', 'nxdomain-first-beacon', 'strict-dns-first', 'strict-all'])
  })
})
