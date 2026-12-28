// The words of a reload and what it compares: pure, so each line is pinned here and the reload's own tests read the sentences they make.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { InstallPlan, PlanItem } from '../../integrations/install-plan.js'
import type { InstalledRow } from '../../integrations/update-plan.js'
import { changesLine, changesOf, declaresWhatIsLoaded, listOf, loadedWords, removalQuestion } from '../folder-changes.js'

const ORIGIN = 'https://calc-0a1b2c3d.unpacked.invalid'
const search = (id: string, name = id): Integration => ({ type: 'search', id, name, url: 'https://s.example/?q=%s' })
const library: Integration = { type: 'library', id: 'lib', name: 'Lib', module: 'lib.wasm', hash: 'a'.repeat(64) } as unknown as Integration

const row = (declaration: Integration, hash = 'h'): InstalledRow => ({ id: `${ORIGIN}#${declaration.id}`, principal: `integration:${ORIGIN}#${declaration.id}` as InstalledRow['principal'], declaration, declarationHash: hash })
const item = (declaration: Integration, hash = 'h'): PlanItem => ({ id: `${ORIGIN}#${declaration.id}`, declaration, declarationHash: hash }) as unknown as PlanItem
const plan = (...items: PlanItem[]): InstallPlan => ({ origin: ORIGIN, items }) as unknown as InstallPlan

describe('the names a sentence lists', () => {
  it('are one, two, three, or three and a count of the rest', () => {
    expect(listOf(['A'])).toBe('A')
    expect(listOf(['A', 'B'])).toBe('A and B')
    expect(listOf(['A', 'B', 'C'])).toBe('A, B and C')
    expect(listOf(['A', 'B', 'C', 'D'])).toBe('A, B, C and 1 more')
    expect(listOf(['A', 'B', 'C', 'D', 'E', 'F'])).toBe('A, B, C and 3 more')
  })
})

describe('the line a reload leaves under the count', () => {
  it('has a sentence for each of added, updated and removed, in that order, and none for what did not happen', () => {
    expect(changesLine({ added: ['A', 'B'], updated: ['C'], removed: ['D'] })).toBe('Added A and B. Updated C. Removed D.')
    expect(changesLine({ added: [], updated: ['C'], removed: [] })).toBe('Updated C.')
    expect(changesLine({ added: [], updated: [], removed: ['D', 'E'] })).toBe('Removed D and E.')
    expect(changesLine({ added: [], updated: [], removed: [] })).toBeUndefined()
  })

  it('follows the count of what the folder holds', () => {
    expect(loadedWords(1, undefined)).toBe('Loaded 1 integration.')
    expect(loadedWords(3, 'Added A and B.')).toBe('Loaded 3 integrations. Added A and B.')
  })
})

describe('what a folder declares now against what is installed from it', () => {
  it('is added, dropped and changed, and a library never counts as dropped', () => {
    const held = [row(search('keep')), row(search('change', 'Before'), 'old'), row(search('gone', 'Gone')), row(library)]
    const found = changesOf(held, plan(item(search('keep')), item(search('change', 'After'), 'new'), item(search('new', 'New'))))
    expect(found.added.map((added) => added.id)).toEqual([`${ORIGIN}#new`])
    expect(found.gone.map((gone) => gone.declaration.name)).toEqual(['Gone'])
    expect(found.moved).toEqual(['After'])
  })

  it('is nothing when the folder declares what is installed', () => {
    expect(changesOf([row(search('a'))], plan(item(search('a'))))).toEqual({ added: [], gone: [], moved: [] })
  })
})

describe('whether what is installed is what the manifest declares', () => {
  it('holds when every declared entry is installed and every installed one is declared', () => {
    expect(declaresWhatIsLoaded({ integrations: [search('a'), search('b')] }, ORIGIN, [row(search('a')), row(search('b'))])).toBe(true)
  })

  it('fails for a declared entry that is not installed, and for an installed one the manifest dropped', () => {
    expect(declaresWhatIsLoaded({ integrations: [search('a'), search('b')] }, ORIGIN, [row(search('a'))])).toBe(false)
    expect(declaresWhatIsLoaded({ integrations: [search('a')] }, ORIGIN, [row(search('a')), row(search('b'))])).toBe(false)
  })

  it('does not count a library, which goes with its folder, or an extension, which another subsystem installs', () => {
    const extension = { type: 'extension', id: 'ext', name: 'Ext' } as unknown as Integration
    expect(declaresWhatIsLoaded({ integrations: [search('a'), extension] }, ORIGIN, [row(search('a')), row(library)])).toBe(true)
  })
})

describe('the question that asks to remove what a folder dropped', () => {
  const folder = '/work/calc-site'

  it('names one entry, and says what removing does', () => {
    expect(removalQuestion(folder, [row(search('gone', 'Engine'))])).toEqual({
      kind: 'confirm',
      origin: 'Unpacked from this computer: /work/calc-site',
      title: 'Remove Engine from your browser?',
      message: 'The folder calc-site no longer declares Engine. Reloading removes it from your browser, and what it was allowed with it.',
      facts: ['Source: a folder on this computer, loaded for testing. No site publishes it.'],
      buttons: ['Keep it', 'Remove'],
      cancelId: 0,
      guarded: [1]
    })
  })

  it('counts several, names them and says them in the plural', () => {
    const question = removalQuestion(folder, [row(search('a', 'A')), row(search('b', 'B'))])
    expect(question.title).toBe('Remove 2 integrations from your browser?')
    expect(question.message).toBe('The folder calc-site no longer declares A and B. Reloading removes them from your browser, and what they were allowed with them.')
    expect(question.buttons).toEqual(['Keep them', 'Remove'])
  })
})
