// What an app's page puts on its tab: a line at the lower edge for progress, and a small number or a dot on the icon.
import type { TabState } from '../../main/shell/tabs.js'
import type { TabDecorator } from './context.js'

/** The number on a tab: `99+` past 99. */
export function badgeText (badge: number | 'dot'): string {
  if (badge === 'dot') return ''
  return badge > 99 ? '99+' : String(badge)
}

/** What a screen reader hears after the tab's name, or '' when the tab carries nothing. */
export function marksName (tab: TabState): string {
  const parts: string[] = []
  if (tab.badge !== undefined) parts.push(tab.badge === 'dot' ? 'has a notification' : `${badgeText(tab.badge)} unread`)
  if (tab.progress !== undefined) parts.push(tab.progress === 'busy' ? 'working' : `${String(Math.floor(tab.progress * 100))}% done`)
  return parts.map((part) => `, ${part}`).join('')
}

export const decorateTabMarks: TabDecorator = function decorateTabMarks (el, tab) {
  const said = marksName(tab)
  if (said === '') return
  el.setAttribute('aria-label', `${el.getAttribute('aria-label') ?? tab.title}${said}`)
  if (tab.badge !== undefined) {
    const badge = document.createElement('span')
    badge.className = tab.badge === 'dot' ? 'tab-count dot' : 'tab-count'
    badge.setAttribute('aria-hidden', 'true')
    badge.textContent = badgeText(tab.badge)
    el.append(badge)
  }
  if (tab.progress !== undefined) {
    const line = document.createElement('span')
    line.className = tab.progress === 'busy' ? 'tab-progress busy' : 'tab-progress'
    line.setAttribute('aria-hidden', 'true')
    const done = document.createElement('span')
    if (tab.progress !== 'busy') done.style.width = `${String(tab.progress * 100)}%`
    line.append(done)
    el.append(line)
  }
}
