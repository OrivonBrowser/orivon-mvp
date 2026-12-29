// The facts strip of a sheet always leaves its rows some height. In the band over an Account's panel, and in a sheet bounded to a short window, the strip
// gives way to what is above it, and what overflows it is hidden: a long head, headline, note and chips could take every pixel the strip has and leave the
// rows none, with no way to scroll to them. So the strip keeps at least the lines it holds apart from its rows and a few lines of the rows, and the band, or
// the sheet, scrolls as a whole past that.

/** The height of rows the strip keeps whatever else the band holds: three lines of the shell's own rows. */
export const MIN_ROWS_PX = 54

/** What the page measured of the strip, all in the page's pixels. */
export interface FactsMeasure {
  /** The top of the strip. */
  readonly stripTop: number
  /** The padding under the strip's content. */
  readonly padBottom: number
  /** The top of the box the rows scroll in and the height of the rows it holds, or null when the strip has no rows. */
  readonly rows: { readonly top: number, readonly content: number } | null
  /** The bottom of the last line of the strip when it has no rows. */
  readonly lastBottom: number
}

/** The least height the strip may have: from its top to the bottom of the rows' least height, or of its last line when it has no rows, and the padding under it. */
export function factsFloor (measure: FactsMeasure): number {
  const end = measure.rows === null ? measure.lastBottom : measure.rows.top + Math.min(measure.rows.content, MIN_ROWS_PX)
  return Math.ceil(end - measure.stripTop + measure.padBottom)
}

/** How many times the strip is measured again after it was given a height: the band's scrollbar, which a taller strip brings, narrows the lines and may make them taller still. */
const PASSES = 3

/** Gives the strip the least height `factsFloor` says when its own floor in the stylesheet is lower; the page does it again whenever its width changes. */
export function holdFactsFloor (strip: HTMLElement): void {
  strip.style.minHeight = ''
  const main = strip.querySelector<HTMLElement>('.cs-facts-main')
  const rows = strip.querySelector<HTMLElement>('.cs-facts-scroll')
  const last = main?.lastElementChild
  if (main === null || !(last instanceof HTMLElement)) return
  for (let pass = 0; pass < PASSES; pass += 1) {
    const floor = factsFloor({
      stripTop: strip.getBoundingClientRect().top,
      padBottom: Number.parseFloat(getComputedStyle(main).paddingBottom),
      rows: rows === null ? null : { top: rows.getBoundingClientRect().top, content: rows.scrollHeight },
      lastBottom: last.getBoundingClientRect().bottom
    })
    if (!(floor > Number.parseFloat(getComputedStyle(strip).minHeight))) return
    strip.style.minHeight = `${String(floor)}px`
  }
}
