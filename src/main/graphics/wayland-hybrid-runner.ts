// Carries out the two-cards-under-Wayland choice in this process, before Chromium starts its graphics process, under
// the guard of guarded-run.ts. What is chosen is in wayland-hybrid.ts. Tied to Electron and to Linux's /sys and /proc.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, webContents } from 'electron'
import type { Session } from 'electron'
import { readSettingBeforeReady } from '../settings/settings-file.js'
import type { SettingsStore } from '../settings/settings-store.js'
import { listFeature } from '../privacy/gpc-switch.js'
import { GuardedRun, turnOffBeforeReady } from './guarded-run.js'
import { readRecordFile } from './guard-file.js'
import { planStart } from './x11-vulkan.js'
import { DRIVER_VARIABLES, INTEL_FEATURE, cardOfRenderer, chooseHybrid, hybridRecordFrom } from './wayland-hybrid.js'
import type { CardNode, HybridReading } from './wayland-hybrid.js'
import { TWO_CARDS_FILE } from './two-cards-file.js'
import { currentOzonePlatform } from './x11-vulkan-runner.js'
import type { TwoCardsOffer } from './graphics-domain.js'

export const TWO_CARDS_SETTING = 'graphics.webgpuTwoCards'

const ICD_FOLDERS = ['/etc/vulkan/icd.d', '/usr/local/share/vulkan/icd.d', '/usr/share/vulkan/icd.d']

let run: GuardedRun | undefined
let reading: HybridReading = { applied: false, card: null, why: 'not-linux', inPlace: null, drew: null }

const text = (path: string): string => { try { return readFileSync(path, 'utf8') } catch { return '' } }
const list = (path: string): string[] => { try { return readdirSync(path) } catch { return [] } }

export function cardNodes (root = '/sys/class/drm'): CardNode[] {
  return list(root).filter((name) => /^card\d+$/.test(name)).map((name) => ({
    vendor: Number(text(join(root, name, 'device', 'vendor')).trim()),
    bootVga: text(join(root, name, 'device', 'boot_vga')).trim() === '1'
  }))
}

const driverFiles = (): string[] => ICD_FOLDERS.flatMap((folder) => list(folder).map((name) => join(folder, name)))

/** Whether the graphics process is this process's own child: one made by the zygote has the zygote's environment. */
function graphicsProcessIsOurs (): boolean {
  return list('/proc/self/task').some((task) => text(`/proc/self/task/${task}/children`).split(' ').some((pid) => pid !== '' && text(`/proc/${pid}/cmdline`).includes('--type=gpu-process')))
}

/**
 * The graphics process is made from the zygote, whose environment was fixed before any script ran. With `no-zygote`
 * set while it starts, the browser starts it itself and it has this process's environment. Both are taken back at
 * `ready`, before any window: a page's process must come from the zygote, which is what sandboxes it. The graphics
 * process had no such sandbox either way. A graphics process started again later in the run is the zygote's.
 */
function giveGraphicsProcess (driverList: string, intel: boolean): void {
  for (const name of DRIVER_VARIABLES) process.env[name] = driverList
  app.commandLine.appendSwitch('no-zygote')
  if (intel) listFeature(app.commandLine, 'enable-features', INTEL_FEATURE)
  app.once('ready', () => {
    app.commandLine.removeSwitch('no-zygote')
    // Nothing Orivon opens outside itself gets them: they were unset when the run began (CARD_VARIABLES).
    for (const name of DRIVER_VARIABLES) delete process.env[name]
    reading = { ...reading, inPlace: graphicsProcessIsOurs() }
    if (reading.inPlace !== true) console.error('[graphics] the graphics process had already started: it was not limited to one card')
  })
}

/** The WebGL renderer as a page sees it. `app.getGPUInfo` names none here, and marks the NVIDIA card active whichever draws. */
const RENDERER_PROBE = `(() => {
  const gl = new OffscreenCanvas(1, 1).getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return name
})()`

/** Asked of Orivon's own pages, whose session this is: never of a website's. */
let shellSession: Session | undefined

/** Notes which card the graphics process draws on, for the next start. */
function noteDrawingCard (): void {
  const own = webContents.getAllWebContents().find((contents) => contents.session === shellSession && !contents.isDestroyed())
  if (own === undefined) return
  const ask = (): void => {
    own.executeJavaScript(RENDERER_PROBE).then((renderer: unknown) => {
      const card = cardOfRenderer(renderer)
      if (card === null) return
      reading = { ...reading, drew: card }
      run?.note({ drew: card })
    }, (error: unknown) => { console.error('[graphics] the drawing card could not be read:', error) })
  }
  if (own.isLoading()) own.once('did-finish-load', ask)
  else ask()
}

/**
 * First thing in `boot()`, before Chromium starts its graphics process: on a Wayland session with an Intel and an NVIDIA
 * card, limits that process's Vulkan to the card that draws. Never throws into the start of the browser.
 */
export function startWaylandHybrid (dir: string): void {
  try {
    if (process.platform !== 'linux') return
    const file = join(dir, TWO_CARDS_FILE)
    const before = hybridRecordFrom(readRecordFile(file))
    const choice = chooseHybrid({ platform: process.platform, ozone: currentOzonePlatform(), env: process.env, hasSwitch: (name) => app.commandLine.hasSwitch(name), cards: cardNodes(), icdFiles: driverFiles(), drew: before.drew })
    if (choice.skip !== undefined) { reading = { applied: false, card: null, why: choice.skip, inPlace: null, drew: before.drew }; return }
    const settingsFile = join(dir, 'settings.json')
    const plan = planStart({ applies: true, setting: readSettingBeforeReady(settingsFile, TWO_CARDS_SETTING), record: before, now: new Date() })
    if (plan.turnOff) turnOffBeforeReady(settingsFile, TWO_CARDS_SETTING)
    run = new GuardedRun(TWO_CARDS_SETTING, file, before, plan, { drew: before.drew }, noteDrawingCard)
    reading = { applied: plan.applySwitches, card: choice.card, why: plan.applySwitches ? choice.why : 'turned-off', inPlace: null, drew: before.drew }
    if (!plan.applySwitches) return
    giveGraphicsProcess(choice.driverFiles, choice.card === 'intel')
    run.watch()
  } catch (error) {
    console.error('[graphics] the two-card choice could not start:', error)
  }
}

/** `session` is the one Orivon's own pages run in. */
export function attachWaylandHybrid (settings: Pick<SettingsStore, 'set' | 'onChange'>, publish: () => void, session: Session): void {
  shellSession = session
  run?.attach(settings, publish)
}

export function waylandHybridReading (): HybridReading & { readonly revert: TwoCardsOffer['revert'] } {
  return { ...reading, revert: run?.record.revert ?? null }
}

/** What Settings needs: whether this computer is one of these, and the last revert. */
export function waylandHybridOffer (): TwoCardsOffer {
  return { offered: run !== undefined, revert: run?.record.revert ?? null }
}
