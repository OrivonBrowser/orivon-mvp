// The Web3sites the page knows: what main listed, which rows are open, and the switches a person moved. A switch
// goes through main, which checks the request; the list is fetched again after, so the page never shows a permission
// main no longer has. A grant or revoke made elsewhere (the site-info popover, another Settings window, install)
// arrives as `apps.changed` and reloads the same way.
import type { SiteKind } from '../../../../main/site-settings/kinds.js'
import type { OrivonInternal } from '../../shared/bridge.js'
import { coalesce } from '../../shared/coalesce.js'
import type { SettingsPart } from '../settings-parts.js'
import { budgetKey, throughKey, dataBusyWords, deletedWithFailuresWords, deletedWords, deleteFailureWords, domainOf, firstTicked, hasDeleteQuestion, listOf, openFolderFailureWords, refusedWords, removalOf } from './web3sites-model.js'
import { exportedWords, exportFailureWords, importedWords, importFailureWords } from './data-transfer-words.js'
import type { BudgetRow } from '../../../../main/standards/budget-rows.js'
import type { CapabilityRow, ExportReply, IdentityStorage, ImportOutcome, ImportReply, SiteDataStatus, SiteList, SiteRow, SiteTunnel } from './web3sites-model.js'

/** What a kind of link that stayed is told when main gave no words. */
const LINK_REFUSED = 'Orivon could not take that back. Try again.'

/** A second press after this long starts over. */
export const ARM_MS = 4000

/** The same, for a site that added something to the browser: the person reads the rows and ticks some before the second press, and each tick starts the wait over. */
export const ARM_CHOICES_MS = 20_000

/** How long a panel whose site is in use waits before it asks again: closing a tab publishes nothing the page could hear. */
export const STATUS_POLL_MS = 2000

export class Web3sitesPart implements SettingsPart {
  /** Null until main has answered. */
  sites: readonly SiteRow[] | null = null
  identity: IdentityStorage = 'not-started'
  /** True when main did not answer the first request for the list, so an empty list means "unknown", not "none". */
  failed = false
  /** The origins whose panel shows. It lives here, not in the DOM, so a redraw of the page leaves the open rows open. */
  readonly open = new Set<string>()
  /** Capabilities whose last switch was refused, by the way it was moved (true: on), so the row can say what could not be done until the next press. */
  readonly capabilityRefused = new Map<string, boolean>()
  /** What main said of a kind of link it did not take back, by `origin|scheme`, until the next press: the words of a file of the registry that cannot be used, or a plain refusal. */
  readonly linkRefused = new Map<string, string>()
  /** Capabilities whose switch has a request under way: the row holds its switch until main has answered, so a quick second press cannot cross the first. */
  readonly capabilityBusy = new Set<string>()
  /** Metered groups whose daily limit, or whose figure for an integration, has a change under way, by `budgetKey` or `throughKey`: the row holds its box until main has answered. */
  readonly budgetBusy = new Set<string>()
  /** Metered groups whose last change of the limit was refused, until the next try. */
  readonly budgetRefused = new Set<string>()
  /** Sites whose last switch of the tunnel was refused (the proxy was cleared, or the site's files are gone), so the row can say so until the next press. */
  readonly routeRefused = new Set<string>()
  /** What main said of each open site's data when its panel opened: in use, and whether it has a files folder. */
  readonly dataStatus = new Map<string, SiteDataStatus>()
  /** The site whose Delete waits for its second press. */
  armedDelete: string | null = null
  /** The items of an armed Delete the person ticked to remove with the site, by site: ids of integrations and of extensions. Empty until a box is ticked; nothing is removed unticked. */
  readonly ticked = new Map<string, Set<string>>()
  /** The sites whose armed Delete has the box that ends the site's id unticked. The box is ticked unless a site is here: ending the id is what a Delete does, and the question only shows the box for a site some integration was handed an id for. */
  readonly idKept = new Set<string>()
  /** Sites whose delete is under way. */
  readonly deleting = new Set<string>()
  /** What a site's last data action could not do, in words, until the next action. */
  readonly dataProblem = new Map<string, string>()
  /** Sites whose export is under way. */
  readonly exporting = new Set<string>()
  /** What a site's last export did, in words, until the next action. */
  readonly exported = new Map<string, string>()
  /** Sites whose import is under way. */
  readonly importing = new Set<string>()
  /** What a site's last import did, in words, until the next action. */
  readonly imported = new Map<string, ImportOutcome>()
  /** What the last delete in each list removed, in words, shown at the top of that list. */
  readonly deleted = new Map<SiteList, string>()
  /**
   * The deletes that did not finish, by origin, until the first list read after the answer: its words go to the list when that read no longer shows the
   * site (its panel went with it), and are dropped when it still does, since the site leaving the list later is not this delete's doing. `after` is how many
   * reads had begun when the answer came; a read that began before it says nothing of the delete.
   */
  private readonly unfinished = new Map<string, { readonly site: SiteRow, readonly failed: readonly string[], readonly later: readonly string[], readonly after: number }>()
  private readsBegun = 0
  private armTimer: ReturnType<typeof setTimeout> | undefined
  private pollTimer: ReturnType<typeof setTimeout> | undefined
  private loading = false
  private again = false
  private readonly reload: () => void

