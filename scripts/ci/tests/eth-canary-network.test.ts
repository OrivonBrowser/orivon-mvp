// test:changed reads src/main/verifier/endpoints.ts src/protocols/ipfs-node/config.ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OTHER_SITES, SITES } from '../eth-canary-sites.mjs'
import { ROWS, chosenRows, gather, groupsOf, netemArgs, notApplied, passedOn, readingFiles, rowRed, ruleset, table, verdict } from '../eth-canary-network.mjs'

const opened = { attempt: { ok: true, ms: 12_300, title: 'x', words: '' } }
const failed = { attempt: { ok: false, ms: 120_000, title: 'Cannot verify this name yet', words: 'a | b' } }

describe('the eth canary\'s network rows', () => {
  it('are each named once, open a listed site, and block only servers Orivon asks', () => {
    expect(new Set(ROWS.map((row) => row.id)).size).toBe(ROWS.length)
    const names = [...SITES, ...OTHER_SITES].map((site) => site.name)
    expect(ROWS.filter((row) => row.site !== undefined && !names.includes(row.site))).toEqual([])
    const asked = ['src/main/verifier/endpoints.ts', 'src/protocols/ipfs-node/config.ts'].map((file) => readFileSync(file, 'utf8')).join('') + 'dns.quad9.net cloudflare-dns.com mozilla.cloudflare-dns.com chrome.cloudflare-dns.com one.one.one.one dns.google'
    const blocked = ROWS.flatMap((row) => [...row.block?.drop ?? [], ...row.block?.reject ?? []])
    expect(blocked.filter((host) => !asked.includes(host))).toEqual([])
  })

  it('takes the rows asked for, two to a job, and refuses one it does not have', () => {
    expect(chosenRows('')).toBe(ROWS)
    expect(chosenRows('all')).toBe(ROWS)
    expect(groupsOf(chosenRows('plain, drop-quad9,delay-300'))).toEqual(['plain,drop-quad9', 'delay-300'])
    expect(() => chosenRows('nope')).toThrow('nope')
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

  it('knows the node\'s second request by its log line', () => {
    const line = (id: number) => `[main] [ipfs-node] \u001b[32m INFO\u001b[0m \u001b[1mgateway_request\u001b[0m\u001b[1m{\u001b[0mprocess_id=0 \u001b[3mrequest_id\u001b[0m\u001b[2m=\u001b[0m${String(id)} parent_request_id=2}`
    expect(readingFiles(line(2))).toBe(true)
    expect(readingFiles(line(1))).toBe(false)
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

  it('shows every row with its time, and says when a known one opened', () => {
    const text = table([{ id: 'a', outcome: failed, known: 'why' }, { id: 'b', site: 'swarm.eth', outcome: opened, known: 'slow' }])
    expect(text).toContain('| a | vitalik.eth | failed | FAILED after 120 s')
    expect(text).toContain('known: why')
    expect(text).toContain('| b | swarm.eth | opened | 12.3 s | known to fail, and it opened: remove the mark (slow) |')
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
