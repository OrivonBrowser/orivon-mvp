// The panel a Web3site row opens onto: a switch for everything it may do (the rows the key popup shows, so a
// permission switched off stays here to be switched on), the files it was given, the devices it may use, what the
// person answered it for a website's permissions and the kinds of link it opens (each a switch that is on, and switching it off takes it away, with a link to where the choice
// is made for every site), the tunnel it goes
// through, and what it keeps. Text goes in as text: a site's name and the words for what it asked for come from
// the site, and are never markup.
import { h } from '../../shared/dom.js'
import { globeIcon } from '../../shared/globe-icon.js'
import { grantIcon } from '../../shared/grant-icons.js'
import { downloadIcon, folderOpenIcon, importIcon, trashIcon } from '../../shared/icons.js'
import type { GrantIconKind } from '../../shared/grant-icons.js'
import { SITE_KIND_ICONS } from '../../shared/site-kind-icons.js'
import { budgetItem } from '../../shared/budget-row.js'
import { BUDGET_REFUSED, ID_ROW_WORDS, answerWords, armedDeleteWords, asksAboutId, budgetKey, throughKey, capabilityFailure, dataBusyWords, deleteItems, domainOf, libraryWords, idWords, keptWords, noFolderWords, OPEN_SITE_FIRST, routeOptions, routeWords, storedWords } from './web3sites-model.js'
import { noExportWords, noImportWords } from './data-transfer-words.js'
import { keptRecordsWords } from './kept-records-words.js'
import type { CapabilityRow, SiteRow } from './web3sites-model.js'
import type { Web3sitesPart } from './web3sites-part.js'

/** One row of the panel: what the permission is, in words, and the switch that gives or takes it. */
function switchRow (icon: SVGSVGElement, message: string, options: { on: boolean, disabled: boolean, busy?: boolean, warning: boolean, focusKey: string, note?: string, problem?: string }, change: (on: boolean) => void): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: options.on, disabled: options.disabled })
  // Every switch of every panel is in the one page, so the page finds this one again after a redraw by its key (main.ts).
  input.dataset['focusKey'] = options.focusKey
  input.setAttribute('aria-label', message)
  input.addEventListener('change', () => {
    // A switch whose request is in flight stays enabled, so the keyboard keeps it through the redraw (a disabled input cannot hold focus), and a press is put back.
    if (options.busy === true) { input.checked = !input.checked; return }
    // A click leaves the switch focused, and a focused input that is not settled holds every redraw (main.ts).
    input.dataset['settled'] = 'true'
    change(input.checked)
  })
  icon.setAttribute('aria-hidden', 'true')
  input.setAttribute('aria-busy', String(options.busy === true))
  return h('li', { className: `perm${options.warning ? ' warning' : ''}${options.busy === true ? ' busy' : ''}` },
    icon,
    h('span', { className: 'perm-text' },
      h('span', { textContent: message }),
      options.note === undefined ? null : h('span', { className: 'perm-note muted', textContent: options.note }),
      options.problem === undefined ? null : h('span', { className: 'perm-note problem', role: 'alert', textContent: options.problem })),
    h('span', { className: 'switch' }, input, h('span', { className: 'track' })))
}

function capabilityRow (site: SiteRow, row: CapabilityRow, part: Web3sitesPart): HTMLElement {
  const refused = part.capabilityRefused.get(`${site.origin}|${row.capability}`)
  const blocked = !row.on && !row.canTurnOn
  const busy = part.capabilityBusy.has(`${site.origin}|${row.capability}`)
  const item = switchRow(grantIcon(row.capability as GrantIconKind), row.message,
    { on: row.on, disabled: blocked, busy, warning: row.warning, focusKey: `${site.origin}|cap|${row.capability}`, ...(blocked ? { note: OPEN_SITE_FIRST } : row.note === undefined ? {} : { note: row.note }), ...(refused === undefined ? {} : { problem: capabilityFailure(refused) }) },
    (on) => { void part.setCapability(site.origin, row, on) })
  item.dataset['capability'] = row.capability
  return item
}

