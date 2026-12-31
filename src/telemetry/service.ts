// The running telemetry of one profile process: it counts while the person's consent is live, sends
// when a report is due, and answers the Settings page and the welcome screen. Every effect it has on
// the outside (the clock, the network, the machine identifier, the windows) is injected, so the whole
// life cycle of a choice (accept, count, send, withdraw, delete) is tested without Electron.
//
// The consent is read fresh from the system-wide file on every tick and every question, never held:
// a choice made in another profile of the same computer applies here at the next tick.
import {
  applyEvent, periodOf, pruneSitePeriods, resetSession, INTERNAL_SITE, SHELL_APP_ID, type AccountingState, type SiteKey, type TelemetryEvent
} from './accounting.js'
import {
  NOTICE_VERSION, REFUSAL_KEEPS_EARLIER, SITES_NOTICE_VERSION, acceptedNotice, changesSince, effectiveConsent, recordChoice, refuseUpdate, renewalDue, shouldOfferAtWelcome, type ConsentRecord, type ConsentSource
} from './consent.js'
import {
  INSTALL_ID_PLACEHOLDER, buildErasePayload, buildPackagesPayload, buildSitesPayload, buildUsagePayload, type ConsentState, type ErasePayload,
  type PackagesPayload, type SitesPayload, type UsagePayload
} from './disclosure.js'
import { initialKindState, runSendCycle, withdrawn, type SendCycleState } from './engine.js'
import type { HistoryEntry } from './history.js'
import { resolveInstallId, type MachineIdReaders } from './install-id.js'
import type { Country } from './country.js'
import { initialPackageUse, noteUsed, prunePackagePeriods, syncInstalled, usedToday, type PackageUse } from './packages.js'
import type { SystemStore } from './system-store.js'
import type { TelemetryStore } from './store.js'
import type { Sender } from './transport.js'
import { reconcileWindowFocus, type TrackedWindow } from './window-focus.js'

export interface ServiceDeps {
  readonly store: TelemetryStore
  readonly system: SystemStore
  readonly version: string
  readonly country: () => Country
  /** The app a tagged installer opened on this profile's first run, from the profile's folder; null when none, or when what is stored is not on the shipped list. */
  readonly flavour: () => string | null
  /** The packages added through a site the browser lists as Featured and installed now, by name: the only ones counted or reported. */
  readonly packages: () => readonly string[]
  readonly machineReaders: MachineIdReaders
  readonly randomId: () => string
  readonly clock: () => number
  readonly send: Sender
  readonly sendErase: (payload: ErasePayload) => Promise<boolean>
  /** The width of a period's random send offset; a test build may narrow it. */
  readonly offsetWindowMs?: number
  /** How often a running month's snapshot goes again; a test build may shorten it from a day. */
  readonly snapshotEveryMs?: number
  /** Something a page may be showing changed. */
  readonly notify: () => void
}

export interface TelemetryStatus {
  readonly consent: ConsentState
  /** Telemetry is on under an acceptance that does not cover Orivon Search's own statistics. */
  readonly withoutSites: boolean
  readonly country: Country
  /** Whether the person ever accepted: with no acceptance nothing was sent, so there is nothing to delete. */
  readonly everAccepted: boolean
  /** The ID this computer reports under, once telemetry is on; null before, because the machine is not read until then. */
  readonly installId: string | null
  readonly usage: UsagePayload
  readonly sites: SitesPayload
  readonly packages: PackagesPayload
  readonly sent: readonly HistoryEntry[]
}

/** How many months of the site split stay on disk: the running one, the one just closed, and one spare. */
const KEPT_SITE_PERIODS = 3

export class TelemetryService {
  private cycle: SendCycleState
  private accounting: AccountingState
  private packageUse: PackageUse
  private measuring = false
  private focusedIds: ReadonlySet<number> = new Set()
  private siteInFront: SiteKey = INTERNAL_SITE
  private cachedInstallId: string | undefined
  /** The send cycle running now, if any. */
  private sending: Promise<void> | undefined
  /** Bumped by every withdrawal and erase: a send cycle that began under an older number writes nothing back. */
  private generation = 0
  /** Counting changed since the last write to disk. */
  private dirty = false

  constructor (private readonly deps: ServiceDeps) {
    // The sessions the previous process had open are not this one's: an interval it never closed is never credited.
    this.accounting = resetSession(deps.store.getAccountingState())
    this.packageUse = deps.store.getPackageUse()
    this.cycle = this.cycleFromStore()
  }

