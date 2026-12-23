// Which link a package's own page may open in a tab, and what opening it grants the tab.
import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { spendReturnPass } from '../../sessions/own-port-question.js'
import { linkCovered, openPressedLinks } from '../package-gui-links.js'

const PRINCIPAL = 'https://app.example#viewer' as never

describe('linkCovered', () => {
  it.each([
    ['https://auth.example.com/authorize?x=1', ['auth.example.com:443']],
    ['https://auth.example.com:8443/', ['auth.example.com:8000-9000']],
    ['https://AUTH.example.com/', ['auth.example.com:*']],
    ['https://anything.example.org/', ['*:443']],
    ['https://93.184.216.34/', ['93.184.216.34:443']],
    ['https://[2606:4700:4700::1111]/', ['[2606:4700:4700::1111]:443']]
  ])('covers %s under %j', (url, patterns) => {
    expect(linkCovered(url, patterns)).toBe(true)
  })

  it.each([
    ['http://auth.example.com/', ['auth.example.com:*']],
    ['ipfs://auth.example.com/', ['*:*']],
    ['https://user:secret@auth.example.com/', ['auth.example.com:443']],
    ['https://other.example.com/', ['auth.example.com:443']],
    ['https://sub.auth.example.com/', ['auth.example.com:443']],
    ['https://auth.example.com:444/', ['auth.example.com:443']],
    ['https://127.0.0.1/', ['*:443']],
    ['https://192.168.1.1/', ['*:443']],
    ['https://localhost/', ['*:443']],
    ['https://router/', ['*:443']],
    ['https://nas.local/', ['*:443']],
    ['https://auth.example.com/', ['*.example.com:443']],
    ['https://auth.example.com/', []],
    ['not a url', ['*:*']]
  ])('does not cover %s under %j', (url, patterns) => {
    expect(linkCovered(url, patterns)).toBe(false)
  })
})

/** A page and the tabs it opens, with a clock the test moves. */
function rig (patterns: readonly string[] | null = ['auth.example.com:443']) {
  const mainFrame = {}
  const page = Object.assign(new EventEmitter(), { mainFrame, ipc: new EventEmitter() })
  const opened: Array<{ url: string, tab: EventEmitter & { id: number } }> = []
  const clock = { now: 1_000 }
  openPressedLinks(page as never, PRINCIPAL, { connectPatterns: () => patterns ?? undefined, ownPorts: () => new Set([20_950]) }, (url) => {
    const tab = Object.assign(new EventEmitter(), { id: 100 + opened.length })
    opened.push({ url, tab })
    return tab
  }, () => clock.now)
  const press = (type = 'mouseDown'): void => { page.emit('input-event', {}, { type }) }
  const open = (url: unknown = 'https://auth.example.com/', senderFrame: unknown = mainFrame): void => { page.ipc.emit('orivon-integration-gui:link', { senderFrame }, url) }
  const back = (id: number): boolean => spendReturnPass({ url: 'http://127.0.0.1:20950/', resourceType: 'mainFrame', webContentsId: id })
  return { page, opened, clock, press, open, back }
}

describe('openPressedLinks', () => {
  it('opens a covered address the page asks for after a press, one tab to a press', () => {
    const { opened, press, open } = rig()
    press()
    open()
    open()
    expect(opened.map((each) => each.url)).toEqual(['https://auth.example.com/'])
  })

  it('opens a pressed link that would navigate the page itself', () => {
    const { page, opened, press } = rig()
    press('keyDown')
    page.emit('will-frame-navigate', { url: 'https://auth.example.com/', isMainFrame: true })
    expect(opened).toHaveLength(1)
  })

  it('opens nothing unpressed, long after a press, uncovered, ungranted, or asked by a frame', () => {
    const unpressed = rig()
    unpressed.open()
    unpressed.page.emit('will-frame-navigate', { url: 'https://auth.example.com/', isMainFrame: true })
    unpressed.press('mouseMove')
    unpressed.open()
    const late = rig()
    late.press()
    late.clock.now += 60_000
    late.open()
    const uncovered = rig()
    uncovered.press()
    uncovered.open('https://other.example.com/')
    const ungranted = rig(null)
    ungranted.press()
    ungranted.open()
    const framed = rig()
    framed.press()
    framed.open('https://auth.example.com/', {})
    framed.open(42)
    framed.page.emit('will-frame-navigate', { url: 'https://auth.example.com/', isMainFrame: false })
    for (const each of [unpressed, late, uncovered, ungranted, framed]) expect(each.opened).toEqual([])
  })

  it('gives the tab it opened one return, which ends with the tab', () => {
    const { opened, press, open, back } = rig()
    press()
    open()
    press()
    open()
    const [first, second] = opened
    expect(back(first?.tab.id ?? 0)).toBe(true)
    second?.tab.emit('destroyed')
    expect(back(second?.tab.id ?? 0)).toBe(false)
  })
})
