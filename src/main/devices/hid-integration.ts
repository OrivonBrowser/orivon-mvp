// What the device feature answers for an installed Account's session (the `IntegrationHid` of `../sessions/integration-hid.ts`): the
// permission and device checks from the gate, and `requestDevice()` through the strip the confirmation sheet draws, where the pick is
// the approval. Pure over its dependencies: no `electron`.
import type { DeviceStrip, IntegrationHid } from '../sessions/integration-hid.js'
import { stripSpecFor, MAX_STRIP_DEVICES, pickedDevice } from './hid-chooser.js'
import type { HidGate } from './hid-gate.js'
import { hidInfoOf, integrationDeviceKey } from './hid-policy.js'
import type { HidDeviceInfo } from './hid-policy.js'
import { listedDevices } from './hid-select.js'

export interface IntegrationHidDeps {
  readonly gate: Pick<HidGate, 'integrationMayUse' | 'integrationDevicePermission' | 'integrationChooserDevices'>
  /** False when the approval could not be kept: the pick is then cancelled, because Chromium would not honour it. */
  readonly approve: (principal: string, device: HidDeviceInfo) => boolean
  readonly forget: (principal: string, key: string) => void
  /** The devices approved for the principal, as the store lists them. */
  readonly approved: (principal: string) => ReadonlyArray<{ readonly name?: string }>
}

export function createIntegrationHid (deps: IntegrationHidDeps): IntegrationHid {
  return {
    mayUse: (principal) => deps.gate.integrationMayUse(principal),
    devicePermission: (principal, device) => {
      const info = hidInfoOf(device)
      return info !== null && deps.gate.integrationDevicePermission(principal, info)
    },
    select: async (principal, deviceList, strip: DeviceStrip) => {
      const { listed, deviceIds } = listedDevices(deviceList)
      const offered = deps.gate.integrationChooserDevices(principal, listed)?.slice(0, MAX_STRIP_DEVICES)
      if (offered === undefined || offered.length === 0) return ''
      const picked = pickedDevice(offered, await strip(stripSpecFor(offered)))
      const deviceId = picked === undefined ? undefined : deviceIds.get(picked)
      // Once a device permission handler is set, Chromium keeps a pick only if the handler says yes for that device.
      return picked !== undefined && deviceId !== undefined && deps.approve(principal, picked) ? deviceId : ''
    },
    forget: (principal, device) => {
      const info = hidInfoOf(device)
      if (info !== null) deps.forget(principal, integrationDeviceKey(info))
    },
    approvedNames: (principal) => deps.approved(principal).map((device) => device.name ?? 'USB device')
  }
}
