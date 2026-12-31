// A computer with an Intel and an NVIDIA card in a Wayland session: which card draws, and what the graphics process
// is given so that Vulkan sees that card's driver alone. Pure but for what it is handed. Durable.
//
// The reasons for the shape are in README.md, section Two graphics cards under Wayland.
import { guardRecordFrom } from './x11-vulkan.js'
import type { GuardRecord } from './x11-vulkan.js'

export type Card = 'intel' | 'nvidia'

const INTEL = 0x8086
const NVIDIA = 0x10de
const AMD = 0x1002

export interface CardNode {
  readonly vendor: number
  /** The card the firmware drew the start-up screen on. */
  readonly bootVga: boolean
}

/** Set by the person, their desktop or a launcher that chose a card: the choice stands and Orivon adds nothing. */
export const CARD_VARIABLES: readonly string[] = [
  'VK_DRIVER_FILES', 'VK_ICD_FILENAMES', 'VK_ADD_DRIVER_FILES', 'VK_LOADER_DRIVERS_SELECT', 'VK_LOADER_DRIVERS_DISABLE',
  '__NV_PRIME_RENDER_OFFLOAD', '__VK_LAYER_NV_optimus', '__EGL_VENDOR_LIBRARY_FILENAMES', 'DRI_PRIME'
]

/** Switches that say how graphics are drawn or started: with one of them the run is not the ordinary one this is for. */
export const CARD_SWITCHES: readonly string[] = ['disable-gpu', 'use-gl', 'use-angle', 'use-vulkan', 'in-process-gpu', 'single-process', 'gpu-launcher', 'no-zygote']

/** The environment variables the graphics process is given. Both names: older Vulkan loaders read only the second. */
export const DRIVER_VARIABLES: readonly string[] = ['VK_DRIVER_FILES', 'VK_ICD_FILENAMES']

/** Intel gets no adapter without it: Chromium's block list marks the NVIDIA card active on such a computer, whichever draws. */
export const INTEL_FEATURE = 'ForceEnableWebGpuInterop'

export interface HybridInputs {
  readonly platform: string
  readonly ozone: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly hasSwitch: (name: string) => boolean
  readonly cards: readonly CardNode[]
  /** Full paths of the installed Vulkan drivers' JSON files. */
  readonly icdFiles: readonly string[]
  /** The card the last run's graphics process drew on. */
  readonly drew: Card | null
}

export type HybridSkip = 'not-linux' | 'not-wayland' | 'not-two-cards' | 'no-driver-file' | 'chosen-by-environment' | 'chosen-by-switch'
export type HybridWhy = 'drew-last-run' | 'boot-display'

export type HybridChoice =
  | { readonly skip: HybridSkip }
  | { readonly skip?: undefined, readonly card: Card, readonly why: HybridWhy, readonly driverFiles: string }

/** An Intel and an NVIDIA card, and no AMD one: the case this is measured on. */
export function isIntelNvidia (cards: readonly CardNode[]): boolean {
  const vendors = new Set(cards.map((card) => card.vendor))
  return vendors.has(INTEL) && vendors.has(NVIDIA) && !vendors.has(AMD)
}

/** Each card's own driver files for this processor, as a Vulkan loader list. */
export function driverFilesOf (card: Card, icdFiles: readonly string[]): string {
  const name = card === 'intel' ? /^intel[^/]*\.json$/ : /^nvidia_icd[^/]*\.json$/
  return icdFiles.filter((path) => {
    const file = path.slice(path.lastIndexOf('/') + 1)
    return name.test(file) && !/i[36]86/.test(file)
  }).join(':')
}

export function chooseHybrid ({ platform, ozone, env, hasSwitch, cards, icdFiles, drew }: HybridInputs): HybridChoice {
  if (platform !== 'linux') return { skip: 'not-linux' }
  if (ozone !== 'wayland') return { skip: 'not-wayland' }
  if (!isIntelNvidia(cards)) return { skip: 'not-two-cards' }
  if (CARD_VARIABLES.some((name) => (env[name] ?? '') !== '')) return { skip: 'chosen-by-environment' }
  if (CARD_SWITCHES.some(hasSwitch)) return { skip: 'chosen-by-switch' }
  // Both cards' drivers: without the NVIDIA one (the open driver has another) there is nothing measured to hide.
  if (driverFilesOf('intel', icdFiles) === '' || driverFilesOf('nvidia', icdFiles) === '') return { skip: 'no-driver-file' }
  // With nothing drawn yet: the card the start-up screen was on, which is what a Wayland desktop draws on unless told otherwise. A wrong one is put right by the next start.
  const card = drew ?? (cards.some((node) => node.bootVga && node.vendor === NVIDIA) ? 'nvidia' : 'intel')
  return { card, why: drew === null ? 'boot-display' : 'drew-last-run', driverFiles: driverFilesOf(card, icdFiles) }
}

/** The card a WebGL renderer string names; null for one that is neither, software among them. */
export function cardOfRenderer (renderer: unknown): Card | null {
  if (typeof renderer !== 'string' || /swiftshader|llvmpipe|softpipe/i.test(renderer)) return null
  if (/nvidia/i.test(renderer)) return 'nvidia'
  return /intel/i.test(renderer) ? 'intel' : null
}

export interface HybridRecord extends GuardRecord {
  readonly drew: Card | null
}

/** The record a file holds: data, so anything that is not one reads as none. */
export function hybridRecordFrom (parsed: unknown): HybridRecord {
  const drew = typeof parsed === 'object' && parsed !== null ? (parsed as { drew?: unknown }).drew : undefined
  return { ...guardRecordFrom(parsed), drew: drew === 'intel' || drew === 'nvidia' ? drew : null }
}

/** What a report says of this run. */
export interface HybridReading {
  /** The graphics process was to be given one card's driver alone. */
  readonly applied: boolean
  /** The card chosen, or null where this does not apply. */
  readonly card: Card | null
  /** Why that card, or why nothing was chosen. */
  readonly why: HybridWhy | HybridSkip | 'turned-off'
  /** The graphics process was started by the browser itself, so it has the variables; null when nothing was applied. */
  readonly inPlace: boolean | null
  /** The card the graphics process was last seen to draw on. */
  readonly drew: Card | null
}
