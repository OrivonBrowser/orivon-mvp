import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { GrantStoreError } from '../grant-store.js'
import { createIntegrationsService } from '../integrations-service.js'
import { copyRowsAside } from '../kept-rows.js'
import { setAsideKept } from '../kept-set-aside.js'
import type { KeptSetAsideDeps } from '../kept-set-aside.js'
import { createReleasesOwed } from '../releases-owed.js'
import { ORIGIN, OTHER_ORIGIN, profile } from './support.js'

// What a set-aside of a row and a record does when a step after the rows are written fails: nothing the person was told is set aside is put back after it was written, and when
// the rows cannot be put back the person is told what stays set aside.
afterEach(() => { setProblemNoter(() => undefined) })

const dirOf = (userData: string): string => join(userData, 'integrations')
const installedPath = (userData: string): string => join(dirOf(userData), 'installed.json')
const grantsPath = (userData: string): string => join(dirOf(userData), 'grants.json')
const row = `{"id":"${ORIGIN}#lib","origin":"${ORIGIN}","type":"teleport"}`
const record = `{"principal":"integration:${ORIGIN}#g","origin":"${ORIGIN}","declarationId":"g","type":"teleport"}`

function opened (log: (message: string) => void = () => {}) {
  const userData = profile()
  mkdirSync(dirOf(userData), { recursive: true })
  writeFileSync(installedPath(userData), `{"version":1,"entries":[${row}]}`)
  writeFileSync(grantsPath(userData), `{"version":1,"grants":[${record}]}`)
  return { userData, service: createIntegrationsService({ userData, privateSession: false, log }) }
}

describe('the copy of installed.json a set-aside makes', () => {
  it('is taken away without a throw when the disk refuses to remove it', () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-rows-copy-'))
    const path = join(folder, 'installed.json')
    writeFileSync(path, '{"version":1,"entries":[]}')
    const copied = copyRowsAside(path, 5)
    const copyPath = join(folder, copied.copy)
    rmSync(copyPath)
    mkdirSync(copyPath)
    writeFileSync(join(copyPath, 'held'), 'a name the disk will not remove as a file')
    expect(() => { copied.remove() }).not.toThrow()
  })
})

describe('a set-aside of a row and a record whose last step fails', () => {
  it('does not put the rows back for a failure after the records were written', () => {
    const { userData, service } = opened((message) => { if (message.includes('] set aside ')) throw new Error('the log failed') })
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true, records: 2 })
    expect(readFileSync(installedPath(userData), 'utf8')).not.toContain('teleport')
    expect(readFileSync(grantsPath(userData), 'utf8')).not.toContain('teleport')
    expect(service.keptSites()).toEqual([])
  })

  it.skipIf(process.getuid?.() === 0)('says the rows stay set aside, with their copy, when the records cannot be written and the rows cannot be put back', () => {
    const { userData, service } = opened()
    const spy = vi.spyOn(service.grants, 'setAsideKept').mockImplementation((_origin, _at, beforeWrite) => {
      beforeWrite?.()
      chmodSync(dirOf(userData), 0o500)
      throw new GrantStoreError('grants.json could not be written')
    })
    const heard = vi.fn()
    service.onChange(heard)
    try {
      const result = service.setAsideKept(ORIGIN)
      expect(result).toMatchObject({ ok: false, reason: 'half-set-aside', copy: expect.stringMatching(/^installed\.set-aside-\d+\.json$/) })
      expect(heard).toHaveBeenCalledTimes(1)
    } finally {
      chmodSync(dirOf(userData), 0o700)
      spy.mockRestore()
    }
    expect(readFileSync(installedPath(userData), 'utf8')).not.toContain('teleport')
    expect(service.keptHoldOf(ORIGIN)).toMatchObject({ records: 1, rows: 0 })
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true, records: 1 })
  })

  it.skipIf(process.getuid?.() === 0)('keeps the debt of the release and tells the report, so the finish the person presses for is not undone', async () => {
    const { userData, service } = opened()
    const owed = createReleasesOwed({ userData, log: () => {} })
    const spy = vi.spyOn(service.grants, 'setAsideKept').mockImplementation((_origin, _at, beforeWrite) => {
      beforeWrite?.()
      chmodSync(dirOf(userData), 0o500)
      throw new GrantStoreError('grants.json could not be written')
    })
    const noted: NewProblem[] = []
    setProblemNoter((problem) => { if (problem.code !== 'grants-kept') noted.push(problem); return 'note' })
    const deps: KeptSetAsideDeps = {
      integrations: () => service,
      forgetGrants: () => {},
      forgetHeld: async () => {},
      dropAccountUse: () => {},
      forgetChoice: () => {},
      principalsOf: () => [],
      owe: (site) => owed.holds(site) || !owed.add(site) ? undefined : () => { owed.drop(site) }
    }
    try {
      expect(await setAsideKept(deps, ORIGIN, { release: true })).toMatchObject({ ok: false, reason: 'half-set-aside' })
    } finally {
      chmodSync(dirOf(userData), 0o700)
      spy.mockRestore()
    }
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([ORIGIN])
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ area: 'integration', code: 'grants-set-aside-half' })
    expect(noted[0]?.summary).not.toContain('site.example')
  })

  it.skipIf(process.getuid?.() === 0)('takes back the Account use and choice of an integration only the rows held, and of none a record that stays holds', async () => {
    const userData = profile()
    mkdirSync(dirOf(userData), { recursive: true })
    const rowOfTwoSites = `{"id":"${ORIGIN}#lib","origin":"${ORIGIN}","principal":"integration:${OTHER_ORIGIN}#far","type":"teleport"}`
    writeFileSync(installedPath(userData), `{"version":1,"entries":[${rowOfTwoSites}]}`)
    writeFileSync(grantsPath(userData), `{"version":1,"grants":[${record}]}`)
    const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
    const spy = vi.spyOn(service.grants, 'setAsideKept').mockImplementation((_origin, _at, beforeWrite) => {
      beforeWrite?.()
      chmodSync(dirOf(userData), 0o500)
      throw new GrantStoreError('grants.json could not be written')
    })
    const seen: string[] = []
    const deps: KeptSetAsideDeps = {
      integrations: () => service,
      forgetGrants: (principal) => { seen.push(`grants ${principal}`) },
      forgetHeld: async () => {},
      dropAccountUse: (principal) => { seen.push(`account ${principal}`) },
      forgetChoice: (principal) => { seen.push(`choice ${principal}`) },
      principalsOf: () => []
    }
    try {
      expect(await setAsideKept(deps, ORIGIN, { release: false })).toMatchObject({ ok: false, reason: 'half-set-aside' })
    } finally {
      chmodSync(dirOf(userData), 0o700)
      spy.mockRestore()
    }
    const stays = `integration:${ORIGIN}#g`
    const rowsOnly = [`integration:${ORIGIN}#lib`, `integration:${OTHER_ORIGIN}#far`]
    expect(seen.filter((line) => line.startsWith('grants')).sort()).toEqual([stays, ...rowsOnly].map((principal) => `grants ${principal}`).sort())
    expect(seen.filter((line) => !line.startsWith('grants')).sort()).toEqual(rowsOnly.flatMap((principal) => [`account ${principal}`, `choice ${principal}`]).sort())
  })
})
