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
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM, true)).toBe(true)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith('orivon.ipfs', TAB)
    expect(log).not.toHaveBeenCalled()
  })

  it('passes nothing but the name: the page, its origin and the rest of the link are not handed on', () => {
    const { link, open } = setup()
    link(TAB, 'orvint://gui/com.example.prices/', FROM, true)
    expect(open.mock.calls[0]).toEqual(['com.example.prices', TAB])
  })

  it('spends the press: a second link needs a second press', () => {
    const { link, open, spend } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM, true)).toBe(true)
    expect(link(TAB, 'orvint://GUI/orivon.swarm', FROM, true)).toBe(false)
    expect(spend).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('gives the press back when the page could not be opened, so the person need not press again', () => {
    const { link, open, log, giveBack, state } = setup()
    open.mockImplementation(() => { throw new Error('no window') })
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM, true)).toBe(false)
    expect(giveBack).toHaveBeenCalledTimes(1)
    expect(state.fresh).toBe(true)
    expect(log.mock.calls.join('\n')).toMatch(/could not open/)
  })
})

describe('a link that is refused', () => {
  it('opens nothing and spends nothing when the page was not pressed, a script having fired the link', () => {
    const { link, open, spend, log } = setup(false)
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM, true)).toBe(false)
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
    expect(link(TAB, url, FROM, true)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(spend).not.toHaveBeenCalled()
  })

  it('opens nothing, spends no press and says why when a frame of another site gave the link, though the page itself was pressed', () => {
    const { link, open, spend, log, state } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM, false)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(spend).not.toHaveBeenCalled()
    expect(state.fresh).toBe(true)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]?.[0]).toMatch(/frame of another site/)
    expect(log.mock.calls[0]?.[0]).toContain(FROM)
  })

  it('leaves the press to the page itself: a link from a frame of another site does not use it up, and the page\'s own link after it opens', () => {
    const { link, open, spend } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.swarm', FROM, false)).toBe(false)
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', FROM, true)).toBe(true)
    expect(spend).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith('orivon.ipfs', TAB)
  })

  it('counts a refusal for a frame of another site with the page\'s others, so it cannot fill the log either', () => {
    const { link, log } = setup()
    for (let at = 0; at < LOGGED_REFUSALS_PER_ORIGIN + 20; at++) link(TAB, 'orvint://GUI/orivon.ipfs', FROM, false)
    expect(log).toHaveBeenCalledTimes(LOGGED_REFUSALS_PER_ORIGIN + 1)
  })

  it('opens nothing for a page with no web origin to name, a file or a blank page', () => {
    const { link, open, spend, log } = setup()
    expect(link(TAB, 'orvint://GUI/orivon.ipfs', null, true)).toBe(false)
    expect(open).not.toHaveBeenCalled()
    expect(spend).not.toHaveBeenCalled()
    expect(log.mock.calls[0]?.[0]).toMatch(/no web origin/)
  })

  it('leaves a line for the report that names the page and the reason, and quotes the link so it cannot add lines of its own', () => {
    const { link, log } = setup()
    link(TAB, 'orvint://settings', FROM, true)
    const line = log.mock.calls[0]?.[0] ?? ''
    expect(line).toContain(FROM)
    expect(line).toContain('"orvint://settings"')
    expect(line).toMatch(/^\[links\] /)
    link(TAB, 'orvint://GUI/a\nb [links] forged', FROM, true)
    expect(log.mock.calls[1]?.[0]).not.toContain('\n')
  })

  it('cuts a long link in its line', () => {
    const { link, log } = setup()
    link(TAB, `orvint://GUI/${'a'.repeat(3000)}`, FROM, true)
    expect((log.mock.calls[0]?.[0] ?? '').length).toBeLessThan(400)
  })

  it('says the first few refusals of a page and then one line that the rest are not told, so a page cannot fill the log', () => {
    const { link, log } = setup(false)
    for (let at = 0; at < LOGGED_REFUSALS_PER_ORIGIN + 20; at++) link(TAB, 'orvint://GUI/orivon.ipfs', FROM, true)
    expect(log).toHaveBeenCalledTimes(LOGGED_REFUSALS_PER_ORIGIN + 1)
    expect(log.mock.calls[LOGGED_REFUSALS_PER_ORIGIN]?.[0]).toMatch(/no more/)
    link(TAB, 'orvint://GUI/orivon.ipfs', 'https://other.example', true)
    expect(log).toHaveBeenCalledTimes(LOGGED_REFUSALS_PER_ORIGIN + 2)
  })
})