  private cycleFromStore (): SendCycleState {
    const { store } = this.deps
    return {
      accounting: this.accounting,
      history: store.getHistoryState(),
      usage: { ...initialKindState, schedule: store.getSchedule('usage') },
      sites: { ...initialKindState, schedule: store.getSchedule('sites') },
      packages: { ...initialKindState, schedule: store.getSchedule('packages') }
    }
  }

  async consentRecord (): Promise<ConsentRecord> {
    return await this.deps.system.readConsent()
  }

  async consent (): Promise<ConsentState> {
    return effectiveConsent(await this.consentRecord())
  }

  async offerAtWelcome (): Promise<boolean> {
    return shouldOfferAtWelcome(await this.consentRecord(), this.deps.clock())
  }

  /** The sentences for the welcome screen's renewal question when an acceptance is due to be asked again, else undefined. */
  async renewalAtStart (): Promise<readonly string[] | undefined> {
    const record = await this.consentRecord()
    if (!renewalDue(record)) return undefined
    return refuseUpdate(record) === undefined ? changesSince(record) : [...changesSince(record), REFUSAL_KEEPS_EARLIER]
  }

  private installIdFor (): Promise<string> {
    return resolveInstallId(
      this.deps.machineReaders,
      { read: () => this.deps.system.readFallbackId(), write: (id) => this.deps.system.writeFallbackId(id) },
      this.deps.randomId
    )
  }

  private async installId (): Promise<string> {
    this.cachedInstallId ??= await this.installIdFor()
    return this.cachedInstallId
  }

  private apply (event: TelemetryEvent): void {
    this.accounting = applyEvent(this.accounting, event)
    this.deps.store.setAccountingState(this.accounting)
    this.dirty = true
  }

  /** Forgets what this profile counted before a "Delete my data" asked in any profile of the computer. */
  private async followErase (): Promise<void> {
    const erasedAtMs = (await this.consentRecord()).erasedAtMs ?? 0
    if (erasedAtMs <= this.deps.store.getErasedAtMs()) return
    this.generation += 1
    await this.deps.store.eraseMeasurements(erasedAtMs)
    this.accounting = this.deps.store.getAccountingState()
    this.packageUse = this.deps.store.getPackageUse()
    this.cycle = this.cycleFromStore()
    this.measuring = false
  }

  /** Starts or stops counting to match the consent as it is now. */
  private async syncMeasuring (): Promise<boolean> {
    await this.followErase()
    const live = (await this.consent()) === 'accepted'
    const now = this.deps.clock()
    if (live && !this.measuring) {
      this.measuring = true
      this.apply({ kind: 'session-start', atMs: now, app: SHELL_APP_ID })
      this.apply({ kind: 'site', atMs: now, site: this.siteInFront })
      if (this.focusedIds.size > 0) this.apply({ kind: 'focus', atMs: now, app: SHELL_APP_ID })
    } else if (!live && this.measuring) {
      this.measuring = false
      this.apply({ kind: 'blur', atMs: now })
      this.apply({ kind: 'session-stop', atMs: now, app: SHELL_APP_ID })
    }
    return live
  }

  /** The site now in front changed. Remembered even while nothing is counted, so counting starts on the right one. */
  noteSite (site: SiteKey): void {
    this.siteInFront = site
    if (this.measuring) this.apply({ kind: 'site', atMs: this.deps.clock(), site })
  }

  /**
   * A package's integration did something that counts as using it (`src/main/integrations/package-use.ts` says what), or its page opened. Counted once for each UTC day,
   * only while the acceptance is live and only for a package the browser reports (`deps.packages`): any other is not kept, not even its name.
   */
  notePackageUsed (name: string): void {
    if (!this.measuring) return
    const now = this.deps.clock()
    if (usedToday(this.packageUse, name, now) || !this.deps.packages().includes(name)) return
    this.setPackageUse(noteUsed(this.packageUse, name, now))
  }

  private setPackageUse (next: PackageUse): void {
    if (next === this.packageUse) return
    this.packageUse = next
    this.deps.store.setPackageUse(next)
    this.dirty = true
  }

