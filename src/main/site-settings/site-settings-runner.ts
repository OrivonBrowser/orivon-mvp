// Builds the one controller the site-info popover and the Settings page share, over the services this process
// holds. Memoised by the services object, so both surfaces see the same listeners and one answer.
import type { CapabilityKind } from '../../contracts/index.js'
import { isOriginServedFromCacheSync } from '../../loader/electron/serve.js'
import type { SubsystemContext } from '../registry.js'
import { webFetchSlot } from '../registry-web-fetch.js'
import type { SiteKind } from './kinds.js'
import { notificationDecisions } from '../sessions/permission-gate.js'
import type { ShellServices } from '../shell/shell-services.js'
import { declaresCapability, isAppOrigin } from './app-origin.js'
import { createSiteSettingsController, type SiteSettingsController } from './site-settings-controller.js'

/** The kinds a manifest can declare, by the capability that declares each. */
const DECLARABLE: Partial<Record<SiteKind, CapabilityKind>> = { camera: 'media.camera', microphone: 'media.microphone', screenShare: 'media.screen', devices: 'devices.hid' }

const controllers = new WeakMap<ShellServices, SiteSettingsController>()

export function siteSettingsControllerFor (services: ShellServices, ctx: SubsystemContext): SiteSettingsController {
  let controller = controllers.get(services)
  if (controller === undefined) {
    controller = createSiteSettingsController({
      store: services.siteSettings,
      notifications: notificationDecisions(),
      defaultFor: (kind) => {
        const value = services.settings.get(kind.settingKey)
        return value === 'allow' || value === 'block' || value === 'ask' ? value : 'ask'
      },
      isApp: (origin) => isAppOrigin(ctx, origin),
      // The websites an integration may read are answers given per site too.
      alsoForget: { site: (origin) => { webFetchSlot.get(ctx)?.forgetSite(origin) }, all: () => { webFetchSlot.get(ctx)?.forgetAnswers() } },
      // The header that switches scripts off is put on responses from the network; an app's pinned files are not those.
      unreachable: (origin, kind) => kind === 'javascript' && isOriginServedFromCacheSync(origin),
      declared: (origin, kind) => {
        const capability = DECLARABLE[kind]
        return capability !== undefined && declaresCapability(ctx, origin, capability)
      }
    })
    controllers.set(services, controller)
  }
  return controller
}
