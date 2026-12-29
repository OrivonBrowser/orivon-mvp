import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { blockedWords } from '../blocked-lists.js'
import { buildInstallPlan } from '../install-plan.js'
import { removeIntegration } from '../remove-integration.js'
import type { InstallRunResult } from '../install-runner.js'
import { ORIGIN, createRig, scoreDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { planDeps } from './plan-support.js'
import { LOOPBACK, profile } from './support.js'

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const NEWER_ROWS = JSON.stringify({ version: 2, entries: [{ id: 'https://newer.example#thing', origin: 'https://newer.example', future: true }] })
const NEWER_GRANTS = JSON.stringify({ version: 2, grants: [{ principal: 'integration:https://newer.example#thing', future: true }] })
const pathOf = (userData: string, name: string): string => join(userData, 'integrations', name)
const textOf = (userData: string, name: string): string => readFileSync(pathOf(userData, name), 'utf8')

function profileWith (files: Readonly<Record<string, string>>): string {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(pathOf(userData, name), text)
  return userData
}

const wordsOf = (result: InstallRunResult): string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.words) : []
const codesOf = (result: InstallRunResult): string[] => result.outcome === 'refused' ? result.refusals.map((refusal) => refusal.code) : []

describe('an install while a file of the registry cannot be used', () => {
  it('is refused before the question, with the words of the way out, and installed.json is byte for byte what it was', async () => {
    const userData = profileWith({ 'installed.json': NEWER_ROWS })
    const made = rig({ userData, site: { integrations: [scoreDeclaration()] } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(codesOf(result)).toEqual(['list-unreadable'])
    expect(wordsOf(result)).toEqual([blockedWords(['installed.json'])])
    expect(made.asked).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn)).toEqual([])
    expect(textOf(userData, 'installed.json')).toBe(NEWER_ROWS)
    expect(textOf(userData, 'installed.json.corrupt')).toBe(NEWER_ROWS)
    expect(readdirSync(join(userData, 'integrations')).sort()).toEqual(['installed.json', 'installed.json.corrupt'])
  })

  it('is refused the same way when it is grants.json that a newer version wrote, and that file is left as it is', async () => {
    const userData = profileWith({ 'grants.json': NEWER_GRANTS })
    const made = rig({ userData, site: { integrations: [scoreDeclaration()] } })
    const result = await made.runner.install({ hintedUrl: ORIGIN })
    expect(wordsOf(result)).toEqual([blockedWords(['grants.json'])])
    expect(made.asked).toEqual([])
    expect(textOf(userData, 'grants.json')).toBe(NEWER_GRANTS)
    expect(existsSync(pathOf(userData, 'installed.json'))).toBe(false)
    expect(made.integrations.grants.list()).toEqual([])
  })

  it('goes through once the file is moved out of the profile folder and Orivon starts again', async () => {
    const userData = profileWith({ 'installed.json': NEWER_ROWS })
    const stuck = rig({ userData, site: { integrations: [scoreDeclaration()] } })
    expect(codesOf(await stuck.runner.install({ hintedUrl: ORIGIN }))).toEqual(['list-unreadable'])
    rmSync(pathOf(userData, 'installed.json'))
    const mended = rig({ userData, site: { integrations: [scoreDeclaration()] } })
    expect((await mended.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
  })
})

describe('a removal while grants.json cannot be used', () => {
  it('is refused before the host ends or any code grant is forgotten, and the row stays', async () => {
    const userData = profile()
    const first = rig({ userData, site: { integrations: [scoreDeclaration()] } })
    expect((await first.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('installed')
    const rows = textOf(userData, 'installed.json')
    writeFileSync(pathOf(userData, 'grants.json'), NEWER_GRANTS)
    const made = rig({ userData, site: { integrations: [scoreDeclaration()] } })
    const steps: string[] = []
    const gone = await removeIntegration({ integrations: made.integrations, bundles: made.bundles, registry: made.registry, use: { ...made.use, forgetPrincipal: () => { steps.push('forget') } }, broker: made.broker, endHost: async () => { steps.push('end') }, forgetKept: async () => { steps.push('kept') }, forgetFiles: async () => {}, forgetWallet: () => 'forgotten' as const, refuseStarts: () => {}, allowStarts: () => {} }, `${ORIGIN}#score`)
    expect(gone).toEqual({ ok: false, reason: 'list-unreadable', words: blockedWords(['grants.json']) })
    expect(steps).toEqual([])
    expect(made.integrations.entries().filter((entry) => !entry.builtIn).map((entry) => entry.id)).toEqual([`${ORIGIN}#score`])
    expect(textOf(userData, 'installed.json')).toBe(rows)
    expect(textOf(userData, 'grants.json')).toBe(NEWER_GRANTS)
  })
})

describe('a plan while a file of the registry cannot be used', () => {
  const unread = { kind: 'unread', reason: 'no resolver handles site.example' } as const
  const blockedPlan = (read: Parameters<typeof planDeps>[0]) => {
    const { deps, reads } = planDeps(read)
    const noted: string[] = []
    const blocked = { ...deps, integrations: { ...deps.integrations, blockedFiles: () => ['installed.json' as const], noteBlocked: () => { noted.push('noted'); return undefined } } }
    return { blocked, reads, noted }
  }

  it('is refused as list-unreadable before the site is read, so a site the held-back packages read is told the file is the cause', async () => {
    const { blocked, reads, noted } = blockedPlan(unread)
    const result = await buildInstallPlan(blocked, { hintedUrl: ORIGIN })
    expect(result.ok ? undefined : [result.refusal.code, result.refusal.words]).toEqual(['list-unreadable', blockedWords(['installed.json'])])
    expect(reads).toEqual([])
    expect(noted).toEqual(['noted'])
  })

  it('still says a site that cannot be read cannot be read when its origin is never written, as a loopback page', async () => {
    const { blocked, reads, noted } = blockedPlan(unread)
    const result = await buildInstallPlan(blocked, { hintedUrl: LOOPBACK })
    expect(result.ok ? undefined : result.refusal.code).toBe('unreadable')
    expect(reads).toEqual([LOOPBACK])
    expect(noted).toEqual([])
  })
})
