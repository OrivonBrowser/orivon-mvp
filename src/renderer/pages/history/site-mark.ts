// The small mark at the left of a row: the site's own icon when one is kept, else
// one this page draws on its own: a badge naming the address scheme an installed
// protocol serves or the top-level domain a name resolver answers, for an address a
// hostname alone would not explain, or a letter coloured by the site's host. One
// function decides this, so a row's mark and its accessible label are never worked
// out twice.
import type { HistoryBadges } from '../../../main/history/history-domain.js'
import { h } from '../shared/dom.js'

/** What a badge is drawn from: the text on it, its hover title and the one colour every badge takes. */
export interface Badge {
  readonly text: string
  readonly color: string
  readonly title: string
}

/** The most characters a badge draws at full size inside the mark; a longer one is drawn smaller (`style.css`). */
const LONGEST_PLAIN_BADGE = 4

/** The colour of every badge, which `controls.css` names once. */
const BADGE_COLOR = 'address'

/** No scheme and no domain: a profile with nothing installed that serves one draws only icons and letters. */
export const NO_BADGES: HistoryBadges = { schemes: [], domains: [] }

/** The badge of an address whose scheme an installed protocol serves, in the scheme's own letters; undefined for any other scheme. */
export function schemeBadgeOf (protocol: string, schemes: readonly string[]): Badge | undefined {
  const scheme = protocol.endsWith(':') ? protocol.slice(0, -1) : protocol
  if (scheme === '' || !schemes.includes(scheme)) return undefined
  const text = scheme.toUpperCase()
  return { text, color: BADGE_COLOR, title: text }
}

/** The badge of a name under a top-level domain a name resolver of the profile answers (`.eth`), the domain as the resolver writes it; undefined for any other host. */
export function nameBadgeOf (host: string, domains: readonly string[]): Badge | undefined {
  const domain = domains.find((candidate) => candidate.length > 1 && candidate.startsWith('.') && host.endsWith(candidate) && host.length > candidate.length)
  return domain === undefined ? undefined : { text: domain, color: BADGE_COLOR, title: `A ${domain} name` }
}

const HOST_COLORS = ['blue', 'green', 'orange', 'red', 'purple', 'pink', 'teal', 'gray'] as const

/** A short, stable colour for a host: the same address always gets the same one. */
function hostColor (host: string): string {
  let hash = 0
  for (let index = 0; index < host.length; index += 1) hash = (hash * 31 + host.charCodeAt(index)) % HOST_COLORS.length
  return HOST_COLORS[Math.abs(hash) % HOST_COLORS.length] as string
}

function hostOf (url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** `icon` is a data URL the store vouched for; anything else draws the fallback. It is only ever an `<img>`'s source. */
export function siteMark (url: string, icon?: string | null, badges: HistoryBadges = NO_BADGES): HTMLElement {
  if (typeof icon === 'string' && icon.startsWith('data:image/')) {
    const image = h('img', { src: icon, alt: '', draggable: false })
    image.setAttribute('aria-hidden', 'true')
    return h('span', { className: 'mark site-mark icon' }, image)
  }
  let protocol = ''
  try {
    protocol = new URL(url).protocol
  } catch {
    protocol = ''
  }
  const badge = schemeBadgeOf(protocol, badges.schemes) ?? nameBadgeOf(hostOf(url), badges.domains)
  if (badge !== undefined) return withColor(h('span', { className: badge.text.length > LONGEST_PLAIN_BADGE ? 'mark site-mark protocol long' : 'mark site-mark protocol', textContent: badge.text, title: badge.title }), badge.color)

  const host = hostOf(url)
  const letter = (host.replace(/^www\./, '')[0] ?? '?').toUpperCase()
  return withColor(h('span', { className: 'mark site-mark letter', textContent: letter }), hostColor(host))
}

function withColor (el: HTMLElement, color: string): HTMLElement {
  el.dataset['color'] = color
  return el
}
