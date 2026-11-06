import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { MAX_ROWS } from '../entry-codec.js'
import { RegistryStore } from '../registry-store.js'
import { ORIGIN, createRig, scoreDeclaration, searchDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { OTHER_ORIGIN, profile, widgetRows } from './support.js'
import { updatesRig } from './updates-rig.js'

// An update of integrations the person installed when the registry holds as many rows as Orivon keeps: it replaces rows, which need no room.
const rigs: Rig[] = []
afterEach(() => {
  setProblemNoter(() => undefined)
  for (const made of rigs.splice(0)) made.dispose()
})

/** A profile that holds `count` rows of another site. */
function holding (count: number): string {
  const userData = profile()
  new RegistryStore(userData, { writable: true, log: () => {} }).save([], widgetRows(count, OTHER_ORIGIN))
  return userData
}

describe('an update when the registry holds as many rows as Orivon keeps', () => {
  it('replaces the rows the integrations hold, which need no room', async () => {
    const made = createRig({ userData: holding(MAX_ROWS - 2), site: { integrations: [scoreDeclaration(), searchDeclaration()] } })
    rigs.push(made)
    const up = updatesRig(made)
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.roomForRows()).toBe(0)
    made.serve({ integrations: [scoreDeclaration(), searchDeclaration({ background: true })] })
    expect(await up.updates.check(ORIGIN)).toMatchObject({ outcome: 'updated', ids: [`${ORIGIN}#score`, `${ORIGIN}#search`] })
    expect(made.integrations.entries().find((entry) => entry.id === `${ORIGIN}#search`)?.declaration).toMatchObject({ background: true })
  })

  it('is refused, with words and a note that say it is an update, when it would add rows it has no room for', async () => {
    const codes: Array<string | undefined> = []
    setProblemNoter((problem) => { codes.push(problem.code); return 'note' })
    const handler = (schemes: readonly string[]) => ({ type: 'link-scheme', id: 'torrents', name: 'Torrent handler', schemes }) as never
    const made = createRig({ userData: holding(MAX_ROWS - 1), site: { integrations: [handler(['magnet'])] } })
    rigs.push(made)
    const up = updatesRig(made, { skipRunnableGate: true })
    expect(await up.runner.install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
    expect(made.integrations.roomForRows()).toBe(0)
    made.serve({ integrations: [handler(['magnet', 'web+orivon'])] })
    const outcome = await up.updates.check(ORIGIN)
    expect(outcome).toMatchObject({ outcome: 'refused' })
    const words = outcome.outcome === 'refused' ? outcome.words.join(' ') : ''
    expect(words).toContain('holds as many integrations as Orivon keeps')
    expect(words).toContain('does not update Torrent handler')
    expect(words).not.toContain('does not add')
    expect(codes).toEqual(['update-too-many-rows'])
    expect(made.integrations.entries().filter((entry) => entry.id === `${ORIGIN}#torrents`)).toHaveLength(1)
  })
})
