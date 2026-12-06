// The source of an Account's panel for the confirmation sheet: finds the Account a body names, starts its host if it is not running, and
// opens the panel in the host's own session with a narrow preload (`orivonPanel`). It is the only place that gives the sheet something
// an integration drew; the sheet itself imports nothing of integrations. See README.md's Design notes.
import { join } from 'node:path'
import { session as electronSession } from 'electron'
import type { Principal } from '../../broker/policy/principal.js'
import { INTEGRATION_PANEL_CHANNEL, INTEGRATION_PANEL_URL_ARGUMENT } from '../channels.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { cleanPanelName } from '../shell/confirm-sheet/confirm-spec.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import type { ConfirmPanelSource, OpenedPanel, PanelOpening } from '../shell/confirm-sheet/panel-seam.js'
import { accountPanelOf } from './account-panel.js'
import type { AccountPanel, CarriedOrigin } from './account-panel.js'
import type { AcquireResult } from './host-pool.js'
import type { TunnelOf } from './host-session.js'
import { agentsOn } from '../integrations/agent-switch.js'
import { integrationRuns } from './integration-off.js'
import { holdPanelOpen } from './panel-open.js'
import { answerPanel } from './panel-channel.js'
import { secretsDoor } from './secrets-bridge.js'
import { panelKeyRule } from './panel-keys.js'
import { createPanelView } from './panel-view.js'

export interface ConfirmPanelDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'grants'>
  /** Whether an origin is one the build itself carries: what lets a sibling of its Account read through an official code (`originAllowsPanel`). */
  readonly carried: CarriedOrigin
  /** Starts the host of an installed integration, or finds it live. */
  readonly start: (principal: Principal) => Promise<AcquireResult>
  readonly tunnelOf: TunnelOf
  /** The broker, read when the panel asks for its secrets: the panel's `secrets` is answered by it, for the Account's principal. */
  readonly broker: () => Pick<Broker, 'secrets'> | undefined
  /** The control budget the host's own doors count against: the panel's `secrets` is metered by it, so a panel is limited as its host is. */
  readonly limiter: ControlLimiter
}

/** The source over the registry as it is when asked. `deps` is read at each call, because the integration host is published after the sheet exists. */
export function createConfirmPanelSource (deps: () => ConfirmPanelDeps | undefined): ConfirmPanelSource {
  return {
    resolve: (body) => {
      const found = deps()
      const panel = found === undefined ? null : accountPanelOf(found.integrations, body, found.carried)
      if (found === undefined || panel === null) return null
      return { name: cleanPanelName(panel.name), open: async (opening) => await openPanel(found, panel, opening) }
    }
  }
}

async function openPanel (deps: ConfirmPanelDeps, panel: AccountPanel, opening: PanelOpening): Promise<OpenedPanel> {
  // The host's session is made when the host starts, and the panel opens in that session: the same storage and BroadcastChannel as the host.
  const started = await deps.start(panel.principal)
  if (!started.ok) throw new Error(`the host of the Account did not start: ${started.reason}`)
  const release = holdPanelOpen(panel.principal)
  let contents: Electron.WebContents | undefined
  try {
    const view = await createPanelView({
      session: electronSession.fromPartition(panel.partition, { cache: false }),
      tunnelOf: deps.tunnelOf,
      url: panel.url,
      parent: opening.parent,
      stackedByOwner: true,
      placement: opening.placement,
      deviceStrip: async (strip) => await opening.hooks.chooseDevice({ name: cleanPanelName(panel.name), ...strip }),
      camera: opening.hooks.camera,
      preload: {
        path: join(import.meta.dirname, '../preload/integration-panel.js'),
        arguments: [`${INTEGRATION_PANEL_URL_ARGUMENT}${panel.url}`],
        beforeLoad: (webContents) => {
          contents = webContents
          answerPanel({ ipc: webContents.ipc, mainFrame: () => (webContents.isDestroyed() ? null : webContents.mainFrame) }, panel.url, opening.context, opening.hooks, secretsDoor(panel.principal, deps.broker, deps.limiter, () => integrationRuns(deps.integrations.entries(), panel.principal, agentsOn())))
          // A key typed in the panel restarts the sheet's guard. Tab stays inside the panel and Escape leaves it (panel-keys.ts).
          webContents.on('before-input-event', (event, input) => {
            if (input.type !== 'keyDown') return
            opening.hooks.key()
            const rule = panelKeyRule(input)
            if (rule.kind === 'pass') return
            event.preventDefault()
            if (rule.kind === 'leave') opening.hooks.leave()
            else if (!webContents.isDestroyed()) webContents.send(INTEGRATION_PANEL_CHANNEL, { type: 'tab', reverse: rule.reverse })
          })
        }
      },
      onClosed: (reason) => {
        release()
        if (reason !== 'closed') opening.onGone()
      }
    })
    return {
      reposition: view.reposition,
      restack: view.restack,
      close: () => {
        if (contents !== undefined && !contents.isDestroyed()) contents.send(INTEGRATION_PANEL_CHANNEL, { type: 'close' })
        view.close()
      }
    }
  } catch (error) {
    release()
    throw error
  }
}