  /** Lists what is installed now in the running month, and lets what is not installed any more stay listed as such. */
  private syncPackages (): void {
    this.setPackageUse(syncInstalled(this.packageUse, this.deps.packages(), this.deps.clock()))
  }

  /** A suspend or resume of the computer. */
  notePower (kind: 'suspend' | 'resume'): void {
    if (this.measuring) this.apply({ kind, atMs: this.deps.clock() })
  }

  /** What the checkpoint timer does: follow the consent, follow the windows, settle the counting and write it down. */
  async checkpointTick (windows: readonly TrackedWindow[], interacting: boolean): Promise<void> {
    const live = await this.syncMeasuring()
    const now = this.deps.clock()
    const reconciled = reconcileWindowFocus(this.focusedIds, windows)
    this.focusedIds = reconciled.nextFocusedIds
    if (!live) {
      // Counting stopped since the last write (a withdrawal made in another profile): write its end, local state only.
      if (this.dirty) await this.writeLocal()
      return
    }
    if (reconciled.transition === 'gained-focus') this.apply({ kind: 'focus', atMs: now, app: SHELL_APP_ID })
    else if (reconciled.transition === 'lost-focus') this.apply({ kind: 'blur', atMs: now })
    if (interacting) this.apply({ kind: 'interaction', atMs: now })
    this.apply({ kind: 'checkpoint', atMs: now })
    this.accounting = pruneSitePeriods(this.accounting, KEPT_SITE_PERIODS)
    this.deps.store.setAccountingState(this.accounting)
    this.syncPackages()
    this.setPackageUse(prunePackagePeriods(this.packageUse, KEPT_SITE_PERIODS))
    await this.writeLocal()
  }

  private async writeLocal (): Promise<void> {
    this.dirty = false
    await this.deps.store.checkpoint()
  }

  /** The browser is quitting: close the counting down and write it. */
  async stop (): Promise<void> {
    if (this.measuring) {
      this.apply({ kind: 'session-stop', atMs: this.deps.clock(), app: SHELL_APP_ID })
      this.measuring = false
    }
    await this.writeLocal()
  }

  /**
   * One send chain: a send starts after the one running, never beside it. The timer's tick skips when one
   * runs; an acceptance and a quit wait for it, because they must go.
   */
  private send (immediate: boolean): Promise<void> {
    const previous = this.sending ?? Promise.resolve()
    const running = previous.catch(() => {}).then(async () => await this.runSend(immediate))
    const tracked = running.finally(() => { if (this.sending === tracked) this.sending = undefined })
    this.sending = tracked
    return tracked
  }

  /** What the send timer does: send whatever is due, or, when consent is not live, empty every queue. */
  async sendTick (): Promise<void> {
    if (this.sending !== undefined) return
    await this.send(false)
  }

  /** Sends everything there is, past the random offset and the daily gate: what an acceptance and a quit do. */
  async sendNow (): Promise<void> {
    await this.send(true)
  }

  /** The browser is quitting: close the counting down and write it, then send the last snapshot. */
  async quit (): Promise<void> {
    await this.stop()
    await this.sendNow()
  }

  private async runSend (immediate: boolean): Promise<void> {
    await this.followErase()
    const generation = this.generation
    const erased = this.deps.store.getErasedAtMs()
    if ((await this.consent()) === 'accepted') this.syncPackages()
    this.cycle = { ...this.cycle, accounting: this.accounting }
    const result = await runSendCycle(this.cycle, {
      consent: () => this.consent(),
      version: this.deps.version,
      country: this.deps.country(),
      flavour: this.deps.flavour(),
      stream: this.deps.store.getStream(),
      installId: () => this.installId(),
      packageUse: this.packageUse,
      ...(this.deps.offsetWindowMs === undefined ? {} : { offsetWindowMs: this.deps.offsetWindowMs }),
      ...(this.deps.snapshotEveryMs === undefined ? {} : { snapshotEveryMs: this.deps.snapshotEveryMs }),
      ...(immediate ? { immediate } : {})
    }, this.deps.send, this.deps.clock)
    // A withdrawal or an erase happened while this ran: what it found out is stale, and writing it back would undo them.
    // What did go is still listed; an erase clears the list after this.
    if (generation !== this.generation) {
      if (result.sent.length > 0 && erased === this.deps.store.getErasedAtMs()) {
        this.cycle = { ...this.cycle, history: result.state.history }
        this.deps.store.setHistoryState(result.state.history)
      }
      return
    }
    this.cycle = result.state
    this.deps.store.setHistoryState(result.state.history)
    this.deps.store.setSchedule('usage', result.state.usage.schedule)
    this.deps.store.setSchedule('sites', result.state.sites.schedule)
    this.deps.store.setSchedule('packages', result.state.packages.schedule)
    if (result.sent.length > 0) {
      await this.writeLocal()
      this.deps.notify()
    }
  }