function permissionRows (site: SiteRow, part: Web3sitesPart): HTMLElement[] {
  const taken = { on: true, disabled: false, warning: false }
  return [
    ...site.capabilityRows.map((row) => capabilityRow(site, row, part)),
    ...site.pickedPathRows.map((row) => switchRow(grantIcon(row.kind === 'directory' ? 'directory' : 'file'), row.message, { ...taken, warning: row.warning, focusKey: `${site.origin}|pick|${row.pickId}` }, () => { void part.revokePickedPath(site.origin, row.pickId) })),
    ...site.deviceRows.map((row) => switchRow(grantIcon('devices.hid'), `Can use ${row.label}.`, { ...taken, focusKey: `${site.origin}|device|${row.key}` }, () => { void part.forgetDevice(site.origin, row.key) })),
    ...site.siteRows.map((row) => switchRow(SITE_KIND_ICONS[row.kind](), answerWords(row), { ...taken, focusKey: `${site.origin}|answer|${row.kind}` }, () => { void part.forgetAnswer(site.origin, row.kind) })),
    ...site.linkSchemes.map((scheme) => {
      const refused = part.linkRefused.get(`${site.origin}|${scheme}`)
      return switchRow(globeIcon(), `Opens ${scheme} links.`, { ...taken, focusKey: `${site.origin}|link|${scheme}`, ...(refused === undefined ? {} : { problem: refused }) }, () => { void part.forgetLink(site.origin, scheme) })
    })
  ]
}

/**
 * The daily limits of the metered groups the site holds, then the figures it is held to for what the integrations that answer it spend for it:
 * today's use against each, and a box that sets it. Nothing when it holds none.
 */
function limitRows (site: SiteRow, part: Web3sitesPart): HTMLElement | null {
  const rows = site.budgets ?? []
  const through = site.throughBudgets ?? []
  if (rows.length + through.length === 0) return null
  return h('div', { className: 'w3s-limits' },
    h('h4', { className: 'w3s-heading', textContent: 'Daily limits' }),
    h('ul', { className: 'budgets' },
      ...rows.map((row) => {
        const key = budgetKey(site.origin, row)
        const item = budgetItem(row, {
          busy: part.budgetBusy.has(key),
          ...(part.budgetRefused.has(key) ? { problem: BUDGET_REFUSED } : {}),
          mark: (control, kind) => { control.dataset['focusKey'] = `${key}|${kind}` },
          set: (value) => { void part.setBudget(site.origin, row, value) }
        })
        item.dataset['budget'] = `${row.code}|${row.group}`
        return item
      }),
      ...through.map((row) => {
        const key = throughKey(site.origin, row)
        const item = budgetItem(row, {
          busy: part.budgetBusy.has(key),
          ...(part.budgetRefused.has(key) ? { problem: BUDGET_REFUSED } : {}),
          // Two integrations that spend the same group give two lines for one figure: the line is told apart by its words.
          mark: (control, kind) => { control.dataset['focusKey'] = `${key}|${row.words}|${kind}` },
          set: (value) => { if (value !== null) void part.setThroughBudget(site.origin, row, value) }
        })
        item.dataset['budget'] = `${row.code}|${row.group}|through`
        return item
      })))
}

/** For a site chosen to open some kind of link: where that choice is made for every site. */
function linkSchemesNote (site: SiteRow, part: Web3sitesPart): HTMLElement | null {
  if (site.linkSchemes.length === 0) return null
  const open = h('button', { className: 'link-btn', type: 'button', textContent: 'Integrations, under Link schemes', onclick: () => { part.openLinkSchemes() } })
  open.dataset['focusKey'] = `${site.origin}|link-schemes`
  open.dataset['action'] = 'open-link-schemes'
  return h('p', { className: 'muted w3s-links' }, 'Which app opens each kind of link is set in ', open, '.')
}

function routeRow (site: SiteRow, part: Web3sitesPart): HTMLElement {
  const select = h('select', { className: 'select', id: `route-${site.origin}`, disabled: site.route.unreadable === true },
    ...routeOptions(site.route).map((option) => h('option', { value: option.value, textContent: option.label, disabled: option.disabled, selected: option.value === (site.route.via ?? '') })))
  select.dataset['focusKey'] = `${site.origin}|route`
  select.addEventListener('change', () => {
    // A choice leaves the control focused, and a focused control that is not settled holds every redraw (main.ts).
    select.dataset['settled'] = 'true'
    void part.setRoute(site.origin, select.value === '' ? null : select.value)
  })
  const stopped = site.route.unreadable === true || site.route.state === 'down' || site.route.state === 'no-proxy'
  return h('div', { className: 'app-route' },
    h('div', { className: 'app-route-text' },
      h('label', { htmlFor: `route-${site.origin}`, textContent: 'Tunnel for this site' }),
      h('p', { className: stopped ? 'problem' : 'muted', textContent: routeWords(site.route) }),
      part.routeRefused.has(site.origin) ? h('p', { className: 'problem', role: 'alert', textContent: 'That could not be changed. Check the tunnels under Tunnels.' }) : null),
    select)
}

