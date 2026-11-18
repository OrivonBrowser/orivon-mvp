import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { STANDARD_OFF_WORDS, chosenHeading, chosenRow, createSwitch, grantRow, riskChip, stateBadge, useRow, useSwitchLabel, usesIntro } from '../grant-rows.js'
import type { UseRowParts } from '../grant-rows.js'

// There is no DOM under vitest: a document that builds elements and text is enough to see what a row is made of.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node }
  })
})
afterEach(() => { vi.unstubAllGlobals() })

const node = (value: unknown): FakeNode => value as FakeNode
const PARTS: UseRowParts = { code: 'ETH_NET_0_1', group: 'read', icon: 'code-network', words: 'Ethereum network (read)', tag: 'ETH_NET_0_1', provider: 'Helios (this computer)', on: true }

describe('the words a holder\'s lists carry', () => {
  it('say site or integration where the holder is named, and nothing else differs', () => {
    expect(usesIntro('site')).toBe('Switch off anything you do not want this site to use. It can ask again.')
    expect(usesIntro('integration')).toBe('Switch off anything you do not want this integration to use. It can ask again.')
    expect(chosenHeading('site')).toBe('Chosen for this site')
    expect(chosenHeading('integration')).toBe('Chosen for this integration')
  })

  it('name a switch by the words, the code and, for a visit-only grant, that it is only this time', () => {
    expect(useSwitchLabel({ words: 'Ethereum network (read)', tag: 'ETH_NET_0_1' })).toBe('Ethereum network (read), ETH_NET_0_1')
    expect(useSwitchLabel({ words: 'Ethereum network (read)', tag: 'ETH_NET_0_1', once: true })).toBe('Ethereum network (read), ETH_NET_0_1, only this time')
  })

  it('add, last, that the standard of the code is off in Settings', () => {
    expect(STANDARD_OFF_WORDS).toBe('Off in Standards')
    expect(useSwitchLabel({ words: 'Ethereum network (read)', tag: 'ETH_NET_0_1', standardOff: true })).toBe('Ethereum network (read), ETH_NET_0_1, off in standards')
    expect(useSwitchLabel({ words: 'Ethereum network (read)', tag: 'ETH_NET_0_1', once: true, standardOff: true })).toBe('Ethereum network (read), ETH_NET_0_1, only this time, off in standards')
  })
})

