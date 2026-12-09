// What the visual specs of the wallet's additions to the consent question share: the fixture rects the audit ignores, the Ethereum offer and
// the short windows the card is held to, the schemes a spec runs in, and the helpers that capture a state, check that a question's card stays
// inside its view and keep its last line in reach.
import { ACCOUNT_NAME } from '../../src/packages/wallet/integration/declaration.js'
import { captureState, checkState, prepareWindow, type Check, type Rect, type StateSpec } from './qa-visual.js'
import type { ElectronApplication, Page } from 'playwright'
import { codeGrantQuestion } from '../../src/main/consent/code-grant-words.js'
import type { CodeGrantContent, WalletAdditions } from '../../src/main/consent/code-grant-words.js'

/** The address text of a fixture page: its port changes on every run. */
export const FIXTURE_ADDRESS: Rect = { x: 240, y: 44, width: 260, height: 24 }
/** The title of the page that changes an address names the fixture site, whose port is different on every run. */
export const FIXTURE_TITLE: Rect = { x: 252, y: 86, width: 345, height: 24 }
export const ETH_ADDRESS_0 = '0x9858Ef…aEda94'
export const LEGACY_ADDRESS = '0xB8Fd42…45FD6A'
export const BTC_ADDRESS_0 = 'bc1qcr8t…306fyu'

/** The wallet's offer for an Ethereum code: the address, an address of its own, and three lists the address may come from. */
export const ETH_WALLET: WalletAdditions = {
  lines: [`Address: ${ETH_ADDRESS_0} (Main account)`],
  separateLabel: 'Use a separate address for this site',
  lists: {
    selected: 'builtin:eth-metamask',
    offers: [
      { id: 'builtin:eth-metamask', label: 'Ethereum (MetaMask path)', address: ETH_ADDRESS_0 },
      { id: 'builtin:eth-ledger-live', label: 'Ledger Live path', address: ETH_ADDRESS_0 },
      { id: 'builtin:eth-legacy', label: 'Legacy path', address: LEGACY_ADDRESS }
    ]
  }
}

/** What a 1024 by 768 screen leaves a window: the 737 px of content a macOS frame has under a Dock. */
export const SHORT_WINDOW = { width: 1280, height: 737 }
/** A window far shorter than any screen's, where the card has to give up much more than a few pixels. */
export const VERY_SHORT_WINDOW = { width: 1280, height: 480 }

export const requested = (process.env['ORIVON_QA_SCHEMES'] ?? 'light,dark').split(',').map((s) => s.trim())
export const SCHEMES = requested.filter((s): s is 'light' | 'dark' => s === 'light' || s === 'dark')
if (SCHEMES.length === 0 || SCHEMES.length !== requested.length) {
  throw new Error(`ORIVON_QA_SCHEMES must list "light" and/or "dark", comma-separated; got "${process.env['ORIVON_QA_SCHEMES'] ?? ''}"`)
}

export async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app)
  checkState(check, await captureState(app, name, spec))
}

/** The panel's card sits whole inside its own view: nothing is clipped at an edge and nothing scrolls. */
export async function panelFits (panel: Page): Promise<{ fits: boolean, detail: string }> {
  const m = await panel.evaluate(() => {
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const root = document.documentElement
    return { left: card.left, top: card.top, right: window.innerWidth - card.right, bottom: window.innerHeight - card.bottom, scrolls: root.scrollHeight > root.clientHeight || root.scrollWidth > root.clientWidth }
  })
  return { fits: m.left >= 0 && m.top >= 0 && m.right >= 0 && m.bottom >= 0 && !m.scrolls, detail: JSON.stringify(m) }
}

/** What the card shows of itself in the view it has: how tall both are, how far its words scroll, and which buttons cannot be pressed where they stand. */
export async function reach (panel: Page): Promise<{ view: number, card: number, scrolls: number, unreachable: string[] }> {
  return await panel.evaluate(() => {
    const view = window.innerHeight
    const card = (document.querySelector('.q') as HTMLElement).getBoundingClientRect()
    const body = document.querySelector('.q-body') as HTMLElement
    const unreachable = [...document.querySelectorAll<HTMLElement>('.q .btn-row .btn')].filter((button) => {
      const box = button.getBoundingClientRect()
      if (box.top < 0 || box.bottom > view) return true
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
      return hit === null || !button.contains(hit)
    }).map((button) => button.textContent ?? '')
    return { view, card: card.height, scrolls: body.scrollHeight - body.clientHeight, unreachable }
  })
}

/** Scrolls the card's words to their end, and says whether the last line of them is whole inside the box that scrolls. */
export async function lastLineInReach (panel: Page): Promise<boolean> {
  return await panel.evaluate(() => {
    const body = document.querySelector('.q-body') as HTMLElement
    body.scrollTop = body.scrollHeight
    const last = body.lastElementChild?.getBoundingClientRect()
    const box = body.getBoundingClientRect()
    return last !== undefined && last.top >= box.top - 1 && last.bottom <= box.bottom + 1
  })
}

/** The question a site is asked for one wallet code, as the prompt composes it from the rows of the plan and the wallet's offer. */
export function walletQuestion (code: string, title: string, coin: string, wallet: WalletAdditions, thisTimeOnly = false): ReturnType<typeof codeGrantQuestion> {
  const content: CodeGrantContent = {
    title: `shop.example wants to use your ${title}`,
    message: 'Switch off anything you do not want it to use.',
    choices: [
      { id: 'r0', icon: 'code-network', message: `See your ${coin} address`, tag: code, detail: `Answered by ${ACCOUNT_NAME}`, on: true, risk: 'low' },
      { id: 'r1', icon: 'code-network', message: `Ask you to sign ${coin} messages and transactions`, tag: code, detail: `Answered by ${ACCOUNT_NAME}`, on: true, risk: 'high' }
    ],
    rows: [{ code, group: 'addresses' }, { code, group: 'sign' }],
    softened: false
  }
  return codeGrantQuestion('shop.example', content, { level: undefined, badge: undefined }, [], wallet, thisTimeOnly)
}
