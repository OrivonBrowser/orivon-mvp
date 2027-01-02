// The screens side by side: Widgets when the person has any, Home, then All apps. Everything moves sideways and nothing scrolls down: a swipe, the
// wheel, the arrows at the sides and the words above the dock all go one screen on. The picture behind drifts with them.
import { element } from './tiles.js'

export interface StripParts {
  readonly strip: HTMLElement
  readonly names: HTMLElement
  readonly left: HTMLButtonElement
  readonly right: HTMLButtonElement
}

/** A screen that is there, and the word it goes by; screens with one word share it. */
export interface Screen {
  readonly element: HTMLElement
  readonly name: string
}

export interface Strip {
  /** Draws the words again after screens came or went, keeping the one in front in front. */
  refresh: () => void
  goTo: (screen: HTMLElement, how?: 'smooth' | 'instant') => void
  current: () => HTMLElement | null
}

/** After this long with no wheel event the next one is another gesture. */
const WHEEL_REST_MS = 160
/** A wheel that keeps turning goes on to the next screen after this long. */
const WHEEL_AGAIN_MS = 650

/** `screens` answers the screens now on the page, in order; `locked` says the strip must stay where it is; `moved` hears every move. */
export function startStrip (parts: StripParts, screens: () => readonly Screen[], locked: () => boolean, moved: () => void): Strip {
  const { strip, names, left, right } = parts
  let front: HTMLElement | null = null

  const indexNow = (): number => strip.clientWidth === 0 ? 0 : Math.round(strip.scrollLeft / strip.clientWidth)

  const goTo = (screen: HTMLElement, how: 'smooth' | 'instant' = 'smooth'): void => {
    const at = screens().findIndex((each) => each.element === screen)
    if (at === -1) return
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    strip.scrollTo({ left: at * strip.clientWidth, behavior: calm ? 'instant' : how })
  }

  const step = (by: number): void => {
    const list = screens()
    const to = list[Math.max(0, Math.min(list.length - 1, indexNow() + by))]
    if (to !== undefined) goTo(to.element)
  }

  function mark (): void {
    const list = screens()
    const at = Math.max(0, Math.min(list.length - 1, indexNow()))
    const now = list[at]
    front = now?.element ?? null
    // A screen out of sight holds nothing the keyboard can reach.
    for (const [index, screen] of list.entries()) screen.element.inert = index !== at
    for (const button of names.querySelectorAll<HTMLButtonElement>('button')) {
      const mine = list.map((screen, index) => ({ screen, index })).filter(({ screen }) => screen.name === button.dataset['name'])
      const on = mine.findIndex(({ index }) => index === at)
      if (on === -1) button.removeAttribute('aria-current')
      else button.setAttribute('aria-current', 'true')
      for (const [index, dot] of [...button.querySelectorAll('.screen-dot')].entries()) dot.classList.toggle('on', index === on)
    }
    left.hidden = at === 0
    right.hidden = at >= list.length - 1
    const most = strip.scrollWidth - strip.clientWidth
    document.documentElement.style.setProperty('--picture-drift', String(most > 0 ? Math.min(1, Math.max(0, strip.scrollLeft / most)) : 0))
    document.documentElement.classList.toggle('apps-in-front', now !== undefined && now.name === list.at(-1)?.name && list.length > 1)
    moved()
  }

  function refresh (): void {
    const list = screens()
    const words = [...new Set(list.map((screen) => screen.name))]
    names.hidden = words.length < 2
    names.replaceChildren(...words.map((word) => {
      const count = list.filter((screen) => screen.name === word).length
      const button = element('button', 'screen-name', word)
      button.type = 'button'
      button.dataset['name'] = word
      if (count > 1) button.append(element('span', 'screen-dots', ...Array.from({ length: count }, () => element('span', 'screen-dot'))))
      button.addEventListener('click', () => {
        const first = screens().find((screen) => screen.name === word)
        if (first !== undefined) goTo(first.element)
      })
      return button
    }))
    // A screen that came or went on the left moves the rest: the one in front stays there.
    if (front !== null && list.some((screen) => screen.element === front)) goTo(front, 'instant')
    mark()
  }

  let wheelLast = 0
  let wheelTurned = 0
  strip.addEventListener('wheel', (event) => {
    // A sideways wheel or a swipe scrolls by itself and lands on a screen; a wheel that turns down means the same.
    if (Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
    event.preventDefault()
    if (locked()) return
    // A screen with more than it shows (the widgets) is gone through first.
    if (front !== null && (event.deltaY > 0 ? front.scrollLeft < front.scrollWidth - front.clientWidth - 1 : front.scrollLeft > 0)) {
      front.scrollLeft += event.deltaY
      return
    }
    const now = event.timeStamp
    const fresh = now - wheelLast > WHEEL_REST_MS
    wheelLast = now
    if (!fresh && now - wheelTurned < WHEEL_AGAIN_MS) return
    wheelTurned = now
    step(Math.sign(event.deltaY))
  }, { passive: false })
  strip.addEventListener('scroll', mark, { passive: true })
  left.addEventListener('click', () => { step(-1) })
  right.addEventListener('click', () => { step(1) })
  return { refresh, goTo, current: () => front }
}