/** The actions on a site's data: its files folder, Export and Import on the left, and on the right Delete, which waits for a second press. */
function actionsBar (site: SiteRow, part: Web3sitesPart): HTMLElement {
  const status = part.dataStatus.get(site.origin)
  const domain = domainOf(site)
  const noFolder = noFolderWords(site, status)
  const folder = h('button', { className: 'btn small', type: 'button', disabled: noFolder !== undefined, ...(noFolder === undefined ? {} : { title: noFolder }), onclick: () => { void part.openFolder(site.origin) } }, folderOpenIcon(), h('span', { textContent: 'Open folder' }))
  folder.dataset['focusKey'] = `${site.origin}|openFolder`
  folder.dataset['action'] = 'open-folder'
  folder.setAttribute('aria-label', `Open the files folder of ${domain}`)
  const noExport = noExportWords(status)
  const save = h('button', { className: 'btn small', type: 'button', disabled: noExport !== undefined || part.exporting.has(site.origin), ...(noExport === undefined ? {} : { title: noExport }), onclick: () => { void part.exportData(site.origin) } }, downloadIcon(), h('span', { textContent: 'Export...' }))
  save.dataset['focusKey'] = `${site.origin}|export`
  save.dataset['action'] = 'export'
  save.setAttribute('aria-label', `Export the files, browser storage and permissions of ${domain} as one archive`)
  const inUse = status?.busy === 'open' || status?.busy === 'copying'
  const noImport = noImportWords(status) ?? (inUse ? dataBusyWords(status?.busy ?? null) : undefined)
  const bring = h('button', { className: 'btn small', type: 'button', disabled: noImport !== undefined || part.importing.has(site.origin), ...(noImport === undefined ? {} : { title: noImport }), onclick: () => { void part.importData(site.origin) } }, importIcon(), h('span', { textContent: 'Import...' }))
  bring.dataset['focusKey'] = `${site.origin}|import`
  bring.dataset['action'] = 'import'
  bring.setAttribute('aria-label', `Import into ${domain}: an export made by Orivon, or a folder of files`)
  const armed = part.armedDelete === site.origin
  const remove = armed
    ? h('button', { className: 'btn small danger armed', type: 'button', textContent: 'Click again to delete', onclick: () => { void part.pressDelete(site.origin) } })
    : h('button', { className: 'btn small danger', type: 'button', disabled: inUse || part.deleting.has(site.origin), onclick: () => { void part.pressDelete(site.origin) } }, trashIcon(), h('span', { textContent: 'Delete...' }))
  remove.dataset['focusKey'] = `${site.origin}|delete`
  // The part keeps the wait for the second press, so a redraw while it waits loses nothing and the page need not hold it back.
  if (armed) remove.dataset['armInPart'] = 'true'
  remove.setAttribute('aria-label', armed ? `Click again to delete the files, browser storage, permissions and offline copy of ${domain}` : `Delete the files, browser storage, permissions and offline copy of ${domain}`)
  return h('div', { className: 'w3s-actions' }, h('div', { className: 'w3s-actions-start' }, folder, save, bring), remove)
}

/** The rows of an armed Delete: each integration and extension the site added, with its own unticked box. */
function deleteChoices (site: SiteRow, part: Web3sitesPart): HTMLElement {
  const ticked = part.ticked.get(site.origin)
  return h('ul', { className: 'w3s-remove-list', id: 'w3s-remove-choices' }, ...deleteItems(part.dataStatus.get(site.origin)).map((item) => {
    const input = h('input', { type: 'checkbox', checked: ticked?.has(item.id) === true })
    input.dataset['focusKey'] = `${site.origin}|remove|${item.id}`
    input.dataset['removeKind'] = item.kind
    input.addEventListener('change', () => {
      // A click leaves the box focused, and a focused input that is not settled holds every redraw (main.ts).
      input.dataset['settled'] = 'true'
      part.tick(site.origin, item.id, input.checked)
    })
    return h('li', {}, h('label', { className: 'check' }, input, h('span', {}, h('span', { textContent: item.name }), h('span', { className: 'muted w3s-remove-kind', textContent: ` (${item.typeWords})` }))))
  }))
}

