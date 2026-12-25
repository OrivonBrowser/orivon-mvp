import { describe, expect, it } from 'vitest'
import { isWarningLine } from '../../../trust/warning-words.js'
import { scoreDeclaration, searchDeclaration } from '../../integrations/tests/install-rig.js'
import { ADD_GUARD_MS, buildSheetView, shortened } from '../sheet-view.js'
import type { SheetFacts } from '../sheet-view.js'
import { nativeWords } from '../../integrations/program-words.js'
import { capturedAsk } from './ask-fixture.js'

const FACTS: SheetFacts = { address: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', askedBy: 'https://store.example' }

describe('the sheet that adds a package', () => {
  it('says exactly what is added, by whom it was asked and what hash it matches', async () => {
    const { ask } = await capturedAsk()
    const view = buildSheetView(ask, FACTS)
    expect(view).toMatchObject({
      mode: 'add',
      title: 'Add "Example package" to Orivon?',
      name: 'Example package',
      packageLine: 'Package com.example.pkg · version 1.0.0 · 2 integrations',
      heading: 'It can:',
      change: undefined,
      nothingNew: false,
      button: 'Add',
      guardMs: ADD_GUARD_MS
    })
    expect(view.askedBy).toBe('Asked by https://store.example')
    expect(view.hashLine).toBe(`The package matches the hash the page gave: ${shortened(ask.bundleHash, 14, 6)}`)
    expect(ask.bundleHash).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  it('gives a type row for each kind of integration the package is made of, with the names of them', async () => {
    const { ask } = await capturedAsk()
    const rows = buildSheetView(ask, FACTS).rows.filter((row) => row.kind === 'type')
    expect(rows).toEqual([{ kind: 'type', type: 'web3-score', names: ['Site score'] }, { kind: 'type', type: 'search', names: ['Site search'] }])
  })

  it('says who offers the package by the address of its files, as the origin that named it is no proof of it', async () => {
    const { ask } = await capturedAsk()
    const view = buildSheetView(ask, FACTS)
    expect(view.verified).toBe(false)
    expect(view.byline).toBe(shortened(FACTS.address, 14, 6))
    expect(view.byline).not.toContain('store.example')
  })

  it('is a verified publisher when the package is named under the host of the page that asked', async () => {
    const { ask } = await capturedAsk({ manifest: { id: 'example.store.prices' } })
    const view = buildSheetView(ask, FACTS)
    expect(view.verified).toBe(true)
    expect(view.byline).toBe('https://store.example')
  })

  it('is not verified for a name under the host of an http page, which anyone on the road could answer', async () => {
    const { ask } = await capturedAsk({ manifest: { id: 'example.store.prices' } })
    expect(buildSheetView(ask, { ...FACTS, askedBy: 'http://store.example' }).verified).toBe(false)
  })

  it('carries the Web3 Score of the files and the picture the package names', async () => {
    const { ask } = await capturedAsk()
    expect(buildSheetView(ask, FACTS).badge).toEqual(ask.plan.score.badge)
    expect(buildSheetView({ ...ask, picture: 'data:image/png;base64,AAAA' }, FACTS).picture).toBe('data:image/png;base64,AAAA')
  })

  it('names one integration as one and many as many', async () => {
    const { ask } = await capturedAsk({ rig: { site: { manifest: { id: 'com.example.pkg', name: 'One' }, integrations: [searchDeclaration()] } } })
    expect(buildSheetView(ask, FACTS).packageLine).toBe('Package com.example.pkg · version 1.0.0 · 1 integration')
  })

  it('draws a name that hides characters as it is drawn, and bounds it', async () => {
    const { ask } = await capturedAsk()
    const { package: held } = ask.plan
    if (held === undefined) throw new Error('no package')
    const plan = { ...ask.plan, package: { ...held, record: { ...held.record, title: `${'x'.repeat(300)}\u202eevil` } } }
    const { name } = buildSheetView({ ...ask, plan }, FACTS)
    expect(name.length).toBeLessThanOrEqual(121)
    expect(name).not.toContain('\u202e')
  })

  it('asks for a second press only when a row is High or Severe', async () => {
    const { ask } = await capturedAsk()
    expect(buildSheetView(ask, FACTS).risky).toBe(false)
    const choice = { id: 'x', message: 'Do a thing', icon: 'code-network', risk: 'high', fixed: true }
    const risky = { ...ask, content: { ...ask.content, question: { ...ask.content.question, choices: [choice] } } }
    const view = buildSheetView(risky as never, FACTS)
    expect(view.risky).toBe(true)
    expect(view.rows.filter((row) => row.kind === 'grant')).toEqual([{ kind: 'grant', icon: 'code-network', words: 'Do a thing', detail: undefined, risk: 'high' }])
  })

  it('draws what the install question says of the score, as the question for a site does: the warning first, then the score and the checks', async () => {
    const { ask } = await capturedAsk({ softening: { level: undefined, badge: { level: 3, by: 'Attila' }, warnings: [{ by: 'Kann', kind: 'malware' }] } })
    const view = buildSheetView(ask, FACTS)
    expect(isWarningLine(view.facts[0] ?? '')).toBe(true)
    expect(view.facts[0]).toMatch(/Kann/)
    expect(view.facts[1]).toBe('Web3 Score: L3 by Attila')
  })

  it('asks for a second press when a provider warns about the package, though no row is High', async () => {
    const calm = buildSheetView((await capturedAsk()).ask, FACTS)
    expect(calm).toMatchObject({ risky: false, twice: undefined })
    const { ask } = await capturedAsk({ softening: { level: undefined, badge: { level: 3, by: 'Attila' }, warnings: [{ by: 'Kann', kind: 'malware' }] } })
    expect((ask.content.question.choices ?? []).every((choice) => choice.risk !== 'high' && choice.risk !== 'severe')).toBe(true)
    expect(buildSheetView(ask, FACTS)).toMatchObject({ risky: true, twice: 'Press Add twice: a Web3 Score provider warns about this package.' })
  })

  it('lists no row for a switch the person would start off', async () => {
    const { ask } = await capturedAsk()
    const choice = { id: 'x', message: 'Optional thing', icon: 'code-network', risk: 'medium', on: false }
    const view = buildSheetView({ ...ask, content: { ...ask.content, question: { ...ask.content.question, choices: [choice] } } } as never, FACTS)
    expect(view.rows.filter((row) => row.kind === 'grant')).toEqual([])
  })

  it('says that agents are switched off when an agent is among the items', async () => {
    const { ask } = await capturedAsk()
    expect(buildSheetView(ask, FACTS).note).toBeUndefined()
    expect(buildSheetView({ ...ask, turnsAgentsOn: true }, FACTS).note).toMatch(/AI agents are off/)
  })
})

describe('the sheet that updates a package', () => {
  it('names both versions and lists only what the older one could not do', async () => {
    const { ask } = await capturedAsk({ held: [scoreDeclaration()], version: '1.1.0' })
    const view = buildSheetView(ask, FACTS)
    expect(view).toMatchObject({ mode: 'update', title: 'Update "Example package"?', change: '1.0.0 -> 1.1.0', heading: 'It can now also:', button: 'Update', nothingNew: false })
    expect(view.rows.filter((row) => row.kind === 'type')).toEqual([{ kind: 'type', type: 'search', names: ['Site search'] }])
  })

  it('still asks when nothing is new, and says so', async () => {
    const { ask } = await capturedAsk({ held: [scoreDeclaration(), searchDeclaration()], version: '1.1.0' })
    const view = buildSheetView(ask, FACTS)
    expect(view).toMatchObject({ mode: 'update', nothingNew: true, rows: [], heading: 'It can now also:' })
  })

  it('has no change line when the held version did not say its version', async () => {
    const { ask } = await capturedAsk({ held: [scoreDeclaration()], version: '1.1.0' })
    const view = buildSheetView({ ...ask, update: ask.update === undefined ? undefined : { ...ask.update, from: undefined } }, FACTS)
    expect(view.change).toBeUndefined()
  })
})

describe('a long text', () => {
  it('is cut around an ellipsis, and a short one is left whole', () => {
    expect(shortened('abcdef', 3, 2)).toBe('abcdef')
    expect(shortened('abcdefghijkl', 3, 2)).toBe('abc…kl')
  })
})

describe('the sheet of an update', () => {
  const update = { from: '0.9.0', newItems: new Set<number>(), newRows: new Set<number>(), kept: new Map(), losesKeys: [] as string[], dropped: [] as string[], changes: [] }

  it('takes two presses and says what is lost when the version held keeps keys of its own', async () => {
    const { ask } = await capturedAsk()
    const view = buildSheetView({ ...ask, update: { ...update, losesKeys: ['Pocket wallet'] } }, FACTS)
    expect(view.risky).toBe(true)
    expect(view.twice).toBe('Press Update twice: it deletes recovery phrases.')
    expect(view.losses[0]).toContain('recovery phrases of Pocket wallet')
  })

  it('names what the new version does not have, and takes one press when no keys or risk are at stake', async () => {
    const { ask } = await capturedAsk()
    const view = buildSheetView({ ...ask, update: { ...update, dropped: ['Old name resolver'] } }, FACTS)
    expect(view.losses).toEqual(['Not in this version, so removed: Old name resolver.', 'What the version you have has stored is deleted.'])
    expect(view.risky).toBe(false)
  })

  it('has nothing to lose when it only adds', async () => {
    const { ask } = await capturedAsk()
    expect(buildSheetView(ask, FACTS).losses).toEqual([])
  })
})

describe('the lines under a row of the sheet', () => {
  it('are all drawn: which program runs, its command lines, and the metered figure', async () => {
    const { ask } = await capturedAsk()
    const { words, detail } = nativeWords([{ name: 'tool', title: 'Tool', file: 'tool', commands: { start: ['--serve'] } } as never])
    const choice = { id: 'x', message: words, detail, icon: 'native.run', risk: 'severe', fixed: true }
    const amount = { id: 'y', message: 'Ask', detail: 'Who answers', icon: 'code-network', fixed: true, amount: { before: 'Up to', value: 5, after: 'a day' } }
    const rows = buildSheetView({ ...ask, content: { ...ask.content, question: { ...ask.content.question, choices: [choice, amount] } } } as never, FACTS).rows.filter((row) => row.kind === 'grant')
    expect(rows[0]).toMatchObject({ icon: 'native.run', detail })
    expect(detail).toContain('tool --serve')
    expect(rows[1]).toMatchObject({ detail: 'Who answers\nUp to 5 a day' })
  })
})

describe('the sheet of an update that changes more than it asks for', () => {
  it('names what changes, and is never drawn as having nothing new', async () => {
    const { ask } = await capturedAsk({ held: [scoreDeclaration(), searchDeclaration()], version: '1.1.0' })
    if (ask.update === undefined) throw new Error('no update')
    const view = buildSheetView({ ...ask, update: { ...ask.update, changes: [{ words: 'It now reaches an address it did not reach before' }] } }, FACTS)
    expect(view).toMatchObject({ nothingNew: false, risky: false })
    expect(view.rows).toEqual([{ kind: 'change', words: 'It now reaches an address it did not reach before' }])
  })

  it('takes a second press when the code that holds the keys is replaced', async () => {
    const { ask } = await capturedAsk({ held: [scoreDeclaration(), searchDeclaration()], version: '1.1.0' })
    if (ask.update === undefined) throw new Error('no update')
    const view = buildSheetView({ ...ask, update: { ...ask.update, changes: [{ words: 'Replaces the code that holds your keys', risk: 'severe' }] } }, FACTS)
    expect(view).toMatchObject({ nothingNew: false, risky: true, twice: 'Press Update twice: a high-risk row is on.' })
    expect(view.rows).toEqual([{ kind: 'grant', icon: 'code-network', words: 'Replaces the code that holds your keys', detail: undefined, risk: 'severe' }])
  })

  it('carries what a held integration now reaches', async () => {
    const { ask } = await capturedAsk({ held: [scoreDeclaration(), { ...searchDeclaration(), url: 'https://other.example/?q=%s' } as never], version: '1.1.0' })
    expect(ask.update?.changes.map((change) => change.words)).toEqual(['Site search: It now reaches an address it did not reach before'])
  })
})
