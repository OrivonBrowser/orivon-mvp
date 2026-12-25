// The sheet that asks whether an extension may hold more. Main sends the whole sheet on every show and enforces
// the Allow guard itself; the page only names a button. Focus starts on Deny. Allow looks disabled for the guard's
// length but still reports a press, which main ignores and counts the guard from again.
import type { PermissionPromptView } from '../../../main/extensions/permission-prompt-overlay.js'
import { h } from '../../pages/shared/dom.js'
import { letterTile } from '../../pages/shared/letter-tile.js'
import type { Overlay, OverlayPage } from '../kit.js'
import './extension-permission.css'

function isLine (line: unknown): boolean {
  if (typeof line !== 'object' || line === null) return false
  const { words, name } = line as Record<string, unknown>
  return typeof words === 'string' || typeof name === 'string'
}

const isView = (value: unknown): value is PermissionPromptView => {
  if (typeof value !== 'object' || value === null) return false
  const { name, id, icon, lines, wants, guardMs } = value as Record<string, unknown>
  return typeof name === 'string' && typeof id === 'string' && (icon === undefined || typeof icon === 'string') &&
    Array.isArray(lines) && lines.every(isLine) && (wants === undefined || typeof wants === 'string') && typeof guardMs === 'number'
}

export const extensionPermissionPage: OverlayPage = {
  mount (content, overlay: Overlay) {
    const sheet = h('div', { className: 'sheet perm', role: 'alertdialog' })
    content.append(sheet)
    let guardTimer: ReturnType<typeof setTimeout> | undefined
    let guarded: { button: HTMLButtonElement, ms: number } | undefined
    const answer = (allow: boolean): void => { void overlay.request({ allow }) }
    const arm = (): void => {
      if (guardTimer !== undefined) clearTimeout(guardTimer)
      if (guarded === undefined || guarded.ms <= 0) return
      const { button, ms } = guarded
      button.setAttribute('aria-disabled', 'true')
      guardTimer = setTimeout(() => { button.removeAttribute('aria-disabled') }, ms)
    }
    overlay.onEvent((event) => {
      if (typeof event === 'object' && event !== null && (event as { type?: unknown }).type === 'arm') arm()
    })

    return {
      shown (payload) {
        if (!isView(payload)) { overlay.close(); return }
        const icon = payload.icon === undefined
          ? letterTile(payload.name, 'perm-icon')
          : h('img', { className: 'perm-icon', src: payload.icon, alt: '' })
        const list = h('ul', { className: 'perm-lines', id: 'perm-lines' },
          ...payload.lines.map((line) => h('li', null, 'words' in line ? line.words : h('code', { textContent: line.name }))))
        const device = payload.wants !== undefined
        const deny = h('button', { type: 'button', className: 'btn', textContent: device ? 'Block' : 'Deny', onclick: () => { answer(false) } })
        // The second click of a double-click is one gesture with the first, never a second press.
        const allow = h('button', { type: 'button', className: 'btn primary', textContent: 'Allow', onclick: (event: MouseEvent) => { if (event.detail <= 1) answer(true) } })
        guarded = { button: allow, ms: payload.guardMs }
        sheet.setAttribute('aria-labelledby', 'perm-title')
        sheet.setAttribute('aria-describedby', 'perm-lines')
        sheet.replaceChildren(
          h('div', { className: 'perm-head' },
            icon,
            h('div', { className: 'perm-who' },
              // A device question has no list under it, so what is asked is on a line of its own that no name can cut.
              h('h1', { className: device ? 'sheet-title perm-device' : 'sheet-title', id: 'perm-title' },
                ...(payload.wants === undefined
                  ? ['Allow the extension "', h('bdi', { className: 'perm-name', title: payload.name, textContent: payload.name }), '" to do more?']
                  : [h('bdi', { className: 'perm-name', title: payload.name, textContent: payload.name }), h('span', { className: 'perm-wants', textContent: ` ${payload.wants}` })])),
              h('p', { className: 'origin perm-id', textContent: `Extension ID ${payload.id}` }))),
          h('div', { className: 'sheet-body' },
            ...(device
              ? [h('p', { className: 'perm-note', id: 'perm-lines', textContent: 'You can change this on the extension\'s details page.' })]
              : [h('p', { textContent: 'It is asking to:' }), list, h('p', { className: 'perm-note', textContent: 'You can turn this off on the extension\'s details page.' })])),
          h('div', { className: 'btn-row' }, deny, allow))
        deny.focus()
        arm()
        // Main counts from this report, so the look is held back again from its reply.
        void overlay.request({ drawn: true }).then(arm, arm)
        requestAnimationFrame(() => { if (list.scrollHeight > list.clientHeight) list.tabIndex = 0 })
      }
    }
  }
}
