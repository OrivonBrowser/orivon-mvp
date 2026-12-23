// test:changed reads src/packages/helios/e2e/e2e-eth-live.test.ts
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ROWS, chosenRows, groupsOf } from '../eth-canary-network.mjs'
import { INTERRUPTED_LIMIT_MS, SLEEP_ROWS, browserPids, deadRules, fallsAsleep, flowsOf, sleptAttempt } from '../eth-canary-sleep.mjs'

const shown = (ms: number) => ({ ok: true, ms, title: 'x', words: '' })
const said = { connections: 3, dropped: 4 }

describe('the sleep rows', () => {
  it('leave the long ones to be asked for by name, each alone in its job', () => {
    expect(chosenRows('').map((row) => row.id)).toEqual(ROWS.filter((row) => row.onDemand !== true).map((row) => row.id))
    expect(chosenRows('all').map((row) => row.id)).not.toContain('sleep-5h')
    expect(groupsOf(chosenRows('plain,sleep-40m,sleep-5h,drop-quad9'))).toEqual(['plain,drop-quad9', 'sleep-40m', 'sleep-5h'])
    expect(SLEEP_ROWS.filter((row) => row.sleep.forS > 600 && row.onDemand !== true)).toEqual([])
  })

  it('fall asleep at the line the spec writes', () => {
    const spec = readFileSync('src/packages/helios/e2e/e2e-eth-live.test.ts', 'utf8')
    expect(spec).toContain('ready to sleep')
    expect(fallsAsleep({ forS: 1 }, '[eth live] ready to sleep')).toBe(true)
    expect(fallsAsleep({ forS: 1 }, '[eth live] vitalik.eth: the page\'s files are being asked for')).toBe(false)
    expect(fallsAsleep({ forS: 1, duringLoad: true }, '[eth live] vitalik.eth: the page\'s files are being asked for')).toBe(true)
  })

  it('stop the browser and what it started, never the test that drives it', () => {
    const electron = '/r/node_modules/electron/dist/electron'
    expect(browserPids([
      { pid: 10, ppid: 1, command: 'node run-headless.mjs npx vitest' },
      { pid: 11, ppid: 10, command: `${electron} --inspect=0 .` },
      { pid: 12, ppid: 11, command: `${electron} --type=utility` },
      { pid: 13, ppid: 12, command: '/r/resources/ipfs-node/node' },
      { pid: 14, ppid: 10, command: 'Xvfb :99' }
    ])).toEqual([11, 12, 13])
  })

  it('kill every connection from before, both ways', () => {
    const flows = flowsOf('tcp      6 431999 ESTABLISHED src=10.213.0.2 dst=192.0.2.1 sport=40000 dport=443 src=192.0.2.1 dst=10.1.0.4 sport=443 dport=40000 [ASSURED] mark=0 use=1\nudp      17 29 src=10.213.0.2 dst=192.0.2.2 sport=50000 dport=4001 [UNREPLIED] src=192.0.2.2 dst=10.1.0.4 sport=4001 dport=50000\nconntrack v1.4.8: 2 flow entries have been shown.\n')
    expect(flows.map((flow: { proto: string, sport: number, address: string, dport: number }) => `${flow.proto} ${flow.sport} ${flow.address}:${flow.dport}`)).toEqual(['tcp 40000 192.0.2.1:443', 'udp 50000 192.0.2.2:4001'])
    const rules = deadRules(flows, 'veth-eth')
    expect(rules).toContain('iifname "veth-eth" ip daddr . tcp sport . tcp dport { 192.0.2.1 . 40000 . 443 } counter drop')
    expect(rules).toContain('oifname "veth-eth" ip saddr . udp dport . udp sport { 192.0.2.2 . 50000 . 4001 } counter drop')
  })

  it('open only when what was asked for after waking was readable in time, however long its files took', () => {
    const result = (second: object, reload: object) => ({ sites: [], sleep: { first: shown(10_000), second, reload } })
    expect(sleptAttempt(result(shown(20_000), shown(1_000)), { forS: 1 }, said).attempt).toMatchObject({ ok: true })
    const slow = sleptAttempt(result(shown(31_000), shown(1_000)), { forS: 1 }, said)
    expect(slow.attempt).toMatchObject({ ok: false })
    expect(slow.note).toContain('over the 30.0 s allowed')
    const filling = { ...shown(90_000), steps: { readableMs: 9_000 } }
    expect(sleptAttempt(result(filling, shown(1_000)), { forS: 1 }, said).attempt).toMatchObject({ ok: true })
    expect(sleptAttempt(result(shown(2_000), { ok: false, ms: 120_000, title: 'Cannot verify this name yet', words: '' }), { forS: 1 }, said).attempt).toMatchObject({ ok: false, title: 'Cannot verify this name yet' })
    const interrupted = { sites: [], sleep: { first: shown(INTERRUPTED_LIMIT_MS + 1), second: shown(2_000) } }
    expect(sleptAttempt(interrupted, { forS: 1, duringLoad: true }, said).attempt).toMatchObject({ ok: false })
    expect(sleptAttempt({ sites: [{ attempts: [{ ok: false }] }] }, { forS: 1 }, said).note).toContain('did not open')
  })
})