  constructor (private readonly bridge: OrivonInternal, private readonly notify: () => void, private readonly show: (section: string, rest: string) => void = () => {}) {
    // A bulk revoke or an install granting several capabilities at once fires `apps.changed` once per grant:
    // coalesced, it costs one refetch, not one per grant.
    this.reload = coalesce(() => { void this.fetch() })
    // Closing a tab publishes nothing, so coming back to the page is the moment an open panel's status can have changed.
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') this.refreshStatuses() })
  }

  /** Starts reading and does not wait: the section shows grey rows until main has answered. */
  load (): Promise<void> {
    void this.fetch().catch(() => { this.failed = true; this.sites = this.sites ?? []; this.notify() })
    return Promise.resolve()
  }

  /** True once this was for an `apps.changed` push. */
  handle (topic: string): boolean {
    if (topic !== 'apps.changed') return false
    this.reload()
    return true
  }

  /** Asks for the list; a request made while one is under way is answered by one more read after it, so the page never keeps a list older than the last change. */
  async fetch (): Promise<void> {
    if (this.loading) { this.again = true; return }
    this.loading = true
    try {
      do {
        this.again = false
        const read = ++this.readsBegun
        const reply = await this.bridge.request('apps', { type: 'list' }) as { apps: readonly SiteRow[], identity: IdentityStorage }
        this.sites = reply.apps
        this.failed = false
        this.identity = reply.identity
        for (const origin of [...this.open]) if (!reply.apps.some((site) => site.origin === origin)) this.open.delete(origin)
        // A site whose permissions and offline copy went leaves the list although a part could not be removed: its panel goes with it, so the words go to the list.
        for (const [origin, left] of [...this.unfinished]) {
          if (read <= left.after) continue
          this.unfinished.delete(origin)
          if (reply.apps.some((site) => site.origin === origin)) continue
          this.deleted.set(listOf(left.site), deletedWithFailuresWords(left.site, left.failed, left.later))
          this.dataProblem.delete(origin)
          this.dataStatus.delete(origin)
        }
      } while (this.again)
    } finally {
      this.loading = false
    }
    this.notify()
    this.refreshStatuses()
  }

  /** Reads again what main says of every open panel's site: a tab closed since the panel opened lifts the note and enables Delete. */
  refreshStatuses (): void {
    for (const origin of this.open) void this.loadStatus(origin)
  }

  toggle (origin: string): void {
    if (this.open.delete(origin)) {
      this.notify()
      return
    }
    this.open.add(origin)
    this.notify()
    void this.loadStatus(origin)
    // The use of the day is not pushed: opening the panel reads it as it stands.
    this.reload()
  }