/** The box of the Delete question that ends the site's id: ticked unless the person unticks it, with a line under it for what happens to the id and who can recognise the site afterwards. */
function idChoice (site: SiteRow, part: Web3sitesPart): HTMLElement {
  const kept = part.idKept.has(site.origin)
  const input = h('input', { type: 'checkbox', checked: !kept })
  input.dataset['focusKey'] = `${site.origin}|remove|id`
  input.dataset['removeKind'] = 'id'
  input.addEventListener('change', () => {
    // A click leaves the box focused, and a focused input that is not settled holds every redraw (main.ts).
    input.dataset['settled'] = 'true'
    part.tickId(site.origin, input.checked)
  })
  return h('div', {},
    h('ul', { className: 'w3s-remove-list', id: 'w3s-remove-id' }, h('li', {}, h('label', { className: 'check' }, input, h('span', { textContent: ID_ROW_WORDS })))),
    h('p', { className: 'w3s-status muted', role: 'status', id: 'w3s-armed-id', textContent: idWords(site, kept) }))
}

/** What a site's data actions have to say: what an export saved, why Delete waits, or what could not be done. */
function actionStatus (site: SiteRow, part: Web3sitesPart): HTMLElement | null {
  if (part.armedDelete === site.origin) {
    const status = part.dataStatus.get(site.origin)
    const armed = armedDeleteWords(site, status)
    const libraries = libraryWords(site, status, part.ticked.get(site.origin))
    const kept = keptRecordsWords(site, status, part.ticked.get(site.origin))
    return h('div', { className: 'w3s-status-block' },
      h('p', { className: 'w3s-status problem', role: 'status', id: 'w3s-armed-integrations', textContent: armed }),
      deleteItems(status).length === 0 ? null : deleteChoices(site, part),
      asksAboutId(status) ? idChoice(site, part) : null,
      kept === undefined ? null : h('p', { className: 'w3s-status muted', role: 'status', id: 'w3s-armed-kept', textContent: kept }),
      libraries === undefined ? null : h('p', { className: 'w3s-status muted', role: 'status', id: 'w3s-armed-libraries', textContent: libraries }))
  }
  const problem = part.dataProblem.get(site.origin)
  if (problem !== undefined) return h('p', { className: 'w3s-status problem', role: 'alert', textContent: problem })
  const exported = part.exported.get(site.origin)
  if (exported !== undefined) return h('p', { className: 'w3s-status muted', role: 'status', textContent: exported })
  const imported = part.imported.get(site.origin)
  if (imported !== undefined) {
    const open = imported.offerOpen ? h('button', { className: 'btn small', type: 'button', textContent: `Open ${domainOf(site)}`, onclick: () => { void part.openSite(site.origin) } }) : null
    if (open !== null) open.dataset['action'] = 'open-site'
    return h('div', { className: 'w3s-status-block' }, ...imported.lines.map((line) => h('p', { className: 'w3s-status muted', role: 'status', textContent: line })), open)
  }
  const busy = dataBusyWords(part.dataStatus.get(site.origin)?.busy ?? null)
  return busy === undefined ? null : h('p', { className: 'w3s-status muted', textContent: busy })
}

/** What an open row shows, in order: its permissions, its tunnel, what it keeps, and for a site kept offline since when, then the actions on its data. */
export function renderPanel (site: SiteRow, part: Web3sitesPart, id: string): HTMLElement {
  const rows = permissionRows(site, part)
  const panel = h('div', { className: 'w3s-panel', id },
    h('h4', { className: 'w3s-heading', textContent: 'Permissions' }),
    rows.length === 0 ? h('p', { className: 'muted', textContent: 'It has not asked for anything.' }) : h('ul', { className: 'perms' }, ...rows),
    limitRows(site, part),
    linkSchemesNote(site, part),
    routeRow(site, part),
    h('p', { className: 'muted w3s-stored', textContent: storedWords(site) }),
    site.keptOffline === null ? null : h('p', { className: 'muted w3s-kept', textContent: keptWords(site.keptOffline) }),
    actionsBar(site, part),
    actionStatus(site, part))
  return panel
}
