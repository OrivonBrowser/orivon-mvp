import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { createContentRules } from '../content-rules.js'
import { createPopupBlocker } from '../popup-blocker.js'
import { POPUP_INPUT_WINDOW_MS } from '../popup-policy.js'
import { PopupBlocks } from '../popup-blocks.js'
import { SiteSettingsStore } from '../site-settings-store.js'
import { TabInteraction } from '../tab-interaction.js'

class FakeTab extends EventEmitter {
  input (type = 'mouseDown'): void { this.emit('input-event', {}, { type }) }
}

const PAGE = 'https://shop.example/cart'

function rig (options: { apps?: string[], popupsDefault?: 'allow' | 'block' } = {}) {
  let now = 10_000
  const store = new SiteSettingsStore(null)
  const rules = createContentRules({
    store,
    defaultFor: (kind) => kind === 'popups' ? options.popupsDefault ?? 'block' : 'allow',
    isApp: (origin) => options.apps?.includes(origin) === true
  })
  const interaction = new TabInteraction<FakeTab>(() => now)
  const blocks = new PopupBlocks<FakeTab>()
  const blocker = createPopupBlocker({ rules, interaction, blocks, clock: () => now })
  const tab = new FakeTab()
  blocker.watch(tab)
  return { store, blocker, blocks, tab, advance: (ms: number) => { now += ms } }
}

describe('the pop-up blocker', () => {
  it('blocks and lists a window a page opens with no input from the person', () => {
    const { blocker, blocks, tab } = rig()
    expect(blocker.check(tab, PAGE, 'https://ads.example/')).toBe(true)
    expect(blocks.list(tab)).toEqual(['https://ads.example/'])
  })

  it('lets through a window opened right after a real click or key press, and lists nothing', () => {
    const { blocker, blocks, tab } = rig()
    tab.input('mouseDown')
    expect(blocker.check(tab, PAGE, 'https://pay.example/')).toBe(false)
    expect(blocks.count(tab)).toBe(0)
  })

  it('lets one window through per input and blocks the rest', () => {
    const { blocker, blocks, tab } = rig()
    tab.input('keyDown')
    const verdicts = [1, 2, 3, 4, 5].map((n) => blocker.check(tab, PAGE, `https://w${String(n)}.example/`))
    expect(verdicts).toEqual([false, true, true, true, true])
    expect(blocks.count(tab)).toBe(4)
  })

  it('blocks a window opened long after the input', () => {
    const { blocker, tab, advance } = rig()
    tab.input('mouseDown')
    advance(POPUP_INPUT_WINDOW_MS + 1)
    expect(blocker.check(tab, PAGE, 'https://late.example/')).toBe(true)
  })

  it('never lets an input made in another tab open a window here', () => {
    const { blocker } = rig()
    const quiet = new FakeTab()
    const other = new FakeTab()
    blocker.watch(other)
    other.input('mouseDown')
    expect(blocker.check(quiet, PAGE, 'https://x.example/')).toBe(true)
  })

  it('lets a site the person allowed open windows at will, and blocks others', () => {
    const { blocker, store, tab } = rig()
    store.set('https://shop.example', 'popups', 'allow')
    expect(blocker.check(tab, PAGE, 'https://a.example/')).toBe(false)
    expect(blocker.check(tab, 'https://other.example/', 'https://a.example/')).toBe(true)
  })

  it('lets everything through when the default allows pop-ups, unless the site was set to block', () => {
    const { blocker, store, tab } = rig({ popupsDefault: 'allow' })
    expect(blocker.check(tab, PAGE, 'https://a.example/')).toBe(false)
    store.set('https://shop.example', 'popups', 'block')
    expect(blocker.check(tab, PAGE, 'https://a.example/')).toBe(true)
  })

  it('lets an app open a window with no click, until its own site is set to Block', () => {
    const { blocker, store, tab } = rig({ apps: ['https://app.example'] })
    expect(blocker.check(tab, 'https://app.example/', 'https://a.example/')).toBe(false)
    expect(blocker.check(tab, 'about:blank', 'https://x.example/', () => 'https://app.example/')).toBe(false)
    store.set('https://app.example', 'popups', 'block')
    expect(blocker.check(tab, 'https://app.example/', 'https://a.example/')).toBe(true)
  })

  it('leaves every page that is not a website alone', () => {
    const { blocker, blocks, tab } = rig()
    for (const opener of ['orivon://settings/', 'chrome-extension://abc/p.html', 'file:///a.html']) {
      expect(blocker.check(tab, opener, 'https://a.example/')).toBe(false)
    }
    expect(blocks.count(tab)).toBe(0)
  })

  it('starts watching a tab it was not told of, so the first open is judged and the next input counts', () => {
    const { blocker, tab } = rig()
    const late = new FakeTab()
    expect(blocker.check(late, PAGE, 'https://a.example/')).toBe(true)
    late.input('mouseDown')
    expect(blocker.check(late, PAGE, 'https://a.example/')).toBe(false)
    expect(tab.listenerCount('input-event')).toBe(1)
  })
})

