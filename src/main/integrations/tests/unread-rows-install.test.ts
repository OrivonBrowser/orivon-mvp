import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { add, removeIntegration } from '../../../integrations/registry-edit.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { MAX_ROWS } from '../entry-codec.js'
import { RegistryStore } from '../registry-store.js'
import { createIntegrationInstall } from '../integration-install.js'
import type { NodeHosting } from '../node-hosting.js'
import { ORIGIN, createRig, searchDeclaration, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, cryptoDeclaration, installed as installedRow, profile, widgetRows } from './support.js'

// What an install does about a row of installed.json that this build cannot read: it never writes a second row for the id the row holds, and
// never takes back files an earlier install of the site may still run from.
const rigs: Rig[] = []
afterEach(() => {
  setProblemNoter(() => undefined)
  for (const made of rigs.splice(0)) made.dispose()
})

const KEPT = `{ "id": "${ORIGIN}#search",  "origin": "${ORIGIN}", "type": "teleport", "big": 12345678901234567890 }`
const installedPath = (userData: string): string => join(userData, 'integrations', 'installed.json')
const writeInstalled = (userData: string, text: string): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(installedPath(userData), text)
}

describe('an integration whose id a row this build cannot read holds', () => {
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    return made
  }

  it('is refused by the install with words that say so, before anything is asked or written', async () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${KEPT}]}`)
    const made = open(userData)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['unreadable-entry'])
    expect(refusals[0]?.words).toBe('This version of Orivon cannot read the entry it holds for Site search, so it leaves that entry as it is and does not add Site search again. A version of Orivon that can read it may change it. Otherwise set the record aside under Health in the Integrations page, which keeps a copy of it first.')
    expect(made.asked).toEqual([])
    expect(made.integrations.grants.list()).toEqual([])
    expect(readFileSync(installedPath(userData), 'utf8')).toContain(KEPT)
  })

  it('is refused by every other way a row is added, and the row stays', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${KEPT}]}`)
    const made = open(userData)
    expect(made.integrations.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', ORIGIN)))).toEqual({ ok: false, reason: 'duplicate' })
    expect(readFileSync(installedPath(userData), 'utf8')).toContain(KEPT)
  })

  it('does not stop the site from adding an integration under another id', async () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${KEPT.replace('#search', '#other')}]}`)
    const made = open(userData)
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(readFileSync(installedPath(userData), 'utf8')).toContain(KEPT.replace('#search', '#other'))
  })
})

describe('a profile that holds as many rows as Orivon keeps', () => {
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site: { integrations: [searchDeclaration()] } })
    rigs.push(made)
    return made
  }
  const keptRows = (count: number): string => Array.from({ length: count }, (_, index) => `{"id":"https://kept.example#k${String(index)}","origin":"https://kept.example","type":"teleport"}`).join(',')
  const rowsInFile = (userData: string): number => (JSON.parse(readFileSync(installedPath(userData), 'utf8')) as { entries: unknown[] }).entries.length
  /** A profile whose installed.json holds `count` rows this build can read, and `kept` it cannot. */
  const filled = (count: number, kept = 0): string => {
    const userData = profile()
    new RegistryStore(userData, { writable: true, log: () => {} }).save([], widgetRows(count, OTHER_ORIGIN))
    if (kept > 0) writeInstalled(userData, readFileSync(installedPath(userData), 'utf8').replace('"entries":[', `"entries":[${keptRows(kept)}${count > 0 ? ',' : ''}`))
    return userData
  }

  it('refuses an install with words that say so, and a change that would write one more, and loses none', async () => {
    const userData = filled(MAX_ROWS)
    const made = open(userData)
    expect(made.integrations.roomForRows()).toBe(0)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['too-many-rows'])
    expect(made.asked).toEqual([])
    expect(made.integrations.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', ORIGIN)))).toEqual({ ok: false, reason: 'full' })
    expect(rowsInFile(userData)).toBe(MAX_ROWS)
  })

  it('notes the refusal once, however many integrations of the plan the registry has no room for', async () => {
    const codes: Array<string | undefined> = []
    setProblemNoter((problem) => { codes.push(problem.code); return 'note' })
    const made = createRig({ userData: filled(MAX_ROWS), site: { integrations: [searchDeclaration(), searchDeclaration({ id: 'second', name: 'Second search', url: 'https://second.example/?q=%s' })] } })
    rigs.push(made)
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []).toEqual(['too-many-rows', 'too-many-rows'])
    expect(codes).toEqual(['too-many-rows'])
  })

  it('takes the last row there is room for, and reads it back as a row, not as one it cannot read', async () => {
    const userData = filled(MAX_ROWS - 1)
    const made = open(userData)
    expect(made.integrations.roomForRows()).toBe(1)
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(made.integrations.roomForRows()).toBe(0)
    expect(rowsInFile(userData)).toBe(MAX_ROWS)
    const reopened = open(userData)
    expect(reopened.integrations.entries().some((entry) => entry.id === `${ORIGIN}#search`)).toBe(true)
    expect(reopened.integrations.holdsUnreadableId(`${ORIGIN}#search`)).toBe(false)
  })

  it('gives the room back when a row is removed', async () => {
    const userData = filled(MAX_ROWS - 1)
    const made = open(userData)
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(made.integrations.change((rows) => removeIntegration(rows, `${ORIGIN}#search`)).ok).toBe(true)
    expect(made.integrations.roomForRows()).toBe(1)
  })

  it('does not count the rows it cannot read: an install is made beside as many of them as the file holds', async () => {
    const userData = filled(0, MAX_ROWS + 100)
    const made = open(userData)
    expect(made.integrations.roomForRows()).toBe(MAX_ROWS)
    expect((await made.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    expect(rowsInFile(userData)).toBe(MAX_ROWS + 101)
    expect(readFileSync(installedPath(userData), 'utf8')).toContain('"https://kept.example#k99"')
  })

  it('refuses with the same words an install that finds the registry full when it writes, after the question was answered', async () => {
    const userData = filled(MAX_ROWS - 1)
    const made = open(userData)
    made.script.on = (spec) => {
      expect(made.integrations.change((rows) => add(rows, installedRow(cryptoDeclaration('monero'), 'XMR_0_1', OTHER_ORIGIN))).ok).toBe(true)
      return spec.choices?.filter((choice) => choice.on === true || choice.fixed === true).map((choice) => choice.id) ?? []
    }
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(result.outcome).toBe('refused')
    const refusals = result.outcome === 'refused' ? result.refusals : []
    expect(refusals.map((refusal) => refusal.code)).toEqual(['too-many-rows'])
    expect(refusals[0]?.words).toBe('This browser holds as many integrations as Orivon keeps, so it does not add Site search.')
    expect(made.asked).toHaveLength(1)
    expect(made.integrations.entries().some((entry) => entry.id === `${ORIGIN}#search`)).toBe(false)
  })
})

