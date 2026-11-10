// The list of installed extensions: one card each, with its on/off switch,
// Remove and a link to its details, above the install controls. In a private window
// the list is the extensions running there, read-only, under a banner that says so.
import { internalBridge } from '../../../../shared/bridge.js'
import { h, replaceChildren } from '../../../../shared/dom.js'
import { puzzleIcon } from '../../../../shared/icons.js'
import { redrawKeepingFocus } from '../../../../shared/keep-focus.js'
import { letterTile } from '../../../../shared/letter-tile.js'
import { serviceIcon } from '../../../../shared/service-icon.js'
import type { AbsentBuiltIn, ExtensionRow, InstallReply } from '../state.js'
import type { CardBadge, ExtensionView, PageContext } from '../types.js'
import { pathFor } from '../router.js'
import { markCell } from './mark.js'
import { removeButton } from './remove-button.js'
import { enabledSwitch } from './switch.js'

/** Why the last install or load failed; kept across a redraw, cleared by the next attempt. */
let message: string | null = null

function card (ext: ExtensionRow, ctx: PageContext, badges: readonly CardBadge[]): HTMLElement {
  const icon = ext.iconDataUrl === undefined
    ? letterTile(ext.name, 'ext-icon', 'div')
    : h('img', { className: 'ext-icon', src: ext.iconDataUrl, alt: '' })
  const href = pathFor('details', ext.id)
  const details = h('a', {
    className: 'link-btn',
    href,
    textContent: 'Details',
    onclick: (event: MouseEvent) => { event.preventDefault(); ctx.navigate(href) }
  })
  details.setAttribute('aria-label', `Details of ${ext.name}`)
  details.dataset['focus'] = `${ext.id}:details`
  const off = ctx.turnedOff(`chrome-extension://${ext.id}`, 'extension')
  return h('section', { className: ext.enabled ? 'ext-card' : 'ext-card off' },
    h('div', { className: 'ext-row' },
      icon,
      h('div', { className: 'ext-main' },
        h('div', { className: 'ext-name-line' },
          h('strong', { className: 'ext-name', textContent: ext.name }),
          h('span', { className: 'ext-version', textContent: ext.version }),
          ...badges.map((badge) => badge.render(ext, ctx))),
        off !== undefined
          ? h('p', { className: 'ext-desc', textContent: `Turned off by Orivon: ${off}` })
          : ext.description === '' ? null : h('p', { className: 'ext-desc', textContent: ext.description }),
        details),
      ctx.isPrivate ? null : enabledSwitch(ext, ctx, off !== undefined),
      ctx.isPrivate || ext.builtIn ? null : removeButton(ext, ctx, ctx.refresh)))
}

/** A built-in extension that was taken away: it stays listed, off, with the press that installs it again. */
function absentCard (item: AbsentBuiltIn, ctx: PageContext): HTMLElement {
  const turnedOff = ctx.turnedOff(item.id, item.key)
  const turnOn = turnedOff === undefined
    ? h('button', { className: 'btn small', type: 'button', textContent: 'Turn on', onclick: (event: MouseEvent) => { (event.currentTarget as HTMLButtonElement).disabled = true; ctx.turnOnBuiltIn(item.id, item.key) } })
    : null
  turnOn?.setAttribute('aria-label', `Turn on ${item.name}`)
  if (turnOn !== null) turnOn.dataset['focus'] = `${item.id}:turn-on`
  return h('section', { className: 'ext-card off' },
    h('div', { className: 'ext-row' },
      serviceIcon(item.icon, item.name, 'ext-icon', 'div'),
      h('div', { className: 'ext-main' },
        h('div', { className: 'ext-name-line' },
          h('strong', { className: 'ext-name', textContent: item.name }),
          markCell(ctx.markOf(item.id)),
          h('span', { className: 'ext-chips' }, h('span', { className: 'ext-chip badge', textContent: 'Built in' }))),
        h('p', { className: 'ext-desc', textContent: turnedOff === undefined ? 'Off.' : `Turned off by Orivon: ${turnedOff}` })),
      turnOn))
}

function emptyState (ctx: PageContext): HTMLElement {
  return h('div', { className: 'empty-state' },
    puzzleIcon(),
    h('strong', { textContent: ctx.isPrivate ? 'No extension runs in this private window' : 'No extensions installed' }),
    h('p', { textContent: ctx.isPrivate ? 'Allow an extension in private windows on its details page in a normal window.' : 'Install one from a file on this computer.' }))
}

function skeleton (): HTMLElement {
  const list = h('div', { className: 'ext-list' },
    ...[0, 1].map(() => h('div', { className: 'ext-card' }, h('span', { className: 'skeleton line' }), h('span', { className: 'skeleton line short' }))))
  list.setAttribute('aria-busy', 'true')
  return list
}

function actions (ctx: PageContext, redraw: () => void): HTMLElement {
  const devInput = h('input', {
    type: 'checkbox',
    checked: ctx.developerMode,
    onchange: () => { void internalBridge().request('settings', { type: 'set', key: 'extensions.developerMode', value: devInput.checked }) }
  })
  devInput.setAttribute('aria-label', 'Developer mode')
  devInput.dataset['focus'] = 'developer-mode'
  const after = (outcome: InstallReply): void => {
    message = outcome.installed || outcome.reason === 'cancelled' ? null : (outcome.reason ?? 'That could not be installed.')
    redraw()
  }
  return h('div', { className: 'list-bar' },
    h('label', { className: 'dev-mode-row' }, h('span', { textContent: 'Developer mode' }), h('span', { className: 'switch' }, devInput, h('span', { className: 'track' }))),
    h('div', { className: 'list-buttons' },
      ctx.developerMode ? h('button', { className: 'btn', type: 'button', textContent: 'Load unpacked', onclick: () => { void ctx.request<InstallReply>('loadUnpacked').then(after) } }) : null,
      h('button', { className: 'btn primary', type: 'button', textContent: 'Install from file…', onclick: () => { void ctx.request<InstallReply>('installFromFile').then(after) } })))
}

export function listView (badges: readonly CardBadge[]): ExtensionView {
  return {
    render: (root, ctx) => {
      const redraw = (): void => { ctx.refresh() }
      if (root.childElementCount === 0) replaceChildren(root, skeleton())
      void ctx.request<{ rows: readonly ExtensionRow[], absent?: readonly AbsentBuiltIn[] }>('list').then(({ rows, absent = [] }) => {
        redrawKeepingFocus(root, () => {
          replaceChildren(root,
            ctx.isPrivate
              ? h('div', { className: 'banner info', role: 'status', textContent: 'Only the extensions you allowed in private windows run here. Change this in a normal window.' })
              : actions(ctx, redraw),
            message === null ? null : h('div', { className: 'banner error', role: 'alert', textContent: message }),
            rows.length === 0 && absent.length === 0
              ? emptyState(ctx)
              : h('div', { className: 'ext-list' }, ...rows.map((ext) => card(ext, ctx, badges)), ...absent.map((item) => absentCard(item, ctx))))
        })
      })
    }
  }
}
