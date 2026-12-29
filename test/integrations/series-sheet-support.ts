// What an end-to-end or visual spec puts on the confirmation sheet of a series and reads off it (src/renderer/overlay/confirm-sheet/series-view.ts): the steps of
// a flow, each step by part, the site's words apart from the shell's, and whether the steps scroll under totals that keep their height while the two buttons stay in the window.
import type { Page } from 'playwright'
import type { ConfirmSpec } from '../../src/main/shell/confirm-sheet/confirm-spec.js'
import type { SeriesStepView } from '../../src/main/shell/confirm-sheet/series-body.js'

const ATTILA = { level: 3 as const, provider: 'Attila' }
const reading = (headline: string, rows: SeriesStepView['facts']['rows'], chips: SeriesStepView['facts']['chips'] = []): SeriesStepView['facts'] => ({ headline, rows, chips })

/** Six transactions of one flow, as the wallet's own readers would put them: one with a caution, one severe, a label with a hidden character and a check that names the person's address. */
export const SERIES_STEPS: readonly SeriesStepView[] = [
  {
    number: 1,
    facts: reading('Let 0x4a1f...a9e1 spend up to 1,000 USDC', [{ label: 'Spender', value: '0x4a1f...a9e1' }, { label: 'Token', value: 'USDC', payload: true }, { label: 'Allowance', value: '1,000 USDC', payload: true }], [{ kind: 'caution', text: 'First time you approve this contract' }]),
    risk: 'medium',
    score: ATTILA,
    label: 'Allow the exchange to take your USDC',
    checks: [],
    gas: '62,000'
  },
  {
    number: 2,
    facts: reading('Call deposit(amount) on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }, { label: 'Amount', value: '0 ETH' }, { label: 'amount', value: '1,000 USDC', payload: true }]),
    risk: 'medium',
    score: ATTILA,
    explained: { by: 'Attila', signature: 'deposit(amount)', sentence: [{ text: 'Move ' }, { value: '1,000 USDC' }, { text: ' from your account into the exchange' }], params: [], more: 0, movesValue: true, grantsPower: false },
    label: 'Deposit\u200Bthe funds',
    checks: ['Sent only if allowance(address,address) on 0xA0b8...eB48 still answers 1,000 USDC'],
    gas: '120,000'
  },
  {
    number: 3,
    facts: reading('Call placeOffer(price, size) on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }, { label: 'price', value: '1,310 EUR', payload: true }, { label: 'size', value: '0.50 ETH', payload: true }]),
    risk: 'low',
    score: { level: 4, provider: 'Attila' },
    label: 'List the offer',
    checks: ['Sent only if ownerOf(uint256) on 0x4a1f...a9e1 still answers your address, 0x12ab...90ef', 'Sent only if balanceOf(address) on 0xA0b8...eB48 still answers 1,000 USDC'],
    gas: '95,000'
  },
  {
    number: 4,
    facts: reading('Send all future payouts to 0x9f4c...a321', [{ label: 'To', value: '0x4a1f...a9e1' }, { label: 'payee', value: '0x9f4c...a321', payload: true }], [{ kind: 'danger', text: 'Address never seen before' }]),
    risk: 'severe',
    score: { level: 1 },
    label: 'Update payout address',
    checks: [],
    gas: '48,000'
  },
  {
    number: 5,
    facts: reading('Call confirmListing() on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }]),
    risk: 'low',
    score: 'not rated',
    checks: ['Sent only if listings(address) on 0x4a1f...a9e1 still answers 1'],
    gas: '51,000'
  },
  {
    number: 6,
    facts: reading('Call publish() on 0x4a1f...a9e1', [{ label: 'To', value: '0x4a1f...a9e1' }]),
    risk: 'low',
    score: ATTILA,
    label: 'Make it visible',
    checks: [],
    gas: '44,000'
  }
]

/** What the wallet puts on the sheet over the steps: the totals in the shell's own rows, and the caution that the balance falls short. */
export function seriesSpec (steps: readonly SeriesStepView[] = SERIES_STEPS): ConfirmSpec {
  const count = String(steps.length)
  return {
    asker: { kind: 'site', origin: 'https://bisq.eth', scoreLevel: 4, provider: 'Attila' },
    verb: `send ${count} transactions, one after another`,
    code: 'ETH_0_1',
    facts: {
      headline: `Send ${count} transactions in a row`,
      rows: [
        { label: 'Network', value: 'Ethereum' },
        { label: 'From', value: 'Main account (0x12ab...90ef)' },
        { label: 'Steps', value: count, shell: true },
        { label: 'Amount', value: '0 ETH' },
        { label: 'Fee', value: 'up to 0.0031 ETH (about 9.40 USD) in all' },
        { label: 'Most it can cost', value: '0.0031 ETH', shell: true },
        { label: 'Nonces', value: `8 to ${String(7 + steps.length)}`, shell: true }
      ],
      chips: [{ kind: 'caution', text: 'Your balance may not cover every step' }]
    },
    operationScore: 'not rated',
    risk: 'severe',
    body: { kind: 'series', title: 'List my offer on the exchange', steps },
    confirmLabel: 'Send all'
  }
}

/** The site's words in a step or over the series, with the caption the shell wrote over them. */
export interface SiteWordsText {
  readonly caption: string
  readonly words: string
}

export interface SeriesStepText {
  readonly number: string
  readonly headline: string
  /** The step's risk in words. */
  readonly risk: string
  readonly score: string
  /** The gas limit the step is signed with, as the line words it. */
  readonly gas: string
  readonly chips: string[]
  /** The rows the shell wrote, as "label: value". */
  readonly shellRows: string[]
  /** The rows the step's own bytes hold, drawn as the request's. */
  readonly payloadRows: string[]
  /** The caption of the provider's block, or null when no provider explains the step. */
  readonly explained: string | null
  readonly site: SiteWordsText | null
  readonly checks: string[]
  /** A condition drawn among the site's words: it must never be. */
  readonly checksInSiteBox: boolean
  /** The caption of the box the conditions are drawn in, or null when the browser itself words them. */
  readonly checksSaidIn: string | null
}

/** The shell's totals over the steps. */
export interface SeriesTotals {
  readonly headline: string
  readonly risk: string
  readonly chips: string[]
  readonly rows: string[]
}

export interface SeriesText {
  readonly totals: SeriesTotals
  readonly title: SiteWordsText | null
  readonly steps: SeriesStepText[]
  readonly closing: string
}

/** The words of the series body, by part. */
export async function readSeries (page: Page): Promise<SeriesText> {
  return await page.evaluate(() => {
    const clean = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim()
    const text = (root: ParentNode, selector: string): string => clean(root.querySelector(selector)?.textContent)
    const rows = (root: ParentNode, selector: string): string[] => Array.from(root.querySelectorAll(`${selector} dt`), (dt) => `${clean(dt.textContent)}: ${clean(dt.nextElementSibling?.textContent)}`)
    const words = (box: Element | null): { caption: string, words: string } | null => box === null ? null : { caption: text(box, '.cs-payload-caption'), words: text(box, '.cs-site-words') }
    return {
      totals: { headline: text(document, '.cs-facts .cs-headline'), risk: text(document, '.cs-facts .cs-risk'), chips: Array.from(document.querySelectorAll('.cs-facts .cs-chip'), (chip) => clean(chip.textContent)), rows: rows(document, '.cs-facts .cs-rows') },
      title: words(document.querySelector('.cs-series > .cs-site')),
      steps: Array.from(document.querySelectorAll<HTMLElement>('.cs-sstep'), (item) => ({
        number: text(item, '.cs-sstep-num'),
        headline: text(item, '.cs-sstep-headline'),
        risk: text(item, '.cs-sstep-risk'),
        score: text(item, '.cs-sstep-score'),
        gas: text(item, '.cs-sstep-gas'),
        chips: Array.from(item.querySelectorAll('.cs-chip'), (chip) => clean(chip.textContent)),
        shellRows: rows(item, '.cs-rows:not(.cs-payload-rows)'),
        payloadRows: rows(item, '.cs-payload-rows'),
        explained: item.querySelector('.cs-explain') === null ? null : text(item, '.cs-explain-caption'),
        site: words(item.querySelector('.cs-site')),
        checks: Array.from(item.querySelectorAll('.cs-sstep-checks li'), (line) => clean(line.textContent)),
        checksInSiteBox: item.querySelector('.cs-site .cs-sstep-checks') !== null,
        checksSaidIn: item.querySelector('.cs-payload:has(.cs-sstep-checks)') === null ? null : text(item, '.cs-payload:has(.cs-sstep-checks) .cs-payload-caption')
      })),
      closing: text(document, '.cs-series-closing')
    }
  })
}

export interface SeriesReach {
  /** The steps overflow their box, so they scroll there. */
  readonly stepsScroll: boolean
  /** The totals above them show every row: nothing in them scrolls. */
  readonly totalsWhole: boolean
  /** With the steps scrolled to their end, the last line of the body is inside the box. */
  readonly lastReachable: boolean
  /** Reject and the accepting button are both inside the window. */
  readonly buttonsInPage: boolean
}

/** Where the parts of the sheet stand with a series on it. Scrolls the steps to their end, so a caller that looks at the top scrolls back after. */
export async function seriesReach (page: Page): Promise<SeriesReach> {
  return await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>('.cs-series')
    const facts = document.querySelector<HTMLElement>('.cs-facts-scroll')
    const closing = document.querySelector<HTMLElement>('.cs-series-closing')
    if (body === null || facts === null || closing === null) return { stepsScroll: false, totalsWhole: false, lastReachable: false, buttonsInPage: false }
    const stepsScroll = body.scrollHeight > body.clientHeight + 1
    body.scrollTop = body.scrollHeight
    const box = body.getBoundingClientRect()
    const end = closing.getBoundingClientRect()
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('.cs-reject, .cs-confirm')).map((button) => button.getBoundingClientRect())
    body.scrollTop = 0
    return {
      stepsScroll,
      totalsWhole: facts.scrollHeight <= facts.clientHeight + 1,
      lastReachable: end.bottom <= box.bottom + 1 && end.top >= box.top - 1,
      buttonsInPage: buttons.length === 2 && buttons.every((at) => at.top >= 0 && at.bottom <= window.innerHeight && at.height > 0)
    }
  })
}