describe('an install that is cancelled after its files were pinned', () => {
  const file = tradeFile()
  const node = { type: 'network-node', id: 'a', name: 'Node a', codes: ['ETH_NET_0_1_READONLY'], entry: 'node.html' } as unknown as Integration
  const files = { 'node.html': '<!doctype html><title>node</title>', 'trade.json': file }
  const site = { integrations: [standardDeclaration(file), node], files }
  const nodes = {
    start: async () => ({
      ok: true as const,
      invokeFor: (): ConformanceInvoke => async (fn) => { throw Object.assign(new Error(fn), { code: fn === 'getLogs' ? 'limit' : 'invalid' }) },
      end: async () => {}
    })
  } as unknown as NodeHosting
  const open = (userData: string): Rig => {
    const made = createRig({ userData, site })
    rigs.push(made)
    return made
  }

  it('leaves the files an earlier install of the site pinned when the record of that install cannot be read', async () => {
    const userData = profile()
    const first = open(userData)
    const earlier = createIntegrationInstall({ ...first.deps, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    expect((await earlier.install({ hintedUrl: ORIGIN, ids: ['trade'] })).outcome).toBe('installed')
    expect(await first.bundles.holdsFiles(ORIGIN)).toBe(true)
    writeInstalled(userData, `{"version":1,"entries":[${KEPT.replace('#search', '#trade')}]}`)
    rmSync(join(userData, 'integrations', 'grants.json'))
    const next = open(userData)
    next.script.press = 0
    const later = createIntegrationInstall({ ...next.deps, nodes, endHost: async () => {}, refuseStarts: () => {}, allowStarts: () => {}, forgetKept: async () => {}, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const })
    expect(await later.install({ hintedUrl: ORIGIN, ids: ['a'] })).toEqual({ outcome: 'cancelled' })
    expect(await next.bundles.holdsFiles(ORIGIN)).toBe(true)
  })
})