  /**
   * Records the person's choice for the whole computer. Turning off empties both queues at once and lets a send in flight finish into nothing. A No in the welcome screen's question about a
   * changed notice refuses what the notice added and nothing else; Settings turns everything off.
   */
  async setOn (on: boolean, source: ConsentSource): Promise<void> {
    const kept = on || source !== 'welcome' ? undefined : refuseUpdate(await this.consentRecord())
    if (kept !== undefined) {
      await this.deps.system.writeConsent(kept)
      this.deps.notify()
      return
    }
    await this.deps.system.writeConsent(recordChoice(on ? 'accepted' : 'declined', this.deps.clock(), source, NOTICE_VERSION, await this.consentRecord()))
    if (!on) {
      this.generation += 1
      await this.sending?.catch(() => {})
      this.cycle = withdrawn(this.cycle)
    }
    await this.syncMeasuring()
    await this.writeLocal()
    // Not awaited: the welcome screen and Settings do not wait on the network for the send an acceptance starts.
    if (on) this.sendNow().catch((error) => { console.error('[orivon] telemetry send failed:', error) })
    this.deps.notify()
  }

  /**
   * Asks the server to delete everything under this install ID, turns telemetry off and forgets what was
   * counted here. 'nothing' when the person never accepted: nothing was sent, and the machine is not read.
   */
  async erase (): Promise<'nothing' | 'done' | 'failed'> {
    if (!(await this.consentRecord()).everAccepted) return 'nothing'
    await this.setOn(false, 'settings')
    const id = await this.installId()
    const record = await this.consentRecord()
    // Always later than the last one, so two erases are never taken for one.
    await this.deps.system.writeConsent({ ...record, erasedAtMs: Math.max(this.deps.clock(), (record.erasedAtMs ?? 0) + 1) })
    await this.followErase()
    const ok = await this.deps.sendErase(buildErasePayload(id))
    // Deleted: nothing is left under that ID, so there is nothing more to delete until the person accepts again.
    if (ok) await this.deps.system.writeConsent({ ...(await this.consentRecord()), everAccepted: false })
    this.deps.notify()
    return ok ? 'done' : 'failed'
  }

  /**
   * The install ID while the person's acceptance is live, else undefined: the machine is not read before an acceptance, and not after a withdrawal. With `noticeVersion`, only while
   * that acceptance is of that notice or a later one.
   */
  async liveInstallId (noticeVersion = 0): Promise<string | undefined> {
    return acceptedNotice(await this.consentRecord(), noticeVersion) ? await this.installId() : undefined
  }

  async status (): Promise<TelemetryStatus> {
    const consent = await this.consent()
    const installId = consent === 'accepted' ? await this.installId() : null
    const period = periodOf(this.deps.clock())
    const record = await this.consentRecord()
    return {
      consent,
      withoutSites: consent === 'accepted' && !acceptedNotice(record, SITES_NOTICE_VERSION),
      country: this.deps.country(),
      everAccepted: record.everAccepted,
      installId,
      usage: buildUsagePayload(this.accounting, { installId: installId ?? INSTALL_ID_PLACEHOLDER, stream: this.deps.store.getStream(), country: this.deps.country(), flavour: this.deps.flavour(), version: this.deps.version, period }),
      sites: buildSitesPayload(this.accounting, { installId: installId ?? INSTALL_ID_PLACEHOLDER, stream: this.deps.store.getStream(), version: this.deps.version, period }),
      // Nothing of what is installed is read before the acceptance, so an undecided or refused state shows the report with no package in it.
      packages: buildPackagesPayload(consent === 'accepted' ? syncInstalled(this.packageUse, this.deps.packages(), this.deps.clock()) : initialPackageUse, { installId: installId ?? INSTALL_ID_PLACEHOLDER, stream: this.deps.store.getStream(), version: this.deps.version, period }),
      sent: this.deps.store.getHistoryState().entries
    }
  }
}
