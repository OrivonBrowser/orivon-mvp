// `navigator.hid.requestDevice()`: Electron's `select-hid-device`. Without this handler Electron picks the first
// device for the page; here the person picks from Orivon's own sheet, and the pick is the approval (ADR-0068). Pure
// over its dependencies.
import type { ChooserSpec } from '../auth/chooser-store.js'
import { chooserSpecFor, pickedDevice } from './hid-chooser.js'
import type { HidGate } from './hid-gate.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { deviceKey, hidInfoOf, type HidDeviceInfo } from './hid-policy.js'

export interface HidSelectDeps<Frame> {
  readonly gate: HidGate
  /** Where the sheet goes: the committed origin of the tab whose top frame asked. Null for any other frame, which is cancelled. */
  readonly target: (frame: Frame | null) => { readonly origin: string, readonly ask: (spec: ChooserSpec) => Promise<string | null> } | null
  /** False when the approval could not be kept: the pick is then cancelled, because Chromium would not honour it. */
  readonly approve: (origin: string, device: HidDeviceInfo) => boolean
}

interface Details<Frame> {
  readonly deviceList: readonly unknown[]
  readonly frame: Frame | null
}

/** The devices Electron listed, cut down to what the policy reads, each with the id Chromium needs to be told which was picked. */
export function listedDevices (deviceList: readonly unknown[]): { readonly listed: HidDeviceInfo[], readonly deviceIds: Map<HidDeviceInfo, string> } {
  const deviceIds = new Map<HidDeviceInfo, string>()
  const listed: HidDeviceInfo[] = []
  for (const entry of deviceList) {
    const info = hidInfoOf(entry)
    const deviceId = info === null ? undefined : (entry as { deviceId?: unknown }).deviceId
    if (info === null || typeof deviceId !== 'string') continue
    deviceIds.set(info, deviceId)
    listed.push(info)
  }
  return { listed, deviceIds }
}

export function handleSelectHidDevice<Frame> (
  deps: HidSelectDeps<Frame>,
  event: { preventDefault: () => void },
  details: Details<Frame>,
  callback: (deviceId?: string | null) => void
): void {
  // Without this Electron answers with the first device in the list, which would hand a page hardware nobody chose.
  event.preventDefault()
  const target = deps.target(details.frame)
  if (target === null) { callback(''); return }
  const { listed, deviceIds } = listedDevices(details.deviceList)
  const offered = deps.gate.chooserDevices(target.origin, listed)
  if (offered === null) { callback(''); return }
  const answer = async (): Promise<void> => {
    const picked = pickedDevice(offered, await target.ask(chooserSpecFor(target.origin, offered)))
    const deviceId = picked === undefined ? undefined : deviceIds.get(picked)
    if (picked === undefined || deviceId === undefined) { callback(''); return }
    // Once a device permission handler is set, Chromium keeps a pick only if the handler says yes for that device.
    callback(deps.approve(target.origin, picked) ? deviceId : '')
  }
  answer().catch((error: unknown) => {
    console.error('[hid] the device chooser failed:', error)
    callback('')
  })
}

/**
 * `HIDDevice.forget()` in an ordinary page: the page gives the device back, so the person's approval for that origin goes with it. A
 * session an integration runs in is never one: its page's origin is the site's, and the site's own approval is not its to give back.
 */
export function forgetRevokedDevice (approvals: { readonly forget: (origin: string, key: string) => boolean }, integrationSession: boolean, details: { readonly device: unknown, readonly origin?: string }): void {
  if (integrationSession) return
  const device = hidInfoOf(details.device)
  const origin = originFromUrl(details.origin ?? '')
  if (device !== null && origin !== null) approvals.forget(origin, deviceKey(device))
}
