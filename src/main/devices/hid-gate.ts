// The gate a page's WebHID calls pass (ADR-0068): may this origin use `navigator.hid` at all, is this device usable by
// it, and which devices does the chooser offer. It remembers only what the person declined this session; what they
// approved is in `HidApprovals`. Pure over its dependencies: no `electron`.
import type { Pattern } from '../../contracts/index.js'
import { decideHid, matchesAny, filtersFromPatterns, type HidDecision, type HidDeviceInfo, type HidParty, deviceKey, integrationDeviceKey } from './hid-policy.js'

export interface HidGateDeps {
  readonly approvals: { has: (origin: string, key: string) => boolean }
  /** The manifest declares `devices.hid`, or the origin holds it: the grant decides which devices. Otherwise a website. */
  readonly declaresHid: (origin: string) => boolean
  /** The app's `devices.hid` patterns, or undefined when it holds none. */
  readonly appPatterns: (origin: string) => readonly Pattern[] | undefined
  /** The person's Block for "USB and HID devices", for this site or as the default. It wins over a grant. */
  readonly siteBlocked: (origin: string) => boolean
  /** Opens the question "connect this device to this app?"; the asker keeps it to one open question per origin and device. */
  readonly requestAsk: (origin: string, device: HidDeviceInfo) => void
  /** An installed Account's side: the devices approved under its principal, and the filters it declares while its device grant is on (undefined while it is off). */
  readonly integrations?: {
    readonly approvals: { has: (principal: string, key: string) => boolean }
    readonly patterns: (principal: string) => readonly Pattern[] | undefined
  }
}

export interface HidGate {
  /** The permission check for `hid`: false stops `requestDevice` and every device from reaching the page. */
  mayUse: (origin: string) => boolean
  decide: (origin: string, device: HidDeviceInfo) => HidDecision
  /** The device permission handler: true only for an approved device the origin may use; a matching app device not yet decided starts the question. */
  devicePermission: (origin: string, device: HidDeviceInfo) => boolean
  /** "Not now": the device is not asked about again for this origin until the browser restarts. */
  decline: (origin: string, device: HidDeviceInfo) => void
  /** The devices the chooser lists, or null when no chooser may open (a blocked website, an app without the grant). */
  chooserDevices: (origin: string, listed: readonly HidDeviceInfo[]) => HidDeviceInfo[] | null
  /** The permission check for `hid` in an integration's own session: true only while its device grant is on. */
  integrationMayUse: (principal: string) => boolean
  /** The device permission handler of an integration's session: true only for a device with a serial number that its declared filters match and the person approved for the principal. Never asks. */
  integrationDevicePermission: (principal: string, device: HidDeviceInfo) => boolean
  /** The devices the strip lists for an integration: those with a serial number that its declared filters match, or null while its grant is off. */
  integrationChooserDevices: (principal: string, listed: readonly HidDeviceInfo[]) => HidDeviceInfo[] | null
}

/**
 * An Account's approval names a device by its vendor, model and serial number. A device with no serial number has no identity of its
 * own, so approving one would approve every device of that model: it is never offered to an Account and never handed to one.
 */
const hasSerial = (device: HidDeviceInfo): boolean => (device.serialNumber ?? '') !== ''

export function createHidGate (deps: HidGateDeps): HidGate {
  const declined = new Set<string>()
  const declinedKey = (origin: string, device: HidDeviceInfo): string => `${origin}\n${deviceKey(device)}`

  const partyOf = (origin: string): Extract<HidParty, { kind: 'app' | 'website' }> => deps.declaresHid(origin)
    ? { kind: 'app', patterns: deps.appPatterns(origin) }
    : { kind: 'website', blocked: deps.siteBlocked(origin) }

  const partyOfIntegration = (principal: string): HidParty => ({ kind: 'integration', principal, patterns: deps.integrations?.patterns(principal) })

  function decide (origin: string, device: HidDeviceInfo): HidDecision {
    if (deps.siteBlocked(origin)) return 'deny'
    return decideHid({
      party: partyOf(origin),
      device,
      approved: deps.approvals.has(origin, deviceKey(device)),
      declined: declined.has(declinedKey(origin, device))
    })
  }

  return {
    mayUse (origin) {
      const party = partyOf(origin)
      return !deps.siteBlocked(origin) && (party.kind !== 'app' || party.patterns !== undefined)
    },
    decide,
    devicePermission (origin, device) {
      const decision = decide(origin, device)
      if (decision === 'ask') deps.requestAsk(origin, device)
      return decision === 'allow'
    },
    decline (origin, device) {
      declined.add(declinedKey(origin, device))
    },
    integrationMayUse: (principal) => deps.integrations?.patterns(principal) !== undefined,
    integrationDevicePermission (principal, device) {
      if (!hasSerial(device)) return false
      return decideHid({
        party: partyOfIntegration(principal),
        device,
        approved: deps.integrations?.approvals.has(principal, integrationDeviceKey(device)) === true,
        declined: false
      }) === 'allow'
    },
    integrationChooserDevices (principal, listed) {
      const patterns = deps.integrations?.patterns(principal)
      if (patterns === undefined) return null
      const filters = filtersFromPatterns(patterns)
      return listed.filter((device) => hasSerial(device) && matchesAny(device, filters))
    },
    chooserDevices (origin, listed) {
      const party = partyOf(origin)
      if (deps.siteBlocked(origin)) return null
      if (party.kind === 'website') return [...listed]
      if (party.patterns === undefined) return null
      const filters = filtersFromPatterns(party.patterns)
      return listed.filter((device) => matchesAny(device, filters))
    }
  }
}
