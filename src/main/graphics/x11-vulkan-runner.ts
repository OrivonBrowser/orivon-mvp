// Carries out the WebGPU-on-X11 setting in this process: the switches before Chromium reads them, under the guard of
// guarded-run.ts. What each step decides is in x11-vulkan.ts. Tied to Electron: the command line.
import { join } from 'node:path'
import { app } from 'electron'
import { readSettingBeforeReady } from '../settings/settings-file.js'
import type { SettingsStore } from '../settings/settings-store.js'
import { GuardedRun, turnOffBeforeReady } from './guarded-run.js'
import { GUARD_FILE, readGuardRecord } from './guard-file.js'
import { applyX11Vulkan, offersX11Setting, ozonePlatformOf, planStart } from './x11-vulkan.js'
import type { DisplayServer, X11Reading } from './x11-vulkan.js'
import type { X11Offer } from './graphics-domain.js'

export const X11_SETTING = 'graphics.webgpuOnX11'

let run: GuardedRun | undefined
let offered = false

export function currentDisplay (): DisplayServer {
  return { platform: process.platform, ozoneSwitch: app.commandLine.getSwitchValue('ozone-platform'), sessionType: process.env['XDG_SESSION_TYPE'] ?? '' }
}

/** The Ozone platform this process draws through ('' off Linux): the one answer for the guards, About and a report. */
export function currentOzonePlatform (): string {
  return ozonePlatformOf(currentDisplay())
}

/**
 * First thing in `boot()`, before Chromium reads its switches: decides from the saved setting and the last run's record
 * whether this run draws through Vulkan, and sets the switches when it does. Never throws into the start of the browser.
 */
export function startX11Vulkan (dir: string): void {
  try {
    offered = offersX11Setting(currentDisplay())
    // Elsewhere there is nothing to guard, and the record of an X11 session is left as it was.
    if (!offered) return
    const settingsFile = join(dir, 'settings.json')
    const file = join(dir, GUARD_FILE)
    const before = readGuardRecord(file)
    const plan = planStart({ applies: true, setting: readSettingBeforeReady(settingsFile, X11_SETTING), record: before, now: new Date() })
    if (plan.turnOff) turnOffBeforeReady(settingsFile, X11_SETTING)
    run = new GuardedRun(X11_SETTING, file, before, plan)
    if (!plan.applySwitches) return
    applyX11Vulkan(app.commandLine)
    run.watch()
  } catch (error) {
    console.error('[graphics] the WebGPU-on-X11 setting could not start:', error)
  }
}

export function attachX11Vulkan (settings: Pick<SettingsStore, 'set' | 'onChange'>, publish: () => void): void {
  run?.attach(settings, publish)
}

/** What this run did, for a report and `orivon://gpu`. */
export function x11VulkanReading (): X11Reading {
  return { onAtStart: run?.applied ?? false, revert: run?.record.revert ?? null }
}

/** What Settings needs: whether to offer the choice, and the last revert. */
export function x11VulkanOffer (): X11Offer {
  return { offered, revert: run?.record.revert ?? null }
}