describe('the person\'s own input, read apart from the verdict', () => {
  it('is true right after a click or key press and false before one, or long after', () => {
    const { blocker, tab, advance } = rig()
    expect(blocker.personInput(tab)).toBe(false)
    tab.input('mouseDown')
    expect(blocker.personInput(tab)).toBe(true)
    advance(POPUP_INPUT_WINDOW_MS + 1)
    expect(blocker.personInput(tab)).toBe(false)
  })

  it('spends nothing when read, and is spent by `spendInput` or by the window the verdict let through', () => {
    const { blocker, tab } = rig()
    tab.input('keyDown')
    expect(blocker.personInput(tab)).toBe(true)
    expect(blocker.personInput(tab)).toBe(true)
    blocker.spendInput(tab)
    expect(blocker.personInput(tab)).toBe(false)
    tab.input('mouseDown')
    expect(blocker.check(tab, PAGE, 'https://pay.example/')).toBe(false)
    expect(blocker.personInput(tab)).toBe(false)
  })

  it('gives the input back when the open it was spent for is refused, so the click still counts for another window', () => {
    const { blocker, tab } = rig()
    tab.input('mouseDown')
    const giveBack = blocker.spendInput(tab)
    expect(blocker.personInput(tab)).toBe(false)
    giveBack()
    expect(blocker.personInput(tab)).toBe(true)
  })

  it('is read before the verdict spends it, so one click is the person\'s and the second open is the page\'s', () => {
    const { blocker, tab } = rig({ popupsDefault: 'allow' })
    tab.input('mouseDown')
    const first = blocker.personInput(tab)
    blocker.check(tab, PAGE, 'https://a.example/')
    expect([first, blocker.personInput(tab)]).toEqual([true, false])
  })
})

describe('the pop-up blocker for a tab still at a blank or blob: address', () => {
  it('applies the rule of the site that opened it', () => {
    const { blocker, blocks, tab } = rig()
    expect(blocker.check(tab, 'about:blank', 'https://ads.example/', () => PAGE)).toBe(true)
    expect(blocker.check(tab, `blob:${PAGE.slice(0, 'https://shop.example'.length)}/uuid`, 'https://ads2.example/')).toBe(true)
    expect([...blocks.list(tab)].sort()).toEqual(['https://ads.example/', 'https://ads2.example/'])
  })

  it('follows a site told to allow pop-ups', () => {
    const { blocker, store, tab } = rig()
    store.set('https://shop.example', 'popups', 'allow')
    expect(blocker.check(tab, 'about:blank', 'https://pay.example/', () => PAGE)).toBe(false)
  })

  it('gets the default when no opener can be read', () => {
    const { blocker, tab } = rig()
    expect(blocker.check(tab, 'about:blank', 'https://ads.example/', () => undefined)).toBe(true)
    expect(blocker.check(tab, '', 'https://ads.example/')).toBe(true)
    const open = rig({ popupsDefault: 'allow' })
    expect(open.blocker.check(open.tab, 'about:blank', 'https://ads.example/', () => undefined)).toBe(false)
  })

  it('leaves a blank popup of a shell page and an ordinary page as they were', () => {
    const { blocker, tab } = rig()
    expect(blocker.check(tab, 'orivon://settings/', 'https://x.example/', () => undefined)).toBe(false)
    const ordinary = rig()
    expect(ordinary.blocker.check(ordinary.tab, 'https://other.example/', 'https://x.example/', () => 'https://shop.example/')).toBe(true)
  })
})
