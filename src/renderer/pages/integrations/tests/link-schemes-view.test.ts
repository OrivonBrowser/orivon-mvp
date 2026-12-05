import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import type { PageContext, Snapshot, TypeInfo } from '../types.js'
import { linkSchemesView } from '../views/link-schemes.js'
import { PAYMENTS_INSTALL, PAYMENTS_ROW, SEEDBOX_ROW, choose, snapshotOf } from './link-schemes-support.js'
import type { Change } from './link-schemes-support.js'

// There is no DOM under vitest: a document that builds elements and text is enough to read the page back.
beforeEach(() => {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new FakeNode(tag),
    createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
    createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
    getElementById: () => null
  })
  vi.stubGlobal('window', {})
})
afterEach(() => {
  linkSchemesView.leave?.()
  vi.unstubAllGlobals()
})

/** The snapshot with an installed integration that opens `bitcoin:` links, which the browser has no row of its own for. */
const paying = (changes: readonly Change[] = []): Snapshot => snapshotOf(changes, true, [PAYMENTS_INSTALL])

const INFO: TypeInfo = { type: 'link-scheme', label: 'Link schemes', blurb: 'Links.' }

interface Moves {
  readonly navigated: Array<[string, boolean | undefined]>
  readonly said: string[]
  readonly sent: Array<[string, object]>
  refreshed: number
}

/** The context of a page whose registry answers every request with `reply`. */
function context (snapshot: Snapshot, moves: Moves, reply: { ok: boolean, reason?: string } = { ok: true }, isPrivate = false): PageContext {
  return {
    snapshot,
    isPrivate,
    canAddFromSite: true,
    canFindOne: false,
    keepRows: false,
    announce: (words: string) => { moves.said.push(words) },
    say: (words: string | null) => { if (words !== null) moves.said.push(`say: ${words}`) },
    refresh: () => { moves.refreshed += 1 },
    repaint: () => {},
    holdRedraws: () => () => {},
    request: async (type: string, body?: object) => { moves.sent.push([type, body ?? {}]); return reply },
    navigate: (path: string, stay?: boolean) => { moves.navigated.push([path, stay]) }
  } as unknown as PageContext
}

const moves = (): Moves => ({ navigated: [], said: [], sent: [], refreshed: 0 })

function draw (snapshot: Snapshot, scheme?: string, seen: Moves = moves(), reply?: { ok: boolean, reason?: string }, isPrivate = false): { root: FakeNode, seen: Moves } {
  const root = new FakeNode('div')
  linkSchemesView.render(root as unknown as HTMLElement, INFO, context(snapshot, seen, reply, isPrivate), { view: 'type', type: 'link-scheme', ...(scheme === undefined ? {} : { scheme }) })
  return { root, seen }
}

const lines = (root: FakeNode): FakeNode[] => root.querySelectorAll('.ls-line')
const radios = (root: FakeNode): FakeNode[] => root.querySelectorAll('.ls-opt')
const cards = (root: FakeNode): FakeNode[] => root.querySelectorAll('.ls-opt-wrap')
const nameOf = (line: FakeNode): string => line.querySelector('.ls-name')?.textContent ?? ''
const flush = async (): Promise<void> => { await new Promise((done) => { setTimeout(done, 0) }) }

