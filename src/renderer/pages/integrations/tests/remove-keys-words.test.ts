import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { EntrySummary, IntegrationRow, PageContext, Snapshot } from '../types.js'
import { healthView } from '../views/health.js'
import { actionsSection } from '../views/sections/actions.js'
import { removeCell } from '../views/row.js'
import { disarm, onArmChange } from '../views/two-press.js'
import { REMOVE_KEYS_WORDS } from '../wallet-words.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what the button says.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => {
  disarm()
  vi.unstubAllGlobals()
})

const CONTEXT = { request: async () => await Promise.resolve({}) } as unknown as PageContext
const rowOf = (extra: Partial<IntegrationRow>): IntegrationRow => ({ id: 'https://account.example#account', name: 'Some Account', ...extra } as unknown as IntegrationRow)

/** The Remove button of `row` as the page draws it: first as it rests, then as it is redrawn after one press. */
function pressedOnce (row: IntegrationRow): { rest: FakeNode, armed: FakeNode } {
  let shown = removeCell(row, CONTEXT, 'place') as unknown as FakeNode
  const rest = shown
  onArmChange(() => { shown = removeCell(row, CONTEXT, 'place') as unknown as FakeNode })
  const click = (rest as unknown as { onclick?: () => void }).onclick
  if (click === undefined) throw new Error('no such button')
  click()
  return { rest, armed: shown }
}

describe('what the second press of Remove says', () => {
  it('names the recovery phrases that go with an Account that keeps keys on this computer, and says to back them up first', () => {
    const { rest, armed } = pressedOnce(rowOf({ keepsKeys: true }))
    expect(rest.textContent).toBe('Remove')
    expect(armed.textContent).toBe(REMOVE_KEYS_WORDS)
    expect(REMOVE_KEYS_WORDS).toMatch(/recovery phrases are deleted/)
    expect(REMOVE_KEYS_WORDS).toMatch(/Back them up first/)
    expect(armed.getAttribute('aria-label')).toBe('Confirm removing Some Account: its recovery phrases are deleted with it')
  })

  it('stays the plain "Press again to remove" for every other row', () => {
    const { rest, armed } = pressedOnce(rowOf({}))
    expect(rest.textContent).toBe('Remove')
    expect(armed.textContent).toBe('Press again to remove')
    expect(armed.getAttribute('aria-label')).toBe('Confirm removing Some Account')
  })
})

/** The button of `root` that reads Remove, pressed once and drawn again by `draw`. */
function armedButton (draw: () => FakeNode): { rest: FakeNode, armed: FakeNode } {
  const find = (): FakeNode => {
    const found = draw().querySelectorAll('.btn').find((node) => /Remove|Press again/.test(node.textContent))
    if (found === undefined) throw new Error('no Remove button')
    return found
  }
  const rest = find()
  onArmChange(() => {})
  ;(rest as unknown as { onclick: () => void }).onclick()
  return { rest, armed: find() }
}

describe.each([['that keeps keys on this computer', true], ['of any other kind', false]] as const)('Remove for an integration %s, away from the list', (_name, keeps) => {
  const row = rowOf({ type: 'account', builtIn: false, turnedOff: 'publisher-changed', health: { status: 'off' }, ...(keeps ? { keepsKeys: true } : {}) } as unknown as Partial<IntegrationRow>)
  const words = keeps ? REMOVE_KEYS_WORDS : 'Press again to remove'
  const label = keeps ? 'Confirm removing Some Account: its recovery phrases are deleted with it' : 'Confirm removing Some Account'
  const context = { ...CONTEXT, snapshot: { rows: [row], groups: [], gaps: [] } as unknown as Snapshot, isPrivate: false } as PageContext

  it('says so on the integration\'s own page', () => {
    const entry = { id: row.id, name: row.name, removable: true } as unknown as EntrySummary
    const { armed } = armedButton(() => actionsSection.render([row], context, entry) as unknown as FakeNode)
    expect(armed.textContent).toBe(words)
    expect(armed.getAttribute('aria-label')).toBe(label)
  })

  it('says so on its Health card', () => {
    const { armed } = armedButton(() => {
      const root = new FakeNode('div')
      healthView.render(root as unknown as HTMLElement, { view: 'health' }, context)
      return root
    })
    expect(armed.textContent).toBe(words)
    expect(armed.getAttribute('aria-label')).toBe(label)
  })
})