describe('the switch', () => {
  it('is a switch button that says whether it is on, and turns itself over before telling the caller', () => {
    const seen: boolean[] = []
    const button = node(createSwitch(false, false, (next) => { seen.push(next) }))
    expect(button.getAttribute('role')).toBe('switch')
    expect(button.getAttribute('aria-checked')).toBe('false')
    button.fire('click')
    expect(button.getAttribute('aria-checked')).toBe('true')
    expect(button.classes.has('on')).toBe(true)
    button.fire('click')
    expect(seen).toEqual([true, false])
    expect(button.classes.has('on')).toBe(false)
  })

  it('is drawn on when given on, and can be disabled', () => {
    const button = node(createSwitch(true, true, () => {}))
    expect(button.getAttribute('aria-checked')).toBe('true')
    expect(button.classes.has('on')).toBe(true)
    expect((button as unknown as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('the risk chip', () => {
  it('is drawn for a high or a severe group only: low and medium say nothing, and nothing says a grant is safe', () => {
    expect(riskChip('low')).toBeNull()
    expect(riskChip('medium')).toBeNull()
    expect(node(riskChip('high')).textContent).toBe('High')
    expect(node(riskChip('severe')).textContent).toBe('Severe')
  })

  it('names its level to a screen reader and in the data the style reads', () => {
    const chip = node(riskChip('severe'))
    expect(chip.getAttribute('aria-label')).toBe('Severe risk')
    expect(chip.title).toBe('Severe risk')
    expect(chip.dataset['risk']).toBe('severe')
    expect(node(riskChip('high')).dataset['risk']).toBe('high')
  })

  it('marks severe with a stop icon as well as its colour, and high with none', () => {
    expect(node(riskChip('severe')).kids.length).toBe(2)
    expect(node(riskChip('high')).kids.length).toBe(1)
  })
})

describe('a permission row', () => {
  it('is the icon, the words and the control, in that order, drawn amber for a warning', () => {
    const control = node(stateBadge('Required'))
    const row = node(grantRow('code-network', 'It can read the chain.', true, control as unknown as HTMLElement))
    expect(row.classes.has('row')).toBe(true)
    expect(row.classes.has('warning')).toBe(true)
    expect(row.kids.map((kid) => kid.classes.has('grant-icon') ? 'icon' : kid.className)).toEqual(['icon', 'row-message', 'grant-state'])
    expect(row.querySelector('.row-message')?.textContent).toBe('It can read the chain.')
    expect(row.querySelector('.grant-state')?.textContent).toBe('Required')
  })

  it('is not amber otherwise, and says what the grant was used for under the words when it has something to say', () => {
    const row = node(grantRow('code-network', 'It can read the chain.', false, node(stateBadge('On')) as unknown as HTMLElement, 'Used 3 times today.'))
    expect(row.classes.has('warning')).toBe(false)
    expect(row.querySelector('.row-detail')?.textContent).toBe('Used 3 times today.')
  })
})

describe('a use row', () => {
  const draw = (patch: Partial<UseRowParts> = {}, budget: HTMLElement | null = null): FakeNode => node(useRow({ ...PARTS, ...patch }, node(stateBadge('On')) as unknown as HTMLElement, budget))
  const chipsOf = (row: FakeNode): string[] => row.querySelector('.use-head')?.kids.slice(1).map((chip) => chip.textContent) ?? []

  it('carries the words, then the code and who answers it, and finds itself by its code and group', () => {
    const row = draw()
    expect(row.classes.has('use-row')).toBe(true)
    expect(row.classes.has('off')).toBe(false)
    expect(row.dataset['code']).toBe('ETH_NET_0_1')
    expect(row.dataset['group']).toBe('read')
    expect(row.querySelector('.use-words')?.textContent).toBe('Ethereum network (read)')
    expect(row.querySelector('.use-meta')?.textContent).toBe('ETH_NET_0_1 · Helios (this computer)')
  })

  it('is drawn off, with its words still in it, when it was switched off', () => {
    const row = draw({ on: false })
    expect(row.classes.has('off')).toBe(true)
    expect(row.querySelector('.use-words')?.textContent).toBe('Ethereum network (read)')
  })

  it('is drawn dim, with the standard\'s words under it, when the standard of its code is off, though the grant is held and its switch stays on', () => {
    const row = draw({ on: true, standardOff: true })
    expect(row.classes.has('off')).toBe(true)
    expect(row.querySelectorAll('.use-note').map((note) => note.textContent)).toEqual([STANDARD_OFF_WORDS])
    expect(row.querySelector('.use-standard-off')?.textContent).toBe('Off in Standards')
    expect(row.querySelector('.use-words')?.textContent).toBe('Ethereum network (read)')
  })

  it('keeps the reason the holder uses the code above the standard\'s words, so neither hides the other', () => {
    const row = draw({ on: true, note: 'It shows your balance.', standardOff: true })
    expect(row.querySelectorAll('.use-note').map((note) => note.textContent)).toEqual(['It shows your balance.', STANDARD_OFF_WORDS])
  })

  it('says nothing of the standard when it is on', () => {
    expect(draw({ on: true }).querySelector('.use-standard-off')).toBeNull()
    expect(draw({ on: true }).querySelector('.use-note')).toBeNull()
  })

  it('wears its chips after the words, in the order: only this time, optional, risk', () => {
    expect(chipsOf(draw({ once: true, optional: true, risk: 'high' }))).toEqual(['Only this time', 'Optional', 'High'])
    expect(chipsOf(draw({ risk: 'medium' }))).toEqual([])
    expect(chipsOf(draw({ optional: false }))).toEqual([])
  })

  it('keeps the words the pointer rests on, a note under the meta line and the id a screen reader follows', () => {
    const row = draw({ detail: 'It reads blocks.', note: 'It shows your balance.', wordsId: 'words-1' })
    expect(row.title).toBe('It reads blocks.')
    expect(row.querySelector('.use-note')?.textContent).toBe('It shows your balance.')
    expect((row.querySelector('.use-words') as unknown as HTMLElement).id).toBe('words-1')
  })

  it('puts the budget slot last, after the control, and leaves none when there is no budget', () => {
    const budget = node(document.createElement('ul') as unknown as FakeNode)
    budget.classes.add('use-budget')
    expect(draw({}, budget as unknown as HTMLElement).kids.map((kid) => kid.className)).toEqual(['grant-icon', 'use-text', 'grant-state', 'use-budget'])
    expect(draw().kids.length).toBe(3)
  })
})

describe('a chosen row', () => {
  it('says what was chosen and who it was chosen for, with a link that asks to change it', () => {
    const pressed: string[] = []
    const marked: string[] = []
    const row = node(chosenRow({ id: 'ETH_NET_0_1', label: 'Ethereum network', value: 'Helios (this computer)', change: { words: 'Change', label: 'Change who answers Ethereum network', onPress: () => { pressed.push('x') }, mark: (link) => { marked.push(link.getAttribute('aria-label') ?? '') } } }))
    expect(row.classes.has('chosen-row')).toBe(true)
    expect(row.dataset['chosen']).toBe('ETH_NET_0_1')
    expect(row.querySelector('.row-message')?.textContent).toBe('Ethereum network: Helios (this computer)')
    const link = node(row.querySelector('.link-button'))
    expect(link.textContent).toBe('Change')
    expect(link.getAttribute('aria-label')).toBe('Change who answers Ethereum network')
    link.fire('click')
    expect(pressed).toEqual(['x'])
    expect(marked).toEqual(['Change who answers Ethereum network'])
  })

  it('has no link while the choice cannot be changed', () => {
    const row = node(chosenRow({ id: 'ETH_NET_0_1', label: 'Ethereum network', value: 'Helios (this computer)' }))
    expect(row.querySelector('.link-button')).toBeNull()
    expect(row.querySelector('.row-message')?.textContent).toBe('Ethereum network: Helios (this computer)')
  })
})
