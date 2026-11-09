import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { add } from '../../../integrations/registry-edit.js'
import { MAX_ROWS } from '../entry-codec.js'
import { createIntegrationsService } from '../integrations-service.js'
import { RegistryStore } from '../registry-store.js'
import { noteDeleteSpared, noteRefusedAdd } from '../unread-problems.js'
import { ORIGIN, createRig, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, installed as installedRow, profile, widgetRows } from './support.js'

// What the rows of installed.json this build cannot read cost the person, as a report can show it: each is a note, not only a line in the log.
const noted: NewProblem[] = []
const rigs: Rig[] = []
beforeEach(() => { noted.length = 0; setProblemNoter((problem) => { noted.push(problem); return 'note' }) })
afterEach(() => {
  setProblemNoter(() => undefined)
  for (const made of rigs.splice(0)) made.dispose()
})

const KEPT = `{"id":"${ORIGIN}#search","origin":"${ORIGIN}","type":"teleport"}`
const writeInstalled = (userData: string, text: string): void => {
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(join(userData, 'integrations', 'installed.json'), text)
}
const codes = (): Array<string | undefined> => noted.map((problem) => problem.code)

describe('the rows of installed.json this build cannot read', () => {
  it('are counted in a note when the registry loads, and a profile with none notes nothing', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${KEPT},${KEPT.replace('#search', '#other')}]}`)
    new RegistryStore(userData, { writable: true, log: () => {} }).load()
    expect(noted).toEqual([{ area: 'integration', code: 'kept-rows', summary: 'Orivon kept 2 installed integration entries it cannot read, as the file has them.' }])
    noted.length = 0
    new RegistryStore(profile(), { writable: true, log: () => {} }).load()
    expect(noted).toEqual([])
  })

  it('are noted for a private session too, which reads the same file', () => {
    const userData = profile()
    writeInstalled(userData, `{"version":1,"entries":[${KEPT}]}`)
    createIntegrationsService({ userData, privateSession: true, log: () => {} })
    expect(codes()).toEqual(['kept-rows'])
  })

  it('are noted when an install is refused for the id one holds, and for a registry that is full', async () => {
    const held = profile()
    writeInstalled(held, `{"version":1,"entries":[${KEPT}]}`)
    const madeHeld = createRig({ userData: held, site: { integrations: [searchDeclaration()] } })
    rigs.push(madeHeld)
    noted.length = 0
    expect((await madeHeld.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(noted).toEqual([{ area: 'integration', code: 'unreadable-entry', summary: 'An integration was not added because this version of Orivon holds an entry for it that it cannot read.' }])

    const full = profile()
    new RegistryStore(full, { writable: true, log: () => {} }).save([], widgetRows(MAX_ROWS, OTHER_ORIGIN))
    const madeFull = createRig({ userData: full, site: { integrations: [searchDeclaration()] } })
    rigs.push(madeFull)
    noted.length = 0
    expect((await madeFull.runner.install({ hintedUrl: ORIGIN })).outcome).toBe('refused')
    expect(noted).toEqual([{ area: 'integration', code: 'too-many-rows', summary: 'An integration was not added because the browser holds as many as Orivon keeps.' }])
  })

  it('are noted when the registry refuses a change for them, whoever asks', () => {
    const held = profile()
    writeInstalled(held, `{"version":1,"entries":[${KEPT}]}`)
    const service = createIntegrationsService({ userData: held, privateSession: false, log: () => {} })
    noted.length = 0
    expect(service.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', ORIGIN)))).toEqual({ ok: false, reason: 'duplicate' })
    expect(codes()).toEqual(['unreadable-entry'])

    const full = profile()
    new RegistryStore(full, { writable: true, log: () => {} }).save([], widgetRows(MAX_ROWS, OTHER_ORIGIN))
    const filled = createIntegrationsService({ userData: full, privateSession: false, log: () => {} })
    noted.length = 0
    expect(filled.change((rows) => add(rows, installedRow(searchDeclaration(), 'search', ORIGIN)))).toEqual({ ok: false, reason: 'full' })
    expect(codes()).toEqual(['too-many-rows'])
  })
})

describe('an integration not updated for the entry that holds its id', () => {
  it('is noted under the code of an update, and a Delete that spared for entries past the cap under one of its own', () => {
    noteRefusedAdd('update-unreadable-entry')
    noteDeleteSpared('https://site.example', true)
    expect(noted).toEqual([
      { area: 'integration', code: 'update-unreadable-entry', summary: 'An integration was not updated because this version of Orivon holds an entry for it that it cannot read.' },
      { area: 'integration', code: 'delete-spared-past-cap', summary: 'A Delete left the libraries, shared copies, files and wallet choices of a site alone because an older entry past the most this version of Orivon reads may be theirs.', detail: 'https://site.example' }
    ])
  })
})
