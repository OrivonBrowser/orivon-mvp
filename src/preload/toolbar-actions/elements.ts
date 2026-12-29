// `<browser-action-list>`: one button for each extension action of a session, drawn from what the main process says.
//
// `installToolbarElements` reaches the page's main world as source text, so it uses nothing from this module: what it
// needs comes in its two arguments.

import type { ActionValues, ToolbarAction, ToolbarPress, ToolbarState } from '../../main/extension-platform/messages.js'

/** The page's way to the main process. */
export interface ToolbarBridge {
  state: (session: string) => Promise<unknown>
  press: (session: string, press: ToolbarPress) => Promise<unknown>
  watch: (session: string) => Promise<unknown>
  unwatch: (session: string) => Promise<unknown>
  onChanged: (listener: () => void) => void
}

export interface ToolbarConfig {
  ownSession: string
  iconHost: string
  style: string
}

/** What a button shows now: the tab's own values over the general ones. */
type Shown = { [K in Exclude<keyof ActionValues, 'popup'>]: ActionValues[K] | undefined }

export function installToolbarElements (bridge: ToolbarBridge, config: ToolbarConfig): void {
  interface Button {
    element: HTMLButtonElement
    action: ToolbarAction
    badge: HTMLElement | null
    /** The animation frame a redraw waits for; 0 for none. */
    frame: number
    /** Counts redraws, so that an icon that loads late is ignored. */
    drawing: number
  }
  interface List {
    host: HTMLElement
    root: ShadowRoot
    buttons: Map<string, Button>
    /** The session this list watches; null while it is not in the page. */
    session: string | null
    /** The session whose state the buttons were drawn from. */
    drawn: string | null
    /** The newest question answered, so that answers out of order do not go back in time. */
    answered: number
  }

  /** The side of the square an icon is drawn in, in the page's own pixels. */
  const ICON_SIDE = 18
  const lists = new Set<List>()
  const watchers = new Map<string, number>()
  let asked = 0

  const report = (what: string) => (error: unknown): void => { console.error(`[toolbar actions] ${what} failed`, error) }

  const tabOf = (element: Element): number | null => {
    const text = element.getAttribute('tab')
    return text !== null && /^-?\d+$/.test(text) ? Number(text) : null
  }

  const setOrRemove = (element: Element, name: string, value: string | null): void => {
    if (value === null || value === '') element.removeAttribute(name)
    else element.setAttribute(name, value)
  }

  const valuesFor = (action: ToolbarAction, tab: number): Shown => {
    const own: ActionValues = (tab >= 0 ? action.tabs?.[tab] : undefined) ?? {}
    return {
      title: own.title ?? action.title,
      text: own.text ?? action.text,
      color: own.color ?? action.color,
      iconModified: own.iconModified ?? action.iconModified
    }
  }

  const cssColor = (color: unknown): string => {
    if (typeof color === 'string') return color
    if (!Array.isArray(color) || color.length !== 4 || !color.every((part) => typeof part === 'number')) return ''
    const [r, g, b, a] = color as number[]
    return `rgba(${r}, ${g}, ${b}, ${(a as number) / 255})`
  }

  // White, unless the extension's colour is so light that white cannot be read on it.
  const textColor = (badge: HTMLElement): string => {
    if (badge.style.backgroundColor === '') return '#fff'
    const parts = /^rgba?\((\d+), *(\d+), *(\d+)/.exec(getComputedStyle(badge).backgroundColor)
    if (parts === null) return '#fff'
    const [r, g, b] = parts.slice(1).map((part) => {
      const c = Number(part) / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    }) as [number, number, number]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? '#000' : '#fff'
  }

  const drawBadge = (button: Button, { text, color }: Shown): void => {
    if (typeof text !== 'string' || text === '') {
      button.badge?.remove()
      button.badge = null
      return
    }
    if (button.badge === null) {
      button.badge = document.createElement('div')
      button.badge.className = 'badge'
      button.badge.setAttribute('part', 'badge')
      button.element.appendChild(button.badge)
    }
    button.badge.textContent = text
    // Cleared first: a colour that CSS does not read would otherwise leave the previous one.
    button.badge.style.backgroundColor = ''
    button.badge.style.backgroundColor = cssColor(color)
    button.badge.style.color = textColor(button.badge)
  }

  // Loaded aside first, so that the picture on the button does not blink.
  const drawIcon = (button: Button, values: Shown, title: string): void => {
    const { element, action } = button
    const drawing = ++button.drawing
    const session = element.getAttribute('partition') ?? config.ownSession
    const stamp = values.iconModified === undefined ? '' : `&t=${encodeURIComponent(values.iconModified)}`
    // As many pixels as the screen draws it with, so that it is not stretched.
    const size = Math.ceil(ICON_SIDE * (devicePixelRatio || 1))
    const url = `crx://${config.iconHost}/${action.id}/${size}/2?tabId=${tabOf(element) ?? -1}&partition=${encodeURIComponent(session)}${stamp}`
    const current = (): boolean => drawing === button.drawing && element.isConnected
    const image = new Image()
    image.onload = () => {
      if (!current()) return
      element.classList.remove('no-icon')
      element.removeAttribute('data-letter')
      element.style.backgroundImage = `url("${url}")`
    }
    image.onerror = () => {
      if (!current()) return
      element.style.backgroundImage = ''
      element.classList.add('no-icon')
      setOrRemove(element, 'data-letter', action.letter || (Array.from(title)[0] ?? ''))
    }
    image.src = url
  }

  const draw = (button: Button): void => {
    button.frame = 0
    const { element, action } = button
    if (!element.isConnected) return
    const values = valuesFor(action, tabOf(element) ?? -1)
    const title = typeof values.title === 'string' ? values.title : ''
    element.title = title
    // The button is named by its title, not by the text of its badge.
    setOrRemove(element, 'aria-label', title || action.letter)
    drawBadge(button, values)
    drawIcon(button, values, title)
  }

  const schedule = (button: Button): void => {
    if (button.frame === 0) button.frame = requestAnimationFrame(() => { draw(button) })
  }

  // A query matches one scale only, so each change asks for the next one.
  const watchScale = (): void => {
    matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`).addEventListener('change', () => {
      for (const list of lists) for (const button of list.buttons.values()) schedule(button)
      watchScale()
    }, { once: true })
  }

  const press = (list: List, element: HTMLButtonElement, kind: ToolbarPress['kind']): void => {
    const rect = element.getBoundingClientRect()
    const alignment = list.host.getAttribute('alignment')
    bridge.press(element.getAttribute('partition') ?? config.ownSession, {
      kind,
      extensionId: element.id,
      tabId: tabOf(element) ?? -1,
      anchor: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      ...(alignment ? { alignment } : {})
    }).catch(report('a click'))
  }

  const createButton = (list: List, action: ToolbarAction): Button => {
    const element = document.createElement('button')
    element.type = 'button'
    element.id = action.id
    element.className = 'action'
    element.setAttribute('part', 'action')
    Object.defineProperties(element, {
      tab: { get: () => tabOf(element) ?? -1 },
      partition: { get: () => element.getAttribute('partition') },
      alignment: { get: () => element.getAttribute('alignment') ?? '' }
    })
    element.addEventListener('click', () => { press(list, element, 'click') })
    element.addEventListener('contextmenu', (event) => {
      event.preventDefault()
      event.stopImmediatePropagation()
      press(list, element, 'contextmenu')
    })
    return { element, action, badge: null, frame: 0, drawing: 0 }
  }

  const discard = (button: Button): void => {
    if (button.frame !== 0) cancelAnimationFrame(button.frame)
    button.frame = 0
    button.drawing++
  }

  const apply = (list: List, session: string, state: ToolbarState | null): void => {
    const actions = new Map<string, ToolbarAction>()
    for (const action of Array.isArray(state?.actions) ? state.actions : []) {
      // An id names the button in the page and in selectors: nothing but an extension id becomes one.
      if (/^[a-p]{32}$/.test(action?.id) && !actions.has(action.id)) actions.set(action.id, action)
    }
    for (const [id, button] of list.buttons) {
      if (actions.has(id)) continue
      discard(button)
      button.element.remove()
      list.buttons.delete(id)
    }
    const forced = tabOf(list.host)
    const tab = forced !== null && forced >= 0 ? forced : Number.isInteger(state?.activeTabId) ? state!.activeTabId as number : -1
    // Only a button that is out of place moves: moving one takes its keyboard focus away.
    let previous = list.root.firstElementChild as Element
    for (const [id, action] of actions) {
      let button = list.buttons.get(id)
      if (button === undefined) {
        button = createButton(list, action)
        list.buttons.set(id, button)
      }
      button.action = action
      const { element } = button
      element.setAttribute('tab', String(tab))
      setOrRemove(element, 'partition', list.host.getAttribute('partition'))
      setOrRemove(element, 'alignment', list.host.getAttribute('alignment'))
      if (previous.nextElementSibling !== element) list.root.insertBefore(element, previous.nextElementSibling)
      previous = element
      schedule(button)
    }
    list.drawn = session
  }

  // Answers go only to lists that still show the session they were asked for.
  const refresh = (session: string, targets: Iterable<List> = lists): void => {
    const wanted = [...targets].filter((list) => list.session === session)
    const question = ++asked
    const answer = (state: ToolbarState | null, failed: boolean): void => {
      for (const list of wanted) {
        if (list.session !== session || question < list.answered) continue
        // After a failure the buttons stay, unless they are another session's.
        if (failed && list.drawn === session) continue
        list.answered = question
        apply(list, session, state)
      }
    }
    bridge.state(session).then(
      // A session with no extensions of its own answers nothing: its list is empty.
      (state) => { answer((state ?? null) as ToolbarState | null, false) },
      (error: unknown) => {
        report('reading the buttons')(error)
        answer(null, true)
      }
    ).catch(report('drawing the buttons'))
  }

  const watch = (session: string): void => {
    const count = watchers.get(session) ?? 0
    watchers.set(session, count + 1)
    if (count === 0) bridge.watch(session).catch(report('watching the buttons'))
  }

  const unwatch = (session: string): void => {
    const count = (watchers.get(session) ?? 0) - 1
    if (count > 0) {
      watchers.set(session, count)
      return
    }
    watchers.delete(session)
    bridge.unwatch(session).catch(report('watching the buttons'))
  }

  const sessionOf = (host: Element): string => host.getAttribute('partition') || config.ownSession
  const records = new WeakMap<Element, List>()

  class BrowserActionList extends HTMLElement {
    static get observedAttributes (): string[] { return ['partition', 'tab', 'alignment'] }

    constructor () {
      super()
      const root = this.attachShadow({ mode: 'open' })
      const style = document.createElement('style')
      style.textContent = config.style
      root.appendChild(style)
      records.set(this, { host: this, root, buttons: new Map(), session: null, drawn: null, answered: 0 })
    }

    get partition (): string | null { return this.getAttribute('partition') }
    set partition (value: string | null) { setOrRemove(this, 'partition', value) }

    get tab (): number | null { return tabOf(this) }
    set tab (value: number | null) { setOrRemove(this, 'tab', typeof value === 'number' ? String(value) : null) }

    get alignment (): string { return this.getAttribute('alignment') ?? '' }
    set alignment (value: string) { this.setAttribute('alignment', value) }

    connectedCallback (): void {
      const list = records.get(this)!
      if (list.session !== null) return
      list.session = sessionOf(this)
      lists.add(list)
      watch(list.session)
      refresh(list.session, [list])
    }

    disconnectedCallback (): void {
      const list = records.get(this)!
      // A move within the page calls both; the element is in the page again by the time this runs.
      if (list.session === null || this.isConnected) return
      lists.delete(list)
      unwatch(list.session)
      list.session = null
      for (const button of list.buttons.values()) discard(button)
    }

    attributeChangedCallback (_name: string, before: string | null, after: string | null): void {
      const list = records.get(this)!
      if (before === after || list.session === null) return
      const session = sessionOf(this)
      if (session !== list.session) {
        watch(session)
        unwatch(list.session)
        list.session = session
      }
      refresh(session, [list])
    }
  }

  watchScale()
  bridge.onChanged(() => { for (const session of watchers.keys()) refresh(session) })
  customElements.define('browser-action-list', BrowserActionList)
}
