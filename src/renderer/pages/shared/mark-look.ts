// Paints a mark in the look a Web3 Score provider gave it (src/trust/provider-look.ts). Main settled which marks apply and
// typed every value; this file is the last gate before a pixel: it sets three custom properties, `--tone`, `--ink-light` and
// `--ink-dark`, with `style.setProperty` and nothing else of the provider's as a style, writes the label with `textContent`,
// and builds the icon with `createElementNS` on the fixed 24 by 24 view box. A value that is not exactly the form main writes
// is not painted, so a payload altered on its way draws Orivon's own mark. web3-marks.css reads the properties.
//
// Lives under pages/shared/ so an internal page can import it in development, as the stylesheet it feeds.
import { MAX_ICON_PATH } from '../../../trust/mark-values.js'
import { gradedWords } from '../../../trust/provider-look.js'
import type { MarkStyle, ProviderLook } from '../../../trust/provider-look.js'

const SVG_NS = 'http://www.w3.org/2000/svg'
const COLOUR = /^#[0-9a-f]{6}$/
/** The path grammar `iconPathOf` writes: commands, numbers and single spaces. */
const PATH = new RegExp(`^[MmLlHhVvCcSsQqTtAaZz0-9. -]{1,${String(MAX_ICON_PATH)}}$`)
const PROPERTIES = ['--tone', '--ink-light', '--ink-dark'] as const

const isDrawable = (style: MarkStyle): boolean =>
  COLOUR.test(style.tone) && COLOUR.test(style.ink.light) && COLOUR.test(style.ink.dark) && (style.icon === undefined || PATH.test(style.icon))

function icon (path: string): SVGSVGElement {
  const el = document.createElementNS(SVG_NS, 'svg')
  el.setAttribute('viewBox', '0 0 24 24')
  el.setAttribute('aria-hidden', 'true')
  el.classList.add('web3-mark-icon')
  const shape = document.createElementNS(SVG_NS, 'path')
  shape.setAttribute('d', path)
  el.append(shape)
  return el
}

/** Takes back whatever an earlier paint of a provider's look set. */
function clearLook (el: HTMLElement): void {
  if (el.dataset['look'] !== undefined) el.removeAttribute('title')
  for (const name of PROPERTIES) el.style.removeProperty(name)
  delete el.dataset['look']
  delete el.dataset['icon']
}

/** The words that name a drawn mark and the provider it is from, for a title and an accessible name; `grade` is the browser's word for the graded mark the style restyles, and the words carry it. */
export function lookWords (style: MarkStyle, by: string, grade?: string): string {
  return `${grade === undefined ? style.label : gradedWords(style.label, grade)}, a mark from ${by}${style.note === undefined ? '' : `: ${style.note}`}`
}

/**
 * Draws `el` in `style` of the provider `by`, or, with no style (or one that is not drawable), leaves the element as it is
 * for its own rule to draw. The label replaces the element's text; the icon, when there is one, goes before it in the mark's
 * tone; the title names the provider, and the browser's word for the grade (`grade`) when the style restyles one.
 */
export function paintLook (el: HTMLElement, style: MarkStyle | undefined, by = '', grade?: string): void {
  clearLook(el)
  if (style === undefined || !isDrawable(style)) return
  if (by !== '') el.title = lookWords(style, by, grade)
  el.style.setProperty('--tone', style.tone)
  el.style.setProperty('--ink-light', style.ink.light)
  el.style.setProperty('--ink-dark', style.ink.dark)
  el.dataset['look'] = style.id
  if (style.icon === undefined) {
    el.textContent = style.label
  } else {
    el.dataset['icon'] = 'true'
    el.replaceChildren(icon(style.icon), document.createTextNode(style.label))
  }
}

/**
 * The chip beside the graded mark: the mark a provider's evaluation names, drawn only when it has one and named after the
 * provider that gave it. Hidden otherwise.
 */
export function paintAddedMark (chip: HTMLElement, look: ProviderLook | undefined): void {
  const added = look?.added
  if (look === undefined || added === undefined || !isDrawable(added)) {
    chip.hidden = true
    clearLook(chip)
    chip.textContent = ''
    chip.removeAttribute('title')
    chip.removeAttribute('aria-label')
    return
  }
  paintLook(chip, added, look.by)
  const words = lookWords(added, look.by)
  chip.setAttribute('role', 'img')
  chip.setAttribute('aria-label', words)
  chip.hidden = false
}
