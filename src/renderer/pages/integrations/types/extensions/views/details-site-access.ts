// The "Site access" card: whether the extension reaches every site or only the ones listed here. Main sends the
// choices it offers, the sites in words and what a refused site was; the page sends the mode and the whole list in
// one request, and main reloads the extension when it changes.
import { h } from '../../../../shared/dom.js'
import type { DetailsPayload } from '../state.js'
import type { DetailSection, PageContext } from '../types.js'

type Mode = 'all' | 'sites' | 'click'
interface Site { readonly value: string, readonly label: string }
interface SiteAccess { readonly mode: 'all' | 'sites', readonly sites: readonly Site[], readonly modes: readonly Mode[] }
type Reply = { readonly ok: true } | { readonly ok: false, readonly message: string } | undefined

const MODE_LABELS: Readonly<Record<Mode, string>> = { all: 'All sites', sites: 'Only these sites', click: 'When you click' }
const MODE_NOTES: Readonly<Record<'all' | 'sites', string>> = {
  all: 'The extension can read and change every site it asks for.',
  sites: 'The extension can read and change only the sites below, and no other.'
}

/** What was typed and not yet added, per extension, kept across a redraw. */
const drafts = new Map<string, string>()

function accessOf (details: DetailsPayload): SiteAccess | null {
  const value = details.parts['siteAccessChoice']
  if (typeof value !== 'object' || value === null) return null
  const { mode, sites, modes } = value as Partial<SiteAccess>
  return (mode === 'all' || mode === 'sites') && Array.isArray(sites) && Array.isArray(modes) ? { mode, sites, modes } : null
}

function modeButtons (access: SiteAccess, details: DetailsPayload, ctx: PageContext): HTMLElement {
  const buttons: HTMLButtonElement[] = access.modes.map((mode) => {
    const button = h('button', {
      type: 'button',
      textContent: MODE_LABELS[mode],
      onclick: () => {
        if (mode === access.mode || mode === 'click') return
        for (const each of buttons) each.disabled = true
        void ctx.request('setSiteAccess', { id: details.id, mode, sites: access.sites.map((site) => site.value) }).then(ctx.refresh)
      }
    })
    button.setAttribute('aria-pressed', String(mode === access.mode))
    button.dataset['focus'] = `${details.id}:site-mode-${mode}`
    return button
  })
  const group = h('div', { className: 'segmented', role: 'group' }, ...buttons)
  group.setAttribute('aria-label', 'Site access')
  return group
}

function siteRow (site: Site, access: SiteAccess, details: DetailsPayload, ctx: PageContext): HTMLElement {
  const remove = h('button', {
    className: 'btn small',
    type: 'button',
    textContent: 'Remove',
    onclick: () => {
      remove.disabled = true
      const kept = access.sites.filter((other) => other.value !== site.value).map((other) => other.value)
      void ctx.request('setSiteAccess', { id: details.id, mode: 'sites', sites: kept }).then(ctx.refresh)
    }
  })
  remove.setAttribute('aria-label', `Remove ${site.label}`)
  remove.dataset['focus'] = `${details.id}:site-remove-${site.value}`
  return h('li', { className: 'grant-row' }, h('span', { className: 'grant-words', textContent: site.label }), remove)
}

function addForm (access: SiteAccess, details: DetailsPayload, ctx: PageContext): HTMLElement {
  const problem = h('p', { className: 'site-access-problem', role: 'alert' })
  const input = h('input', { className: 'text', type: 'text', value: drafts.get(details.id) ?? '', placeholder: 'example.com', autocomplete: 'off', spellcheck: false })
  input.setAttribute('aria-label', 'Add a site')
  input.dataset['focus'] = `${details.id}:site-add`
  input.addEventListener('input', () => { drafts.set(details.id, input.value); problem.textContent = '' })
  const add = h('button', { className: 'btn', type: 'submit', textContent: 'Add a site' })
  return h('form', {
    className: 'site-add',
    onsubmit: (event: Event) => {
      event.preventDefault()
      if (input.value.trim() === '') return
      add.disabled = true
      void ctx.request<Reply>('setSiteAccess', { id: details.id, mode: 'sites', sites: [...access.sites.map((site) => site.value), input.value] }).then((reply) => {
        if (reply?.ok === true) { drafts.delete(details.id); ctx.refresh(); return }
        add.disabled = false
        problem.textContent = reply?.ok === false ? reply.message : 'That could not be added.'
      })
    }
  }, h('div', { className: 'site-add-row' }, input, add), problem)
}

function siteList (access: SiteAccess, details: DetailsPayload, ctx: PageContext): HTMLElement {
  const list = access.sites.length === 0
    ? h('p', { className: 'grant-empty', textContent: 'No sites yet. Until you add one, the extension cannot read or change any page.' })
    : h('ul', { className: 'grant-list site-list' }, ...access.sites.map((site) => siteRow(site, access, details, ctx)))
  return h('div', { className: 'site-editor' }, list, addForm(access, details, ctx))
}

export const siteAccessSection: DetailSection = {
  id: 'site-access',
  title: 'Site access',
  order: 15,
  render: (details, ctx) => {
    const access = accessOf(details)
    if (access === null) return null
    return h('div', { className: 'site-access' },
      modeButtons(access, details, ctx),
      h('p', { className: 'site-access-note', textContent: MODE_NOTES[access.mode] }),
      access.mode === 'sites' ? siteList(access, details, ctx) : null,
      h('p', { className: 'site-access-note', textContent: 'Changing this reloads the extension.' }))
  }
}
