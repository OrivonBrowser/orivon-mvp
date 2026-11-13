// What an end-to-end or visual spec reads off the confirmation sheet of a series (src/renderer/overlay/confirm-sheet/series-view.ts): each step by part, the
// site's words apart from the shell's, and whether the steps scroll under totals that keep their height while the two buttons stay in the window.
import type { Page } from 'playwright'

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
  /** A condition drawn inside a box of the request's or the site's words: it must never be. */
  readonly checksInSiteBox: boolean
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
        checksInSiteBox: item.querySelector('.cs-payload .cs-sstep-checks') !== null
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
