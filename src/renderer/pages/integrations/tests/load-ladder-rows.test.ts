import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { buildGap, buildLoader, paintGap, paintLoader } from '../../shared/load-order-rows.js'
import type { StepActions, StepPlace } from '../../shared/load-order-rows.js'
import type { LoadOrderRow } from '../../shared/load-order-model.js'
import { installDocument } from './fake-dom.js'
import type { Node } from './fake-dom.js'

beforeEach(() => { installDocument() })

/** An element the builders made under the fake document, read as the fake node it is. */
const fake = (element: HTMLElement | null): Node => element as unknown as Node
const without = (row: LoadOrderRow, key: 'health' | 'icon'): LoadOrderRow => { const { [key]: _dropped, ...rest } = row; return rest }
afterEach(() => { vi.unstubAllGlobals() })

/** The IPFS package's node row as the page draws it: an installed row of the record type `ipfs`, from the package's site. */
const row = (over: Partial<LoadOrderRow> = {}): LoadOrderRow => ({ id: NODE_ROW_ID, mode: 'on', name: "Orivon's IPFS node", kind: 'ipfs', site: 'ipfs.orivon.eth', builtIn: false, health: { words: 'Working', tone: 'ok' }, ...over })
const place = (over: Partial<StepPlace> = {}): StepPlace => ({ at: 1, of: 5, lead: false, note: 'Verified. Runs on this computer', armed: false, ...over })
const actions = (): StepActions & { calls: unknown[][] } => {
  const calls: unknown[][] = []
  return { calls, mode: (...args) => { calls.push(['mode', ...args]) }, nudge: (...args) => { calls.push(['nudge', ...args]) }, find: (...args) => { calls.push(['find', ...args]) } }
}

describe('a loader\'s step of the ladder', () => {
  it('numbers it on the rail, names it as the table does, and says what it serves and where it came from', () => {
    const step = buildLoader(row(), actions())
    paintLoader(step, row(), place())
    expect(step.grip.textContent).toBe('2')
    expect(step.grip.ariaLabel).toBe("Move Orivon's IPFS node")
    expect(step.item.dataset['id']).toBe(NODE_ROW_ID)
    const text = fake(step.item).text()
    expect(text).toContain("Orivon's IPFS node")
    expect(text).toContain('ipfs.orivon.eth')
    expect(text).toContain('Working')
    expect(text).toContain('Serves')
    expect(text).toContain('records')
    expect(text).toContain('Verified. Runs on this computer')
  })

  it('shows its switch on and the Ask first toggle off for a loader that is On, and the toggle lit for one that asks first', () => {
    const step = buildLoader(row(), actions())
    paintLoader(step, row(), place())
    expect(fake(step.sw).attrs['aria-checked']).toBe('true')
    expect(fake(step.ask).attrs['aria-pressed']).toBe('false')
    expect(step.ask?.hidden).toBe(false)
    paintLoader(step, row({ mode: 'ask' }), place())
    expect(fake(step.sw).attrs['aria-checked']).toBe('true')
    expect(fake(step.ask).attrs['aria-pressed']).toBe('true')
  })

  it('turns off from either on mode, back on from off, and puts Ask first away while it is off', () => {
    const asked = actions()
    const step = buildLoader(row(), asked)
    paintLoader(step, row(), place())
    step.sw.click()
    paintLoader(step, row({ mode: 'ask' }), place())
    step.sw.click()
    paintLoader(step, row({ mode: 'off' }), place())
    expect(step.ask?.hidden).toBe(true)
    expect(fake(step.item).classes.has('off')).toBe(true)
    step.sw.click()
    expect(asked.calls).toEqual([['mode', NODE_ROW_ID, 'off'], ['mode', NODE_ROW_ID, 'off'], ['mode', NODE_ROW_ID, 'on']])
  })

  it('toggles Ask first between asking and On', () => {
    const asked = actions()
    const step = buildLoader(row(), asked)
    paintLoader(step, row(), place())
    step.ask?.click()
    paintLoader(step, row({ mode: 'ask' }), place())
    step.ask?.click()
    expect(asked.calls).toEqual([['mode', NODE_ROW_ID, 'ask'], ['mode', NODE_ROW_ID, 'on']])
  })

  it('has no Ask first for the owner\'s default, which only turns on or off', () => {
    const step = buildLoader(without(row({ id: 'owner', name: 'Site Owner Default' }), 'icon'), actions())
    expect(step.ask).toBeNull()
    expect(fake(step.item).text()).toContain("the owner's default record")
  })

  it('marks the loader asked first, and tells a switch that waits for its second press', () => {
    const step = buildLoader(row({ id: 'http', mode: 'off', name: 'HTTP' }), actions())
    paintLoader(step, row({ id: 'http', mode: 'off' }), place({ lead: true, armed: true }))
    expect(step.lead.hidden).toBe(false)
    expect(fake(step.item).classes.has('lead')).toBe(true)
    expect(fake(step.sw).classes.has('armed')).toBe(true)
    expect(step.armed.hidden).toBe(false)
    expect(step.armed.textContent).toBe('Press again')
    paintLoader(step, row({ id: 'http', mode: 'on' }), place())
    expect(step.lead.hidden).toBe(true)
    expect(step.armed.hidden).toBe(true)
    expect(fake(step.item).classes.has('unprotected')).toBe(true)
  })

  it('disables the arrow that has nowhere to go and sends a press of either to the view', () => {
    const asked = actions()
    const step = buildLoader(row(), asked)
    paintLoader(step, row(), place({ at: 0 }))
    expect(step.up.disabled).toBe(true)
    expect(step.down.disabled).toBe(false)
    paintLoader(step, row(), place({ at: 4 }))
    expect(step.up.disabled).toBe(false)
    expect(step.down.disabled).toBe(true)
    step.up.click()
    step.down.click()
    expect(asked.calls).toEqual([['nudge', NODE_ROW_ID, -1], ['nudge', NODE_ROW_ID, 1]])
  })

  it('draws no health line for a loader the registry says nothing of, and the tone of the one it does', () => {
    const step = buildLoader(without(row(), 'health'), actions())
    paintLoader(step, without(row(), 'health'), place())
    expect(step.health.hidden).toBe(true)
    paintLoader(step, row({ health: { words: 'Failing: no peers', tone: 'danger' } }), place())
    expect(step.health.hidden).toBe(false)
    expect(step.health.className).toBe('lo-health danger')
    expect(fake(step.health).text()).toBe('Failing: no peers')
  })
})

describe('the step of a record type no source gathers yet', () => {
  const gapRow = (): LoadOrderRow => ({ id: 'gap:arw', mode: 'off', name: 'Arweave', builtIn: false, gap: 'arw' })

  it('says so, holds the type\'s place with arrows, and offers Find one only when the page can', () => {
    const asked = actions()
    const step = buildGap(gapRow(), 'arw', asked)
    paintGap(step, place(), false)
    expect(step.find.hidden).toBe(true)
    paintGap(step, place(), true)
    expect(step.find.hidden).toBe(false)
    expect(step.item.dataset).toMatchObject({ id: 'gap:arw', recordType: 'arw' })
    expect(fake(step.item).text()).toContain('No source yet')
    expect(fake(step.item).text()).toContain('Arweave')
    step.find.click()
    step.down.click()
    expect(asked.calls).toEqual([['find', 'arw'], ['nudge', 'gap:arw', 1]])
  })
})
