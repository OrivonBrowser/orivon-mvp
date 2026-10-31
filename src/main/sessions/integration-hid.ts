// The seam between an integration host's session and the device feature. A host's session answers every device and `hid` permission
// for the integration it belongs to and for nobody else, so the session is marked with its principal when it is made, and the
// device feature binds the one object that decides. Sessions must not import the device feature, and the device feature must not
// import a host: this file is the only thing both import. Types and two slots; no electron value.
import type { Session } from 'electron'

/** What the strip in the confirmation sheet shows: the device or devices a panel asked to connect, by the row ids the pick names. */
export interface DeviceStripSpec {
  readonly items: ReadonlyArray<{ readonly id: string, readonly title: string, readonly sub: string }>
}

/** Draws the strip for a panel and resolves to the id of the row the person picked, or null for Cancel and any other way out. */
export type DeviceStrip = (spec: DeviceStripSpec) => Promise<string | null>

/** What an integration's session asks of the device feature, always by the principal of the session it runs in. Devices arrive as Electron hands them over. */
export interface IntegrationHid {
  /** The `hid` permission check: true only while the integration's device grant is on. */
  readonly mayUse: (principal: string) => boolean
  /** The device permission handler: true only for a device its declared filters match that the person approved for the principal. */
  readonly devicePermission: (principal: string, device: unknown) => boolean
  /** `requestDevice()` in a visible panel: the id of the device to hand Chromium, or '' to cancel. `strip` draws the question. */
  readonly select: (principal: string, deviceList: readonly unknown[], strip: DeviceStrip) => Promise<string>
  /** `HIDDevice.forget()`: the integration gives the device back. */
  readonly forget: (principal: string, device: unknown) => void
  /** The names of the devices the person approved for the principal, for the integration's page. */
  readonly approvedNames: (principal: string) => readonly string[]
}

let bound: IntegrationHid | undefined

/** Binds the device feature's answer, or unbinds with `undefined`. Until it is bound every host's answer is no. */
export function bindIntegrationHid (hid: IntegrationHid | undefined): void {
  bound = hid
}

export const integrationHid = (): IntegrationHid | undefined => bound

const principals = new WeakMap<Session, string>()

/** Records that `session` is the sealed host session of `principal`. A session is the host of one principal for good. */
export function markIntegrationSession (session: Session, principal: string): void {
  const held = principals.get(session)
  if (held !== undefined && held !== principal) throw new Error('a host session belongs to one integration')
  principals.set(session, principal)
}

/** The principal whose host session this is, or undefined for any other session. */
export const integrationSessionPrincipal = (session: Session): string | undefined => principals.get(session)
