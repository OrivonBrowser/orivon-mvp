// What a feature wires once the shell's services exist: listeners on the app,
// on sessions, on every web contents. `index.ts` runs the list right after
// the settings are loaded, so an installer may read them. One line per
// installer in SHELL_INSTALLERS, alphabetical.
import type { App } from 'electron'
import type { Runtime } from '../launch/start-launch.js'
import type { SubsystemContext } from '../registry.js'
import { installAgentAsks } from '../agent-floor/install-agent-asks.js'
import { installAgentPanel } from '../agent-panel/install-agent-panel.js'
import { installAppSetup } from '../app-setup/install-app-setup.js'
import { installAuth } from '../auth/install-auth.js'
import { installBrowserIdentity } from './install-browser-identity.js'
import { installChoosers } from '../devices/install-choosers.js'
import { installConfirmations } from './confirm-sheet/install-confirmations.js'
import { installDefaultBrowserAsk } from '../os/install-default-browser-ask.js'
import { installDisplayCapture } from '../display-capture/install-display-capture.js'
import { installDisplayUi } from '../display-capture/install-display-ui.js'
import { installWidgets } from '../newtab/install-widgets.js'
import { installFocus } from '../focus/install-focus.js'
import { installGuiLinks } from './install-gui-links.js'
import { installIntegrationHostSealSeam } from '../integration-host/install-seal-seam.js'
import { installLauncherMenu } from '../os/install-launcher-menu.js'
import { installMarks } from '../marks/install-marks.js'
import { installMediaGrants } from '../display-capture/install-media-grants.js'
import { installMemorySaver } from '../memory-saver/install-memory-saver.js'
import { installTabSlots } from '../overlays/install-tab-slots.js'
import { installSandboxNotice } from './sandbox-notice.js'
import { installPageDoorsList } from './page-doors-list.js'
import { installPageInstall } from '../page-install/install-page-install.js'
import { installPageTabs } from './install-page-tabs.js'
import { installTabVisibility } from './install-tab-visibility.js'
import { installTelemetrySites } from './install-telemetry-sites.js'
import { installFormWatch } from '../passwords/install-form-watch.js'
import { installNameGatewayRedirect } from '../name-gateways/gateway-redirect.js'
import { installPrivacyNet } from '../privacy/install-privacy-net.js'
import { installReader } from '../reader/install-reader.js'
import { installNavigationNotes } from './initiator-referrer.js'
import { installReferrerPolicyWatch } from './page-referrer-policy.js'
import { installSessionStorageHandoff } from './session-storage-handoff.js'
import { installLoadErrors } from '../sad-tab/install-load-errors.js'
import { installLoadingScreen } from '../loading-screen/install-loading-screen.js'
import { installQuestions } from './question/install-questions.js'
import { installScoreFilterGate } from '../sessions/score-filter-gate.js'
import { installScoreMarks } from '../browsing/install-score-marks.js'
import { installSidePanel } from '../side-panel/install-side-panel.js'
import { installUpdateNotice } from '../self-update/install-update-notice.js'
import { installContentSettings } from '../site-settings/install-content-settings.js'
import { installSitePermissions } from '../site-settings/install-site-permissions.js'
import { installSiteSessions } from './install-site-sessions.js'
import { installSiteStorageSeam } from '../site-storage/install-site-storage-seam.js'
import { installTabGroups } from '../tab-groups/install-tab-groups.js'
import { installTabMarks } from '../tab-marks/install-tab-marks.js'
import { installTabTunnel } from './install-tab-tunnel.js'
import type { ShellServices } from './shell-services.js'

export interface ShellInstaller {
  readonly name: string
  install: (app: App, services: ShellServices, ctx: SubsystemContext, runtime: Runtime) => void
  /** What the feature does that no first window needs: run by `runShellAfterStart` once the start has ended (`../startup/after-start.ts`). */
  afterStart?: (app: App, services: ShellServices, ctx: SubsystemContext, runtime: Runtime) => void
}

// Order is the order the per-site askers answer in: the first answer that is not `undefined` wins. `media-grants`
// must stay ahead of `site-permissions`, which refuses every app origin, so an app's camera goes to its grant.
export const SHELL_INSTALLERS: readonly ShellInstaller[] = [
  installAgentAsks,
  installAgentPanel,
  installAppSetup,
  installAuth,
  installBrowserIdentity,
  installChoosers,
  installConfirmations,
  installContentSettings,
  installDefaultBrowserAsk,
  installDisplayCapture,
  installDisplayUi,
  installNameGatewayRedirect,
  installFocus,
  installFormWatch,
  installGuiLinks,
  installIntegrationHostSealSeam,
  installLauncherMenu,
  installLoadErrors,
  installLoadingScreen,
  installMarks,
  installMediaGrants,
  installMemorySaver,
  installNavigationNotes,
  installPageDoorsList,
  installPageInstall,
  installPageTabs,
  installPrivacyNet,
  installQuestions,
  installReader,
  installReferrerPolicyWatch,
  installSandboxNotice,
  installScoreFilterGate,
  installScoreMarks,
  installSessionStorageHandoff,
  installSidePanel,
  installSitePermissions,
  installSiteSessions,
  installSiteStorageSeam,
  installTabGroups,
  installTabMarks,
  installTabSlots,
  installTabTunnel,
  installTabVisibility,
  installTelemetrySites,
  installUpdateNotice,
  installWidgets
]

/** An installer that throws is logged and skipped: one feature failing to wire must not stop the others or the first window. */
export function runShellInstallers (
  app: App, services: ShellServices, ctx: SubsystemContext, runtime: Runtime, installers: readonly ShellInstaller[] = SHELL_INSTALLERS
): void {
  for (const installer of installers) {
    try {
      installer.install(app, services, ctx, runtime)
    } catch (error) {
      console.error(`[shell] the ${installer.name} installer failed:`, error)
    }
  }
}

/** Runs each installer's `afterStart`, in registration order, with the same isolation as `runShellInstallers`. */
export function runShellAfterStart (
  app: App, services: ShellServices, ctx: SubsystemContext, runtime: Runtime, installers: readonly ShellInstaller[] = SHELL_INSTALLERS
): void {
  for (const installer of installers) {
    try {
      installer.afterStart?.(app, services, ctx, runtime)
    } catch (error) {
      console.error(`[shell] the ${installer.name} installer failed after the start:`, error)
    }
  }
}
