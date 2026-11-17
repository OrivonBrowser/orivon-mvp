import { describe, expect, it, vi } from 'vitest'
import { createGuiLinks, LOGGED_REFUSALS_PER_ORIGIN } from '../gui-links.js'

interface Tab { readonly id: number }

/** A press of the person, as `TabInteraction` keeps it: fresh until spent, given back by the function a spend returns. */
function setup (pressed = true) {
  const state = { fresh: pressed }
  const open = vi.fn<(name: string, tab: Tab) => void>()
  const log = vi.fn<(line: string) => void>()
  const giveBack = vi.fn(() => { state.fresh = true })
  const spend = vi.fn((_tab: Tab) => { state.fresh = false; return giveBack })
  const link = createGuiLinks<Tab>({ fresh: () => state.fresh, spend, open, log })
  return { link, state, open, log, spend, giveBack }
}

const TAB: Tab = { id: 1 }
const FROM = 'https://shop.example'

describe('a link a page gives into the GUI of a package', () => {
  it('opens the page of the named package, once, for a press of the person', () => {
    const { link, open, log } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM)).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('orivon.ipfs', TAB)
    expect(log).not.toHaveBeenCalled()
  })

  it('passes nothing but the name: the page, its origin and the rest of the link are not handed on', () => {
    const { link, open } = setup()
    link(TAB, 'orvint://gui/com.example.prices/', FROM)
    expect(open.mock.calls[0]).toEqual(['com.example.prices', TAB])
  })

  it('spends the press: a second link needs a second press', () => {
    const { link, open, spend } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM)).toBe(true)
    expect(link(TAB, 'orvint://GUI/orivon.swarm', FROM)).toBe(false)
    expect(spend).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('gives the press back when the page could not be opened, so the person need not press again', () => {
    const { link, open, log, giveBack, state } = setup()
    open.mockImplementation(() => { throw new Error('no window') })
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM)).toBe(false)
    expect(giveBack).toHaveBeenCalledTimes(1)
    expect(state.fresh).toBe(true)
    expect(log.mock.calls.join('\n')).toMatch(/could not open/)
  })
})

describe('a link that is refused', () => {
  it('opens nothing and spends nothing when the page was not pressed, a script having fired the link', () => {
    const { link, open, spend, log } = setup(false)
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(spend).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]?.[0]).toMatch(/press/)
  })

  it.each([
    'orvint://settings', 'orvint://GUI/../x', 'orvint://GUI/a.b?x=1', 'orvint://GUI/a.b#x', 'orvint://GUI/%6Frivon.ipfs',
    'orvint:GUI/orivon.ipfs', 'orvint://GUI/orivon.ipfs/x', 'orvint://GUI/Orivon.Ipfs', 'orvint://GUI/'
  ])('opens nothing for %s, and spends no press, whoever pressed', (url) => {
    const { link, open, spend } = setup()
    expect(link(TAB, url, FROM)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(spend).not.toHaveBeenCalled()
  })

  it('opens nothing for a page with no web origin to name, a file or a blank page', () => {
    const { link, open, spend, log } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', null)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(spend).not.toHaveBeenCalled()
    expect(log.mock.calls[0]?.[0]).toMatch(/no web origin/)
  })

  it('leaves a line for the report that names the page and the reason, and quotes the link so it cannot add lines of its own', () => {
    const { link, log } = setup()
    link(TAB, 'orvint://settings', FROM)
    const line = log.mock.calls[0]?.[0] ?? ''
    expect(line).toContain(FROM)
    expect(line).toContain('"orvint://settings"')
    expect(line).toMatch(/^\[links\] /)
    link(TAB, 'orvint://GUI/a\nb [links] forged', FROM)
    expect(log.mock.calls[1]?.[0]).not.toContain('\n')
  })

  it('cuts a long link in its line', () => {
    const { link, log } = setup()
    link(TAB, `orvint://GUI/${'a'.repeat(3000)}`, FROM)
    expect((log.mock.calls[0]?.[0] ?? '').length).toBeLessThan(400)
  })

  it('says the first few refusals of a page and then one line that the rest are not told, so a page cannot fill the log', () => {
    const { link, log } = setup(false)
    for (let at = 0; at < LOGGED_REFUSALS_PER_ORIGIN + 20; at++) link(TAB, 'orvint://GUI/orivon.ipfs', FROM)
    expect(log).toHaveBeenCalledTimes(LOGGED_REFUSALS_PER_ORIGIN + 1)
    expect(log.mock.calls[LOGGED_REFUSALS_PER_ORIGIN]?.[0]).toMatch(/no more/)
    link(TAB, 'orvint://GUI/orivon.ipfs', 'https://other.example')
    expect(log).toHaveBeenCalledTimes(LOGGED_REFUSALS_PER_ORIGIN + 2)
  })
})