  /** Asks main whether the site is in use and has a files folder; a panel opened before the answer shows both actions as they are. */
  async loadStatus (origin: string): Promise<void> {
    try {
      const reply = await this.bridge.request('web3siteData', { type: 'status', origin }) as SiteDataStatus | undefined
      if (reply !== undefined) {
        const hadItems = hasDeleteQuestion(this.dataStatus.get(origin))
        this.dataStatus.set(origin, reply)
        // A Delete pressed before the question had its items waited as long as one with nothing to read: the rows now shown get the time they need.
        if (this.armedDelete === origin && !hadItems && hasDeleteQuestion(reply)) this.arm(origin)
      }
    } catch {
      this.dataStatus.delete(origin)
    }
    this.notify()
    this.pollWhileInUse()
  }

  /** While an open panel's site is in use, asks again after a pause, unless the page is hidden: becoming visible asks at once. */
  private pollWhileInUse (): void {
    if (this.pollTimer !== undefined) return
    const inUse = [...this.open].some((origin) => dataBusyWords(this.dataStatus.get(origin)?.busy ?? null) !== undefined)
    if (!inUse) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = undefined
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') this.refreshStatuses()
    }, STATUS_POLL_MS)
  }

  async openFolder (origin: string): Promise<void> {
    this.dataProblem.delete(origin)
    this.exported.delete(origin)
    this.imported.delete(origin)
    try {
      const reply = await this.bridge.request('web3siteData', { type: 'openFolder', origin }) as { ok?: unknown, reason?: unknown } | undefined
      if (reply?.ok !== true) this.dataProblem.set(origin, openFolderFailureWords(typeof reply?.reason === 'string' ? reply.reason : undefined))
    } catch {
      this.dataProblem.set(origin, openFolderFailureWords(undefined))
    }
    this.notify()
  }

  /** Saves the site's data as one archive where the person chooses; the status line says what is in it. */
  async exportData (origin: string): Promise<void> {
    if (this.exporting.has(origin)) return
    this.dataProblem.delete(origin)
    this.exported.delete(origin)
    this.imported.delete(origin)
    this.exporting.add(origin)
    this.notify()
    try {
      const reply = await this.bridge.request('web3siteData', { type: 'export', origin }) as ExportReply | undefined
      if (reply?.ok === true) this.exported.set(origin, exportedWords(reply))
      else {
        const words = exportFailureWords(reply?.reason)
        if (words !== undefined) this.dataProblem.set(origin, words)
      }
    } catch {
      this.dataProblem.set(origin, exportFailureWords(undefined) as string)
    } finally {
      this.exporting.delete(origin)
    }
    // The site may have been opened or closed while the dialog was up.
    await this.loadStatus(origin)
  }

  /** Imports an export or a folder the person chooses; main asks which, and the status says what came in. */
  async importData (origin: string): Promise<void> {
    if (this.importing.has(origin)) return
    this.dataProblem.delete(origin)
    this.exported.delete(origin)
    this.imported.delete(origin)
    this.importing.add(origin)
    this.notify()
    const site = this.sites?.find((row) => row.origin === origin)
    try {
      const reply = await this.bridge.request('web3siteData', { type: 'import', origin }) as ImportReply | undefined
      if (reply?.ok === true) this.imported.set(origin, importedWords(reply))
      else {
        const words = importFailureWords(reply, site === undefined ? '' : domainOf(site))
        if (words !== undefined) this.dataProblem.set(origin, words)
      }
    } catch {
      this.dataProblem.set(origin, importFailureWords(undefined) as string)
    } finally {
      this.importing.delete(origin)
    }
    // The numbers under the row moved, and the site may have been opened or closed while a dialog was up.
    await this.fetch()
    await this.loadStatus(origin)
  }

  /** Opens the site in a new tab, so a site kept offline where it was exported can be kept offline here. */
  async openSite (origin: string): Promise<void> {
    try {
      await this.bridge.request('web3siteData', { type: 'openSite', origin })
    } catch {
      // A tab that did not open is seen at once: there is nothing to say.
    }
  }

  /** How long the armed Delete of a site waits for its second press. */
  private armWait (origin: string): number {
    return hasDeleteQuestion(this.dataStatus.get(origin)) ? ARM_CHOICES_MS : ARM_MS
  }

  private arm (origin: string): void {
    clearTimeout(this.armTimer)
    this.armTimer = setTimeout(() => { this.armedDelete = null; this.ticked.delete(origin); this.idKept.delete(origin); this.notify() }, this.armWait(origin))
  }

  /** Ticks or unticks an item of the armed Delete; each change keeps the Delete armed a while longer. */
  tick (origin: string, id: string, on: boolean): void {
    if (this.armedDelete !== origin) return
    const held = this.ticked.get(origin) ?? new Set<string>()
    if (on) held.add(id)
    else held.delete(id)
    this.ticked.set(origin, held)
    this.arm(origin)
    this.notify()
  }

  /** Ticks or unticks the box that ends the id of the armed Delete's site: ticked unless the person leaves it. */
  tickId (origin: string, on: boolean): void {
    if (this.armedDelete !== origin) return
    if (on) this.idKept.delete(origin)
    else this.idKept.add(origin)
    this.arm(origin)
    this.notify()
  }

  /** The first press arms Delete, the second deletes the site's files, browser storage, permissions and offline copy, and what the person ticked of what the site added to the browser. */
  async pressDelete (origin: string): Promise<void> {
    if (this.deleting.has(origin)) return
    if (this.armedDelete !== origin) {
      this.armedDelete = origin
      this.ticked.set(origin, new Set(firstTicked(this.dataStatus.get(origin))))
      this.idKept.delete(origin)
      this.unfinished.delete(origin)
      this.dataProblem.delete(origin)
      this.exported.delete(origin)
      this.imported.delete(origin)
      this.arm(origin)
      this.notify()
      return
    }
    clearTimeout(this.armTimer)
    this.armedDelete = null
    const site = this.sites?.find((row) => row.origin === origin)
    const { integrations, extensions, libraries, keptRecords, keepId, names } = removalOf(this.dataStatus.get(origin), this.ticked.get(origin), this.idKept.has(origin))
    this.ticked.delete(origin)
    this.idKept.delete(origin)
    this.deleting.add(origin)
    this.notify()
    try {
      const remove = integrations.length + extensions.length + libraries.length === 0 && !keptRecords && !keepId ? {} : { remove: { integrations, extensions, libraries, keptRecords, ...(keepId ? { keepId } : {}) } }
      const reply = await this.bridge.request('web3siteData', { type: 'delete', origin, ...remove }) as { ok?: unknown, failed?: unknown, later?: unknown, refused?: unknown } | undefined
      this.unfinished.delete(origin)
      if (reply?.ok === true) {
        if (site !== undefined) this.deleted.set(listOf(site), deletedWords(site, names))
        this.open.delete(origin)
        this.dataStatus.delete(origin)
      } else if (typeof reply?.refused === 'string') {
        // The status is read again: a site in use then shows its note, and any other reason is worded here.
        await this.loadStatus(origin)
        if (dataBusyWords(this.dataStatus.get(origin)?.busy ?? null) === undefined) this.dataProblem.set(origin, refusedWords(reply.refused))
      } else {
        const wordsOf = (value: unknown): string[] => Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []
        const left = { failed: wordsOf(reply?.failed), later: wordsOf(reply?.later) }
        if (site !== undefined) this.unfinished.set(origin, { site, ...left, after: this.readsBegun })
        this.dataProblem.set(origin, deleteFailureWords(left.failed, left.later))
      }
    } catch {
      this.dataProblem.set(origin, deleteFailureWords([]))
    } finally {
      this.deleting.delete(origin)
    }
    await this.fetch()
  }

  async setCapability (origin: string, row: CapabilityRow, on: boolean): Promise<void> {
    const key = `${origin}|${row.capability}`
    if (this.capabilityBusy.has(key)) return
    this.capabilityRefused.delete(key)
    this.capabilityBusy.add(key)
    this.notify()
    try {
      const reply = await this.bridge.request('apps', { type: 'setCapability', origin, capability: row.capability, on, patterns: row.patterns }) as { ok?: unknown } | undefined
      if (reply?.ok !== true) this.capabilityRefused.set(key, on)
    } catch {
      this.capabilityRefused.set(key, on)
    } finally {
      this.capabilityBusy.delete(key)
    }
    await this.fetch()
  }

  async revokePickedPath (origin: string, pickId: string): Promise<void> {
    await this.bridge.request('apps', { type: 'revokePickedPath', origin, pickId })
    await this.fetch()
  }

  async forgetLink (origin: string, scheme: string): Promise<void> {
    const key = `${origin}|${scheme}`
    this.linkRefused.delete(key)
    try {
      const reply = await this.bridge.request('apps', { type: 'forgetLink', origin, scheme }) as { ok?: unknown, detail?: unknown } | undefined
      if (reply?.ok !== true) this.linkRefused.set(key, typeof reply?.detail === 'string' ? reply.detail : LINK_REFUSED)
    } catch {
      this.linkRefused.set(key, LINK_REFUSED)
    }
    await this.fetch()
  }

  /** Takes the person to the Link schemes list of Integrations, where the app each kind of link opens in is chosen. */
  openLinkSchemes (): void {
    this.show('integrations', '/type/link-scheme')
  }

  async forgetAnswer (origin: string, kind: SiteKind): Promise<void> {
    await this.bridge.request('apps', { type: 'forgetAnswer', origin, kind })
    await this.fetch()
  }

  async forgetDevice (origin: string, key: string): Promise<void> {
    await this.bridge.request('apps', { type: 'forgetDevice', origin, key })
    await this.fetch()
  }

  /** Sends the site through a tunnel, or through none (null). */
  /** Changes the daily limit of a metered group the site holds; the list is read again after, so the row shows the budget main holds. */
  async setBudget (origin: string, row: Pick<BudgetRow, 'code' | 'group'>, dailyBudget: number | null): Promise<void> {
    await this.changeBudget(budgetKey(origin, row), { type: 'setBudget', origin, code: row.code, group: row.group, dailyBudget })
  }

  /** Changes what the site may use of a metered group through the integrations that spend it for the site: never no limit, and the integration is main's to find. */
  async setThroughBudget (origin: string, row: Pick<BudgetRow, 'code' | 'group'>, dailyBudget: number): Promise<void> {
    await this.changeBudget(throughKey(origin, row), { type: 'setBudgetThrough', origin, code: row.code, group: row.group, dailyBudget })
  }

  /** A change of a limit or of a figure: held under `key` while main answers, remembered when it was refused or failed, and the list read again after. */
  private async changeBudget (key: string, command: Readonly<Record<string, unknown>>): Promise<void> {
    if (this.budgetBusy.has(key)) return
    this.budgetBusy.add(key)
    this.budgetRefused.delete(key)
    this.notify()
    try {
      const reply = await this.bridge.request('apps', command) as { ok?: unknown } | undefined
      if (reply?.ok !== true) this.budgetRefused.add(key)
    } catch {
      this.budgetRefused.add(key)
    } finally {
      this.budgetBusy.delete(key)
    }
    await this.fetch()
  }

  async setRoute (origin: string, kind: SiteTunnel | null): Promise<void> {
    this.routeRefused.delete(origin)
    try {
      const reply = await this.bridge.request('apps', { type: 'setRoute', origin, kind }) as { ok?: unknown } | undefined
      if (reply?.ok !== true) this.routeRefused.add(origin)
    } catch {
      this.routeRefused.add(origin)
    }
    await this.fetch()
  }
}
