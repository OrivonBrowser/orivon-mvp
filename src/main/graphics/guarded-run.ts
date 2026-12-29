// The guard over one graphics setting in this process: its record, the start marker the first painted window clears,
// and the revert when graphics go wrong. Each setting's own module decides what to apply; what a step decides about
// the record is in x11-vulkan.ts. Tied to Electron: the process events and the settings store.
import { app } from 'electron'
import { forceSettingsFile } from '../settings/settings-file.js'
import type { SettingKey } from '../settings/schema.js'
import type { SettingsStore } from '../settings/settings-store.js'
import { writeGuardRecord } from './guard-file.js'
import { SOFTWARE_CHECK_MS, revertAfterEnd, revertAfterStatus, sameGuardRecord, turnedOn, windowPainted } from './x11-vulkan.js'
import type { GuardRecord, Revert, StartPlan } from './x11-vulkan.js'
import { quitHeld } from '../shell/closing/quit-gate.js'

type Settings = Pick<SettingsStore, 'set' | 'onChange'>

const runs: GuardedRun[] = []
let quitting = false

export class GuardedRun {
  record: GuardRecord
  readonly applied: boolean
  private settings: Settings | undefined
  /** The graphics process ended badly before the settings store existed. */
  private turnOffWhenStored = false
  private publish: () => void = () => {}

  /** `extra` is what the file holds beside the guard's own fields. `shown` runs when the first window is shown. */
  constructor (
    private readonly key: SettingKey,
    private readonly file: string,
    before: GuardRecord,
    plan: StartPlan,
    private extra: Record<string, unknown> = {},
    private readonly shown: () => void = () => {}
  ) {
    this.record = before
    this.applied = plan.applySwitches
    runs.push(this)
    this.keep(plan.record)
  }

  private write (): void {
    writeGuardRecord(this.file, { ...this.extra, ...this.record })
  }

  keep (record: GuardRecord): void {
    if (sameGuardRecord(this.record, record)) return
    this.record = record
    this.write()
  }

  /** Keeps fields of its own beside the guard's. */
  note (extra: Record<string, unknown>): void {
    this.extra = { ...this.extra, ...extra }
    this.write()
  }

  private turnOffSetting (): void {
    if (this.settings === undefined) { this.turnOffWhenStored = true; return }
    const result = this.settings.set(this.key, false)
    if (!result.ok) console.error(`[graphics] ${this.key} could not be turned off:`, result.reason)
  }

  /** The first revert of a run wins: it is the one that explains the rest. */
  private revert (revert: Revert | undefined): void {
    if (revert === undefined || this.record.revert !== null) return
    this.keep({ ...this.record, revert })
    this.turnOffSetting()
    this.publish()
  }

  /** Reverts this run when the graphics process ends badly. Only a run that applied anything is watched. */
  watch (): void {
    if (!this.applied) return
    app.on('before-quit', () => { if (!quitHeld()) quitting = true })
    app.on('child-process-gone', (_event, details) => {
      this.revert(revertAfterEnd({ applied: this.applied, processType: details.type, reason: details.reason, quitting, now: new Date() }))
    })
  }

  /** Once the settings store and the pages exist: a revert that came early is applied, and turning the setting on again forgets the last one. */
  attach (settings: Settings, publish: () => void): void {
    this.settings = settings
    this.publish = publish
    if (this.turnOffWhenStored) { this.turnOffWhenStored = false; this.turnOffSetting() }
    settings.onChange(({ key, value }) => {
      if (key !== this.key || value !== true) return
      this.keep(turnedOn(this.record))
      this.publish()
    })
  }

  clearStartMarker (): void {
    if (this.applied) this.keep(windowPainted(this.record))
  }

  private checkCompositing (): void {
    try {
      const { gpu_compositing: compositing } = app.getGPUFeatureStatus()
      this.revert(revertAfterStatus({ applied: this.applied, compositing, now: new Date() }))
    } catch (error) {
      console.error('[graphics] a guard could not read the graphics status:', error)
    }
  }

  windowShown (): void {
    this.shown()
    if (!this.applied) return
    setTimeout(() => {
      this.checkCompositing()
      const recheck = (): void => {
        this.checkCompositing()
        if (this.record.revert !== null) app.off('gpu-info-update', recheck)
      }
      app.on('gpu-info-update', recheck)
    }, SOFTWARE_CHECK_MS).unref()
  }
}

/** Writes the setting off before anything reads it. */
export function turnOffBeforeReady (settingsFile: string, key: SettingKey): void {
  try {
    forceSettingsFile(settingsFile, new Map([[key, false]]))
  } catch (error) {
    console.error(`[graphics] ${key} could not be turned off:`, error)
  }
}

/**
 * The launch's first window painted. This is the signal that clears the start marker, and only this one: Electron's
 * `ready-to-show` follows a rendered page, whereas the window is also shown by a fallback timer one second after its
 * creation whether or not anything was drawn (window-frame.ts), and a run whose window only the timer showed has not
 * proved the switches let a window draw.
 */
export function graphicsWindowPainted (): void {
  for (const run of runs) run.clearStartMarker()
}

/** Orivon itself ended the start (a subsystem it cannot run without failed): that is not the switches' doing, so the marker goes. A kill or a hang during start-up leaves it. */
export function graphicsStartAborted (): void {
  for (const run of runs) run.clearStartMarker()
}

/**
 * The launch's first window was shown: a little later each guard looks at how pages are drawn, and again whenever
 * Chromium updates its graphics report, so a fall back to the processor after that is seen as well.
 */
export function graphicsWindowShown (): void {
  for (const run of runs) run.windowShown()
}
