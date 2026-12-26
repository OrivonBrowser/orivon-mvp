import type { SiteInfo } from '../../main/permissions/site-info.js'
import type { SiteTrust } from '../../main/browsing/site-trust.js'
import type { AddIntegrationResult, ApplyResult, ProxyAddressResult, SiteDataSnapshot, TunnelResult, UseSwitchResult, WalletChoiceResult } from '../../main/permissions/site-info-ipc.js'
import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { closeOnEscape } from '../pages/shared/escape-closes.js'
import type { ApplyOutcome } from '../../main/install/app-updates.js'
import { renderMainPage } from './main-view.js'
import { renderWeb3Page } from './web3-view.js'
import { renderDataPage } from './data-view.js'
import { renderLoadingPage } from './loading-view.js'
import { createTunnelsPage } from './tunnels-page.js'
import { renderUsesPage } from './uses-view.js'
import type { BudgetState } from './uses-view.js'
import { renderAddressPage } from './wallet-view.js'
import type { AddNotice } from './uses-view.js'
import { BUDGET_NOT_SET, budgetKeyOf, notAddedWords } from './uses-model.js'
import type { BringsRow, CodeUseRow } from '../../main/permissions/site-uses.js'
import type { SitePermissionsView } from '../../main/site-settings/site-permissions-view.js'
import type { SiteKind } from '../../main/site-settings/kinds.js'
import type { DataPageView } from './data-view.js'

// The site-info popup's whole job: fetch this ONE origin's info, render
// whichever of the four pages is current, and stage capability switches
// until Confirm. No live push channel (unlike the chrome view's
// ShellState) -- the popup is built fresh on every open
// (src/main/permissions/site-info-panel.ts), so there is nothing to keep
// in sync across opens, matching ../settings/main.ts's own reasoning.

interface OrivonSiteInfo {
  get: () => Promise<SiteInfo | null>
  trust: () => Promise<SiteTrust | null>
  data: () => Promise<SiteDataSnapshot | null>
  apply: (changes: ReadonlyArray<{ capability: CapabilityKind, on: boolean, shownPatterns: readonly Pattern[] }>) => Promise<ApplyResult | null>
  sitePermissions: () => Promise<SitePermissionsView | null>
  setSitePermission: (kind: string, value: string) => Promise<SitePermissionsView | null>
  revokePickedPath: (pickId: string) => Promise<SiteInfo | null>
  useSwitch: (code: string, group: string, on: boolean) => Promise<UseSwitchResult | null>
  useBudget: (code: string, group: string, dailyBudget: number | null) => Promise<UseSwitchResult | null>
  accountSwitch: (id: string) => Promise<UseSwitchResult | null>
  walletChoice: (code: string, mode?: 'main' | 'separate', listId?: string) => Promise<WalletChoiceResult | null>
  addIntegration: (id: string) => Promise<AddIntegrationResult | null>
  openIntegration: (id: string) => Promise<boolean>
  applyUpdate: (cid: string) => Promise<ApplyOutcome>
  setTunnel: (kind: string | null, shownOrigin?: string) => Promise<TunnelResult | null>
  setSiteAlways: (on: boolean, shownOrigin: string) => Promise<TunnelResult | null>
  setBrowserTunnel: (kind: string | null) => Promise<TunnelResult | null>
  setNodesTunnel: (on: boolean) => Promise<TunnelResult | null>
  setProxyAddress: (text: string) => Promise<ProxyAddressResult | null>
  testTunnel: (kind: string) => Promise<unknown>
  openHome: () => Promise<void>
  openSupport: () => Promise<void>
  clearBrowserData: () => Promise<boolean>
  deleteLocalFile: () => Promise<boolean>
  removeCookie: (key: string) => Promise<void>
  clearCookies: () => Promise<void>
  reload: () => Promise<void>
  reviewPermissions: () => Promise<void>
  setLoadFrom: (row: string | null) => Promise<boolean>
  setCrossCheck: (on: boolean) => Promise<boolean>
  openLoadOrder: () => Promise<void>
  openSiteSettings: () => Promise<void>
  openTunnelSettings: (everywhere: boolean) => Promise<void>
  openTunnelPage: (kind: string) => Promise<void>
  openExtensions: () => Promise<void>
  openCertificate: () => Promise<void>
  openScoreHelp: () => Promise<void>
  reportHeight: (height: number) => void
  close: () => void
  initialPage: 'main' | 'web3' | 'tunnels' | 'uses'
  origin: string | null
}