describe('the schemes at the left', () => {
  it('are one line each in the order main listed them, with the choice they have now and a link to their own address', () => {
    const { root } = draw(paying([choose('bitcoin', 'orivon', PAYMENTS_ROW)]))
    expect(lines(root).map(nameOf)).toEqual(['magnet:', 'bitcoin:', 'nostr:', 'mailto:'])
    expect(lines(root).map((line) => line.querySelector('.ls-text')?.kids[1]?.textContent)).toEqual(['Ask each time', 'Open through Orivon', 'Ask each time', 'Ask each time'])
    expect(lines(root).map((line) => (line as unknown as { href: string }).href)).toEqual([
      '/integrations/type/link-scheme?scheme=magnet',
      '/integrations/type/link-scheme?scheme=bitcoin',
      '/integrations/type/link-scheme?scheme=nostr',
      '/integrations/type/link-scheme?scheme=mailto'
    ])
    expect(lines(root).map((line) => line.attrs.get('aria-label'))).toEqual(['magnet:, Ask each time', 'bitcoin:, Open through Orivon', 'nostr:, Ask each time', 'mailto:, Ask each time'])
  })

  it('mark the chosen scheme as the current one: the first when the address names none, the named one otherwise', () => {
    expect(lines(draw(snapshotOf()).root).map((line) => line.attrs.get('aria-current') ?? null)).toEqual(['true', null, null, null])
    expect(lines(draw(snapshotOf(), 'nostr').root).map((line) => line.attrs.get('aria-current') ?? null)).toEqual([null, null, 'true', null])
    expect(lines(draw(snapshotOf(), 'gone').root).map((line) => line.attrs.get('aria-current') ?? null)).toEqual(['true', null, null, null])
  })

  it('give the keyboard back to their own line after a redraw', () => {
    const { root } = draw(snapshotOf())
    expect(lines(root).map((line) => line.dataset['focus'])).toEqual(['scheme:magnet', 'scheme:bitcoin', 'scheme:nostr', 'scheme:mailto'])
    expect(lines(root).every((line) => line.attrs.get('aria-controls') === 'scheme-detail')).toBe(true)
  })

  it('choose the scheme on a press, staying where the page is, and say it to a screen reader', () => {
    const seen = moves()
    const { root } = draw(snapshotOf(), undefined, seen)
    let prevented = false
    ;(lines(root)[2] as unknown as { onclick: (event: { preventDefault: () => void }) => void }).onclick({ preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    expect(seen.navigated).toEqual([['/integrations/type/link-scheme?scheme=nostr', true]])
    expect(seen.said).toEqual(['nostr:, Ask each time'])
  })

  it('draw the mark of the integration that opens a scheme whose links open through Orivon, and a glyph for the other choices', () => {
    const { root } = draw(paying([choose('magnet', 'orivon', SEEDBOX_ROW), choose('bitcoin', 'orivon', PAYMENTS_ROW), choose('nostr', 'system')]))
    const tiles = lines(root).map((line) => line.querySelectorAll('.ls-mk').length)
    expect(tiles).toEqual([1, 1, 0, 0])
  })

  it('say nothing is here yet when main lists no scheme', () => {
    const root = new FakeNode('div')
    linkSchemesView.render(root as unknown as HTMLElement, INFO, context({ rows: [], groups: [], gaps: [] }, moves()), { view: 'type', type: 'link-scheme' })
    expect(root.querySelector('.empty-state')?.textContent).toBe('Nothing here yet')
    expect(lines(root)).toEqual([])
  })
})

describe('the chosen scheme at the right', () => {
  it('names the scheme, what it opens, and the three choices as a radio group labelled by the question', () => {
    const { root } = draw(snapshotOf())
    expect(root.querySelector('.ls-scheme')?.textContent).toBe('magnet:')
    expect(root.querySelector('.ls-serves')?.textContent).toBe('What it opensLinks that start a file download from a peer-to-peer network.')
    const group = root.querySelector('.ls-choices') as FakeNode
    expect(group.attrs.get('role')).toBe('radiogroup')
    expect(group.attrs.get('aria-labelledby')).toBe('scheme-choices')
    expect(root.querySelector('.ls-sub')?.kids[0]?.textContent).toBe('When a magnet: link is clicked')
    expect(radios(root).map((radio) => radio.querySelector('.ls-ox')?.kids[0]?.textContent)).toEqual(['Ask each time', 'Open through Orivon', 'Don\'t open through Orivon'])
  })

  it('checks the choice in use, puts that one in the tab order and says what the next link does under each', () => {
    const { root } = draw(snapshotOf())
    expect(radios(root).map((radio) => radio.attrs.get('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(radios(root).map((radio) => radio.tabIndex)).toEqual([0, -1, -1])
    expect(radios(root).map((radio) => radio.attrs.get('role'))).toEqual(['radio', 'radio', 'radio'])
    expect(radios(root).map((radio) => radio.attrs.get('aria-label'))).toEqual(['Ask each time for magnet:', 'Open through Orivon for magnet:', 'Don\'t open through Orivon for magnet:'])
    expect(radios(root).map((radio) => radio.querySelector('.ls-ox')?.kids[1]?.textContent)).toEqual([
      'The next magnet: link asks first, offering each site that opens such links, then Open with your system\'s app, then Cancel.',
      'The next magnet: link opens in the integration below.',
      'The next magnet: link goes straight to your system\'s app, without asking.'
    ])
    expect(cards(root).map((card) => card.classes.has('on'))).toEqual([true, false, false])
  })

  it('carries Default on the choice a scheme starts with, whatever it has chosen now', () => {
    const asked = draw(snapshotOf([choose('magnet', 'system')])).root
    expect(radios(asked).map((radio) => radio.querySelectorAll('.ls-chip').length)).toEqual([1, 0, 0])
    const through = draw(paying([choose('bitcoin', 'orivon', PAYMENTS_ROW)]), 'bitcoin').root
    expect(radios(through).map((radio) => radio.querySelectorAll('.ls-chip').length)).toEqual([1, 0, 0])
  })

  it('says what happens to a link now under the choices', () => {
    expect(draw(snapshotOf()).root.querySelector('.ls-foot')?.textContent).toBe('The browser asks each time, so nothing opens until you pick.')
    expect(draw(paying([choose('bitcoin', 'orivon', PAYMENTS_ROW)]), 'bitcoin').root.querySelector('.ls-foot')?.textContent).toBe('The integration opens the link inside Orivon, without asking.')
    expect(draw(snapshotOf([choose('mailto', 'system')]), 'mailto').root.querySelector('.ls-foot')?.textContent).toBe('The link leaves Orivon and opens in your system\'s app, without asking.')
  })

  it('draws the PATH strip of the chosen scheme above both', () => {
    const { root } = draw(snapshotOf([choose('nostr', 'system')]), 'nostr')
    expect(root.querySelector('.path-strip')?.attrs.get('aria-label')).toBe('Path of a request: You click a nostr: link, Don\'t open through Orivon, so it opens in your system\'s app.')
    expect(root.querySelectorAll('.path-word').map((word) => word.textContent)).toEqual(['nostr:', 'Don\'t open through Orivon', 'opens in your system\'s app'])
  })

  it('says a scheme a protocol serves as an address is opened by the browser, in the words main wrote', () => {
    const snapshot = snapshotOf()
    const claimed: Snapshot = { ...snapshot, groups: snapshot.groups.map((group) => group.type === 'link-scheme' && group.key === 'magnet' ? { ...group, note: 'Opens in the browser through Protocols' } : group) }
    expect(draw(claimed).root.querySelector('.group-note')?.textContent).toBe('Opens in the browser through Protocols')
    expect(draw(snapshotOf()).root.querySelectorAll('.group-note')).toEqual([])
  })
})

describe('the integration that opens a scheme', () => {
  it('is named under Open through Orivon as a link to its own page, with a pick among them when several can', () => {
    const { root } = draw(snapshotOf())
    const ix = root.querySelector('.ls-ix') as FakeNode
    const link = ix.querySelector('.ls-ix-name') as FakeNode
    expect(link.textContent).toBe('Torrent')
    expect((link as unknown as { href: string }).href).toBe('/integrations/entry/https%3A%2F%2Fsite.example%23torrent')
    const pick = ix.querySelector('.ls-pick') as FakeNode
    expect(pick.attrs.get('aria-label')).toBe('Integration that opens magnet: links')
    expect(pick.kids.map((option) => option.textContent)).toEqual(['Torrent', 'Seedbox'])
  })

  it('is the one in use when the choice is Open through Orivon', () => {
    const { root } = draw(snapshotOf([choose('magnet', 'orivon', SEEDBOX_ROW)]))
    expect(root.querySelector('.ls-ix-name')?.textContent).toBe('Seedbox')
    expect(radios(root).map((radio) => radio.attrs.get('aria-checked'))).toEqual(['false', 'true', 'false'])
  })

  it('has no pick when one integration opens the scheme, and is the one installed for bitcoin:', () => {
    const { root } = draw(paying(), 'bitcoin')
    expect(root.querySelector('.ls-ix-name')?.textContent).toBe('Payment sheet')
    expect(root.querySelectorAll('.ls-pick')).toEqual([])
  })

  it('opens its own page on a press on its name', () => {
    const seen = moves()
    const { root } = draw(snapshotOf(), undefined, seen)
    let prevented = false
    ;(root.querySelector('.ls-ix-name') as unknown as { onclick: (event: { preventDefault: () => void }) => void }).onclick({ preventDefault: () => { prevented = true } })
    expect(prevented).toBe(true)
    expect(seen.navigated).toEqual([['/integrations/entry/https%3A%2F%2Fsite.example%23torrent', undefined]])
  })

  it('says why Orivon turned the integration in use off, and what is wrong with one that fails', () => {
    const base = snapshotOf([choose('magnet', 'orivon')])
    const turnedOff: Snapshot = { ...base, rows: base.rows.map((row) => row.name === 'Torrent' ? { ...row, turnedOff: 'it was found unsafe' } : row) }
    expect(draw(turnedOff).root.querySelector('.ls-ix-note')?.textContent).toBe('Turned off by Orivon: it was found unsafe')
    expect(draw(turnedOff).root.querySelector('.ls-foot')?.textContent).toBe('No integration can open these links now. Choose how they should open.')
    const failing: Snapshot = { ...base, rows: base.rows.map((row) => row.name === 'Torrent' ? { ...row, health: { status: 'failing' as const, reason: 'no answer' } } : row) }
    expect(draw(failing).root.querySelector('.ls-ix-note')?.textContent).toBe('Failing: no answer')
  })
})

describe('a scheme nothing opens', () => {
  it('disables Open through Orivon, says no integration opens it yet, and offers Add from a site', () => {
    const { root } = draw(snapshotOf(), 'nostr')
    const open = radios(root)[1] as FakeNode
    expect((open as unknown as { disabled: boolean }).disabled).toBe(true)
    expect(open.attrs.get('aria-label')).toBe('Open through Orivon for nostr:, not available yet')
    expect(open.querySelector('.ls-ox')?.kids[1]?.textContent).toBe('No integration opens nostr: links yet')
    expect(cards(root)[1]?.classes.has('dis')).toBe(true)
    expect(cards(root)[1]?.querySelectorAll('.add-from-site')).toHaveLength(1)
    expect(root.querySelectorAll('.ls-ix')).toEqual([])
    expect(radios(root).map((radio) => radio.tabIndex)).toEqual([0, -1, -1])
  })

  it('hides Add from a site in a private window, which adds nothing', () => {
    const { root } = draw(snapshotOf(), 'nostr', moves(), undefined, true)
    expect((root.querySelector('.add-from-site') as FakeNode).hidden).toBe(true)
  })

  it('leaves Add from a site out of a choice that something opens', () => {
    expect(draw(snapshotOf()).root.querySelectorAll('.add-from-site')).toEqual([])
  })

  it('does not send a press on the choice that cannot be picked', async () => {
    const { root, seen } = draw(snapshotOf(), 'nostr')
    radios(root)[1]?.fire('click')
    await flush()
    expect(seen.sent).toEqual([])
  })
})

describe('a choice', () => {
  it('sends setLinkChoice with the scheme and the choice on a press, reads the registry again and says it', async () => {
    const { root, seen } = draw(snapshotOf())
    radios(root)[2]?.fire('click')
    await flush()
    expect(seen.sent).toEqual([['setLinkChoice', { scheme: 'magnet', choice: 'system' }]])
    expect(seen.refreshed).toBe(1)
    expect(seen.said).toEqual(['Don\'t open through Orivon for magnet: links'])
  })

  it('names the integration shown for Open through Orivon, so the page asks for what it says', async () => {
    const { root, seen } = draw(snapshotOf())
    radios(root)[1]?.fire('click')
    await flush()
    expect(seen.sent).toEqual([['setLinkChoice', { scheme: 'magnet', choice: 'orivon', id: 'https://site.example#torrent' }]])
  })

  it('sends nothing for the choice already in use', async () => {
    const { root, seen } = draw(snapshotOf())
    radios(root)[0]?.fire('click')
    await flush()
    expect(seen.sent).toEqual([])
  })

  it('sends the integration picked among those that open the scheme, as the choice Open through Orivon', async () => {
    const { root, seen } = draw(snapshotOf())
    const pick = root.querySelector('.ls-pick') as FakeNode
    pick.value = 'https://seedbox.example#seedbox'
    pick.fire('change')
    await flush()
    expect(seen.sent).toEqual([['setLinkChoice', { scheme: 'magnet', choice: 'orivon', id: SEEDBOX_ROW }]])
    pick.value = 'https://site.example#torrent'
    pick.fire('change')
    await flush()
    expect(seen.sent).toHaveLength(1)
  })

  it('says why main refused it, and reads the registry again so the page shows what main holds', async () => {
    const { root, seen } = draw(snapshotOf(), undefined, moves(), { ok: false, reason: 'turned-off' })
    radios(root)[2]?.fire('click')
    await flush()
    expect(seen.said).toEqual(['say: Orivon turned this off, so it cannot be turned on.'])
    expect(seen.refreshed).toBe(1)
  })
})

describe('the arrow keys over the choices', () => {
  const press = async (root: FakeNode, at: number, key: string): Promise<{ prevented: boolean }> => {
    let prevented = false
    radios(root)[at]?.fire('keydown', { key, preventDefault: () => { prevented = true } })
    await flush()
    return { prevented }
  }

  it('move to the next choice that can be picked, give it the keyboard and choose it', async () => {
    const { root, seen } = draw(snapshotOf())
    const focused: string[] = []
    radios(root).forEach((radio, at) => { (radio as unknown as { focus: () => void }).focus = () => { focused.push(String(at)) } })
    expect((await press(root, 0, 'ArrowDown')).prevented).toBe(true)
    expect(focused).toEqual(['1'])
    expect(seen.sent).toEqual([['setLinkChoice', { scheme: 'magnet', choice: 'orivon', id: 'https://site.example#torrent' }]])
  })

  it('go back with Up and Left and forward with Right, and wrap at the ends', async () => {
    const { root, seen } = draw(snapshotOf())
    radios(root).forEach((radio) => { (radio as unknown as { focus: () => void }).focus = () => {} })
    await press(root, 0, 'ArrowUp')
    await press(root, 0, 'ArrowLeft')
    await press(root, 2, 'ArrowRight')
    // Right from the last choice wraps to asking, which is the choice in use, so it sends nothing.
    expect(seen.sent.map(([, body]) => (body as { choice: string }).choice)).toEqual(['system', 'system'])
  })

  it('step past the choice that cannot be picked', async () => {
    const { root, seen } = draw(snapshotOf(), 'nostr')
    const focused: string[] = []
    radios(root).forEach((radio, at) => { (radio as unknown as { focus: () => void }).focus = () => { focused.push(String(at)) } })
    await press(root, 0, 'ArrowDown')
    expect(focused).toEqual(['2'])
    expect(seen.sent).toEqual([['setLinkChoice', { scheme: 'nostr', choice: 'system' }]])
  })

  it('leave every other key to the browser', async () => {
    const { root, seen } = draw(snapshotOf())
    expect((await press(root, 0, 'a')).prevented).toBe(false)
    expect(seen.sent).toEqual([])
  })
})

describe('a verdict that lands', () => {
  it('is drawn where the mark of the integration in use stands, with nothing replaced', () => {
    const snapshot = snapshotOf()
    const { root } = draw(snapshot)
    const slot = root.querySelector('.row-marks') as FakeNode
    expect(linkSchemesView.remark?.(snapshot, INFO)).toBe(true)
    expect(root.querySelector('.row-marks')).toBe(slot)
  })

  it('is not drawn in place when the row it belongs to is gone, and the page draws again', () => {
    const snapshot = snapshotOf()
    draw(snapshot)
    expect(linkSchemesView.remark?.({ ...snapshot, rows: snapshot.rows.filter((row) => row.name !== 'Torrent') }, INFO)).toBe(false)
  })

  it('has nothing to draw while no integration opens the chosen scheme', () => {
    draw(snapshotOf(), 'nostr')
    expect(linkSchemesView.remark?.(snapshotOf(), INFO)).toBe(true)
  })
})
