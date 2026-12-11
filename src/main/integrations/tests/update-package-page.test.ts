// An update decides whether a dashboard is its package's page from the manifest it moves to, as an install does: a version that names the dashboard's file in `package.gui`
// makes it the page (its row is kept under the page key), and one that drops the name makes it an ordinary dashboard again.
import { afterEach, describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { ORIGIN, createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { updatesRig } from './updates-rig.js'

const NAME = 'com.example.records'
const FILES = { 'records.html': '<!doctype html><title>records</title>' }
const records = (name = 'Records'): Integration => ({ type: 'dashboard', id: 'records', name, entry: 'records.html' })

const rigs: Rig[] = []
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

/** The keys of the rows the dashboard holds. */
const keysOf = (made: Rig): string[] => made.integrations.entries().filter((entry) => !entry.builtIn && entry.id === `${ORIGIN}#records`).map((entry) => entry.key)

describe('an update of a dashboard', () => {
  it('makes it the package\'s page when the version it moves to names its file in package.gui', async () => {
    const made = rig({ site: { integrations: [records()], files: FILES, manifest: { id: NAME, name: 'Records' } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(keysOf(made)).toEqual(['dashboard'])

    made.serve({ version: '2.0.0', integrations: [records('Records, newer')], manifest: { id: NAME, name: 'Records', package: { gui: 'records.html' } } })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(keysOf(made)).toEqual(['page:records'])
  })

  it('makes it an ordinary dashboard again when the version it moves to drops package.gui', async () => {
    const made = rig({ site: { integrations: [records()], files: FILES, manifest: { id: NAME, name: 'Records', package: { gui: 'records.html' } } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(keysOf(made)).toEqual(['page:records'])

    made.serve({ version: '2.0.0', integrations: [records('Records, newer')], manifest: { id: NAME, name: 'Records' } })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(keysOf(made)).toEqual(['dashboard'])
  })

  it('makes it the package\'s page when only package.gui and the version change and the dashboard\'s declaration is as accepted', async () => {
    const made = rig({ site: { integrations: [records()], files: FILES, manifest: { id: NAME, name: 'Records' } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(keysOf(made)).toEqual(['dashboard'])

    made.serve({ version: '2.0.0', integrations: [records()], manifest: { id: NAME, name: 'Records', package: { gui: 'records.html' } } })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(keysOf(made)).toEqual(['page:records'])
  })

  it('makes it an ordinary dashboard again when only the version and the dropped package.gui change and the declaration is as accepted', async () => {
    const made = rig({ site: { integrations: [records()], files: FILES, manifest: { id: NAME, name: 'Records', package: { gui: 'records.html' } } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(keysOf(made)).toEqual(['page:records'])

    made.serve({ version: '2.0.0', integrations: [records()], manifest: { id: NAME, name: 'Records' } })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })

    expect(keysOf(made)).toEqual(['dashboard'])
  })

  it('stays the page when the version names the same file, and a dashboard that is not that file stays a dashboard', async () => {
    const made = rig({ site: { integrations: [records()], files: FILES, manifest: { id: NAME, name: 'Records', package: { gui: 'records.html' } } } })
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })

    made.serve({ version: '2.0.0', integrations: [records('Records, newer')], manifest: { id: NAME, name: 'Records', package: { gui: 'records.html' } } })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(keysOf(made)).toEqual(['page:records'])

    made.serve({ version: '3.0.0', integrations: [records('Records, newest')], manifest: { id: NAME, name: 'Records', package: { gui: 'other.html' } } })
    expect(await up.updates.reload(ORIGIN)).toMatchObject({ outcome: 'updated' })
    expect(keysOf(made)).toEqual(['dashboard'])
  })
})