declare global {
  interface Window {
    orivonSiteInfo?: OrivonSiteInfo
  }
}

function must<T> (value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

// A hard throw, unlike newtab.ts's graceful degrade: this popup's preload
// path is fixed at construction (site-info-panel.ts) and never anything
// but preload/site-info.ts, so `orivonSiteInfo` missing here means the
// preload itself failed, not a legitimately unprivileged load.
const bridge = must(window.orivonSiteInfo, 'orivonSiteInfo not exposed -- preload did not run')

closeOnEscape(document, () => { bridge.close() })

const mainSection = must(document.querySelector<HTMLElement>('#main-page'), '#main-page missing')
const web3Section = must(document.querySelector<HTMLElement>('#web3-page'), '#web3-page missing')
const dataSection = must(document.querySelector<HTMLElement>('#data-page'), '#data-page missing')
const tunnelsSection = must(document.querySelector<HTMLElement>('#tunnels-page'), '#tunnels-page missing')
const loadingSection = must(document.querySelector<HTMLElement>('#loading-page'), '#loading-page missing')
const usesSection = must(document.querySelector<HTMLElement>('#uses-page'), '#uses-page missing')
const addressSection = must(document.querySelector<HTMLElement>('#address-page'), '#address-page missing')

type Page = 'main' | 'web3' | 'data' | 'tunnels' | 'loading' | 'uses' | 'address'

let page: Page = bridge.initialPage
let info: SiteInfo | null = null
let trust: SiteTrust | null = null
let trustFetched = false
const PENDING_RETRY_MS = 2_000
let data: SiteDataSnapshot | null = null
/** Capability -> the switch's staged position, only for a row the person
 * has actually moved this open. Cleared on Confirm/Cancel. */
const staged = new Map<CapabilityKind, boolean>()
let pendingStaleCapabilities = new Set<CapabilityKind>()
let showReloadBanner = false
/** Why the last try at the offered update did not install, shown on its card. */
let updateFailure: string | null = null
/** Null for a site with no per-site settings: an app, which its capability rows already cover. */
let sitePermissions: SitePermissionsView | null = null
/** Kinds the person set in this visit stay listed even when put back to their default. */
const touchedKinds = new Set<SiteKind>()
let permissionsMoreOpen = false
let permissionsChanged = false
let dataView: DataPageView = { cookiesOpen: false, armed: null, deleted: false, failed: false }
/** The Load from page was just opened: its first drawing puts the keyboard on the lit radio. */
let loadingOpened = false
let disarmTimer: ReturnType<typeof setTimeout> | undefined
/** A second press within this long confirms a delete. */
const ARM_MS = 4000

/** The wallet code whose address page is open, and whether it was just opened (its first drawing puts the keyboard on the lit radio). */
let addressCode: string | null = null
let addressOpened = false

/** Why the last Add to browser did not add what it was pressed for, drawn under the Brings its own list. */
let addNotice: AddNotice | null = null

/** The daily limit being changed on the Uses page, and why main did not change the last one. */
let budgetState: BudgetState | null = null

/** The tunnels page was opened from the Uses page, so it has a way back there; the address bar's tunnel button opens it with none. */
let tunnelsFromUses = false

const tunnelsPage = createTunnelsPage({
  bridge,
  getInfo: () => info,
  setInfo: (next) => { info = next },
  redraw: () => { renderCurrent() },
  back: () => tunnelsFromUses ? () => { tunnelsFromUses = false; page = 'uses'; renderCurrent() } : undefined
})

/** Measured from where the content actually ENDS, matching
 * ../settings/main.ts's own reportContentHeight exactly -- see that
 * file's own doc for why `.page`'s own height cannot be used directly. */
function reportContentHeight (): void {
  const root = document.querySelector<HTMLElement>('.page')
  if (root === null) return
  const top = root.getBoundingClientRect().top
  let bottom = top
  for (const child of root.children) {
    if (child instanceof HTMLElement && !child.hidden) bottom = Math.max(bottom, child.getBoundingClientRect().bottom)
  }
  const paddingBottom = parseFloat(getComputedStyle(root).paddingBottom)
  bridge.reportHeight(Math.ceil(bottom - top + paddingBottom))
}

function renderCurrent (): void {
  mainSection.hidden = page !== 'main'
  web3Section.hidden = page !== 'web3'
  dataSection.hidden = page !== 'data'
  tunnelsSection.hidden = page !== 'tunnels'
  loadingSection.hidden = page !== 'loading'
  usesSection.hidden = page !== 'uses'
  addressSection.hidden = page !== 'address'

  if (page === 'main' && info !== null) {
    const permissions = sitePermissions === null ? null : { view: sitePermissions, touched: touchedKinds, moreOpen: permissionsMoreOpen, changed: permissionsChanged, joined: info.capabilityRows.length > 0 }
    renderMainPage(mainSection, info, trust, staged, pendingStaleCapabilities, showReloadBanner, permissions, {
      onToggle: (capability, next) => {
        pendingStaleCapabilities.delete(capability)
        const originalRow = info?.capabilityRows.find((r) => r.capability === capability)
        if (originalRow !== undefined && originalRow.on === next) staged.delete(capability)
        else staged.set(capability, next)
        renderCurrent()
      },
      onRevokePickedPath: (pickId) => { void revokePickedPathAndRefresh(pickId) },
      onConfirm: () => { void confirmStaged() },
      onCancel: () => { staged.clear(); pendingStaleCapabilities = new Set(); renderCurrent() },
      onOpenWeb3: () => { void openWeb3() },
      onOpenData: () => { void openData() },
      onOpenCertificate: () => { void bridge.openCertificate() },
      onOpenSiteSettings: () => { void bridge.openSiteSettings() },
      permissions: {
        onChoose: (kind, value) => { void chooseSitePermission(kind, value) },
        onToggleMore: () => { permissionsMoreOpen = !permissionsMoreOpen; renderCurrent() },
        onReload: () => { void bridge.reload() }
      },
      onManageExtensions: () => { void bridge.openExtensions() },
      onReload: () => { void bridge.reload() },
      onReviewPermissions: () => { void bridge.reviewPermissions() },
      onApplyUpdate: (cid) => { void applyUpdate(cid) },
      onOpenHome: () => { void bridge.openHome() },
      onOpenSupport: () => { void bridge.openSupport() },
      onOpenLoadFrom: () => { page = 'loading'; loadingOpened = true; renderCurrent() },
      onUseMyOrder: () => { void chooseLoadFrom(null) },
      onOpenUses: () => { page = 'uses'; renderCurrent() }
    }, updateFailure)
  } else if (page === 'tunnels' && info !== null) {
    tunnelsPage.render(tunnelsSection, info)
  } else if (page === 'loading' && info !== null) {
    renderLoadingPage(loadingSection, info, trust, {
      onBack: () => { page = 'main'; renderCurrent() },
      onChoose: (row) => { void chooseLoadFrom(row) },
      onCrossCheck: (on) => { void chooseCrossCheck(on) },
      onOpenOrder: () => { void bridge.openLoadOrder() }
    }, loadingOpened)
    loadingOpened = false
  } else if (page === 'uses' && info !== null) {
    renderUsesPage(usesSection, info, {
      onBack: () => { budgetState = null; page = 'main'; renderCurrent() },
      onToggle: (row, next) => { void switchUse(row, next) },
      onBudget: (row, value) => { void setBudget(row, value) },
      onChange: (target) => { tunnelsFromUses = true; page = target; renderCurrent() },
      onChangeAddress: (code) => { addressCode = code; addressOpened = true; page = 'address'; renderCurrent() },
      onAdd: (row) => { void addIntegration(row) },
      onOpen: (row) => { void bridge.openIntegration(row.id) },
      onAccountOff: (row) => { void switchAccount(row) }
    }, addNotice ?? undefined, budgetState ?? undefined)
  } else if (page === 'address' && info !== null) {
    renderAddressPage(addressSection, info.wallet?.find((row) => row.code === addressCode), {
      onBack: () => { page = 'uses'; renderCurrent() },
      onMode: (code, mode) => { void chooseAddress(code, mode, undefined) },
      onList: (code, listId) => { void chooseAddress(code, undefined, listId) }
    }, addressOpened)
    addressOpened = false
  } else if (page === 'web3') {
    renderWeb3Page(web3Section, trust, () => { page = 'main'; renderCurrent() }, () => { void bridge.openScoreHelp() })
  } else if (page === 'data' && info !== null) {
    renderDataPage(dataSection, data, info.pickedPathRows, dataView, {
      onBack: () => { page = 'main'; renderCurrent() },
      onClearBrowserData: () => { press('site', clearBrowserData) },
      onToggleCookies: () => { dataView = { ...dataView, cookiesOpen: !dataView.cookiesOpen }; renderCurrent() },
      onRemoveCookie: (key) => { void removeCookie(key) },
      onClearCookies: () => { press('cookies', clearCookies) },
      onReload: () => { void bridge.reload() },
      onRevokePickedPath: (pickId) => { void revokePickedPathAndRefresh(pickId) },
      ...(info.origin.startsWith('file:') ? { onDeleteLocalFile: () => { press('file', deleteLocalFile) } } : {})
    })
  }
  reportContentHeight()
}

/** Takes the offered update. Main asks the confirmation Trust & Force needs; the tabs reload when it installs, and this popup is done. */
async function applyUpdate (cid: string): Promise<void> {
  const outcome = await bridge.applyUpdate(cid)
  if (outcome.ok) {
    bridge.close()
    return
  }
  updateFailure = outcome.reason === 'declined' ? null : `Could not switch: ${outcome.reason}`
  info = await bridge.get()
  renderCurrent()
}

function stillAsking (t: typeof trust): boolean {
  return t?.judged.status === 'pending' || t?.homePending === true || t?.mix.providers.some((p) => p.says === 'asking') === true
}

async function ensureTrust (): Promise<void> {
  if (trustFetched) return
  trustFetched = true
  trust = await bridge.trust()
  if (stillAsking(trust)) setTimeout(() => { void refreshPendingTrust() }, PENDING_RETRY_MS)
}

/** The Web3 Score provider was still being asked: ask again until it answers, then repaint. */
async function refreshPendingTrust (): Promise<void> {
  trust = await bridge.trust()
  renderCurrent()
  if (stillAsking(trust)) setTimeout(() => { void refreshPendingTrust() }, PENDING_RETRY_MS)
}

/** Stores where this site loads from and reloads the tab, which closes this popup; one that stays reads what loads the page now. */
async function chooseLoadFrom (row: string | null): Promise<void> {
  const stored = await bridge.setLoadFrom(row)
  page = 'main'
  renderCurrent()
  if (!stored) return
  trust = await bridge.trust()
  renderCurrent()
}

async function chooseCrossCheck (on: boolean): Promise<void> {
  if (await bridge.setCrossCheck(on)) return
  // Main refused: the switch goes back to what is stored.
  renderCurrent()
}

/** Moves one switch of the Uses page; main answers the info as it is after, which is drawn whether or not the switch moved. */
async function switchUse (row: CodeUseRow, next: boolean): Promise<void> {
  budgetState = null
  const result = await bridge.useSwitch(row.code, row.group, next)
  if (result !== null) info = result.info
  renderCurrent()
}

/** Sends a new daily limit for a metered row. The box waits for main's answer; the row then shows the limit main holds, and says so when it kept the old one. */
async function setBudget (row: CodeUseRow, value: number): Promise<void> {
  // The change names the module's code, which the row's budget carries; a row with no budget has no box to send from.
  if (row.budget === undefined) return
  const key = budgetKeyOf(row)
  budgetState = { key, busy: true }
  renderCurrent()
  const result = await bridge.useBudget(row.budget.code, row.group, value)
  if (result !== null) info = result.info
  budgetState = result?.ok === true ? null : { key, busy: false, words: BUDGET_NOT_SET }
  renderCurrent()
}

/** Takes back the account a site let its own integration use. Main answers the info as it is after, which no longer names the account. */
async function switchAccount (row: BringsRow): Promise<void> {
  const result = await bridge.accountSwitch(row.id)
  if (result !== null) info = result.info
  renderCurrent()
}

/** Moves the address of one wallet code. Main answers the info as it is after, which is drawn whether or not the address moved. */
async function chooseAddress (code: string, mode: 'main' | 'separate' | undefined, listId: string | undefined): Promise<void> {
  const result = await bridge.walletChoice(code, mode, listId)
  if (result !== null) info = result.info
  renderCurrent()
}

/** Starts the install of one integration the site brings. Main asks the question in the tab and answers how it ended; the popup may already be closed by then. */
async function addIntegration (row: BringsRow): Promise<void> {
  addNotice = null
  const result = await bridge.addIntegration(row.id)
  if (result !== null) info = result.info
  if (result === null || result.outcome === 'refused') addNotice = { id: row.id, words: notAddedWords(row.name, result?.words) }
  renderCurrent()
}

async function openWeb3 (): Promise<void> {
  page = 'web3'
  renderCurrent() // paint immediately with whatever trust is already known
  await ensureTrust()
  if (page === 'web3') renderCurrent()
}

async function openData (): Promise<void> {
  page = 'data'
  renderCurrent()
  data = await bridge.data()
  if (page === 'data') renderCurrent()
}

async function confirmStaged (): Promise<void> {
  if (info === null || staged.size === 0) return
  const changes = [...staged.entries()].map(([capability, on]) => {
    const row = info?.capabilityRows.find((r) => r.capability === capability)
    return { capability, on, shownPatterns: row?.patterns ?? [] }
  })
  const result = await bridge.apply(changes)
  staged.clear()
  if (result === null) { renderCurrent(); return }
  info = result.info
  pendingStaleCapabilities = new Set(result.staleCapabilities)
  showReloadBanner = result.staleCapabilities.length + result.refusedCapabilities.length < changes.length
  renderCurrent()
}

async function chooseSitePermission (kind: SiteKind, value: string): Promise<void> {
  const next = await bridge.setSitePermission(kind, value)
  // A refusal changed nothing: draw again so the select goes back to what is stored.
  if (next === null) { renderCurrent(); return }
  touchedKinds.add(kind)
  sitePermissions = next
  permissionsChanged = true
  renderCurrent()
}

async function revokePickedPathAndRefresh (pickId: string): Promise<void> {
  const result = await bridge.revokePickedPath(pickId)
  if (result !== null) info = result
  renderCurrent()
}

/** First press arms a deleting button, the second (within `ARM_MS`) does it. */
function press (target: 'cookies' | 'site' | 'file', run: () => Promise<void>): void {
  if (disarmTimer !== undefined) clearTimeout(disarmTimer)
  disarmTimer = undefined
  if (dataView.armed === target) {
    dataView = { ...dataView, armed: null }
    renderCurrent()
    void run()
    return
  }
  dataView = { ...dataView, armed: target }
  disarmTimer = setTimeout(() => { dataView = { ...dataView, armed: null }; renderCurrent() }, ARM_MS)
  renderCurrent()
  document.getElementById(target === 'cookies' ? 'clear-cookies' : target === 'file' ? 'clear-file' : 'clear-site')?.focus()
}

/** Whatever was deleted, the page reads again and the tab is asked to reload to show it. */
async function afterDelete (): Promise<void> {
  dataView = { ...dataView, deleted: true }
  showReloadBanner = true
  data = await bridge.data()
  renderCurrent()
}

/** A local file's data is gone and the tab shows the page as it was, so it reloads, into the session every unrecorded file shares. */
async function deleteLocalFile (): Promise<void> {
  // Some of it stayed: the popover stays open to say so, and the button tries again.
  if (!await bridge.deleteLocalFile()) {
    dataView = { ...dataView, failed: true }
    data = await bridge.data()
    renderCurrent()
    return
  }
  await bridge.reload()
  bridge.close()
}

async function clearBrowserData (): Promise<void> {
  dataView = { ...dataView, failed: !await bridge.clearBrowserData() }
  await afterDelete()
}

async function clearCookies (): Promise<void> {
  await bridge.clearCookies()
  await afterDelete()
}

async function removeCookie (key: string): Promise<void> {
  await bridge.removeCookie(key)
  await afterDelete()
  // The row that held the keyboard is gone: it goes to the next delete button, or the list's toggle.
  document.querySelector<HTMLElement>('.cookie-row .icon-btn, #cookies-toggle')?.focus()
}

async function init (): Promise<void> {
  const [loaded, permissions] = await Promise.all([bridge.get(), bridge.sitePermissions()])
  info = loaded
  sitePermissions = permissions
  renderCurrent()
  // Always fetched, not only when opening the Web3 page: the main page's
  // own connection row needs the real secure/insecure/cached state too,
  // never the "Web3 Score" placeholder past the very first paint.
  await ensureTrust()
  renderCurrent()
}

void init()
