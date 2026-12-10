// What the package does with what the node's page tells it (`../../node-report.ts`): the settings the person made on the package's page reach the settings core reads, so "keep
// announced: off" and the relay the person named hold for the browser as they hold for the page, and where the node stands in being reached reaches the report's reach reading. Nothing the page says
// is a command: a setting goes through the same rules the person's own change does (`set` refuses a value no setting takes), and a report whose reach words are not the page's is left unread. No Electron, so the rules run under plain vitest.
import { reportNodeReach } from '../../../../main/announce/node-reach-hook.js'
import type { OfferReport } from '../../../../main/integration-host/host-offer.js'
import { KEY_OF, NODE_VALUE_KEYS } from '../../node-values.js'
import type { NodeSetting } from '../../node-values.js'
import type { NodeSettingsPort } from '../node-settings/node-settings.js'
import { reachOfReport, valuesOfReport, withdrawsRouter } from '../../node-report.js'
import type { PublishSection } from './publish-section.js'

const SETTING_OF = Object.fromEntries(Object.entries(KEY_OF).map(([setting, key]) => [key, setting])) as Readonly<Record<string, NodeSetting>>

export interface NodeReportTaker {
  /** Handed to the host as the door the page reports through. */
  readonly take: OfferReport
}

export interface NodeReportInputs {
  /** The settings core reads; the page's values are set into them. */
  readonly settings: () => Pick<NodeSettingsPort, 'set'>
  readonly log?: (line: string) => void
  /** Withdraws the node's `tcp.router` grant: how the person's earlier choice not to open a port is carried, once, when the page says it. */
  readonly withdrawRouter?: () => Promise<void>
  /** Takes the reports of what the page counted of its publishing; the report's section of the package. */
  readonly publishing?: Pick<PublishSection, 'take'>
}

/** Takes the page's reports into core's hooks. */
export function installNodeReport ({ settings, log = (line) => { console.log(line) }, withdrawRouter, publishing }: NodeReportInputs): NodeReportTaker {
  return {
    take: (report) => {
      if (publishing?.take(report) === true) return
      if (withdrawRouter !== undefined && withdrawsRouter(report)) {
        withdrawRouter().then(() => { log('[ipfs] the earlier choice not to open a port is carried: the node\'s router grant is withdrawn') }, () => { log('[ipfs] the router grant was not withdrawn for the earlier choice not to open a port') })
      }
      const reach = reachOfReport(report)
      if (reach === undefined) {
        log('[ipfs] the node page\'s report was not one this browser reads')
        return
      }
      reportNodeReach(reach)
      const values = valuesOfReport(report)
      for (const key of NODE_VALUE_KEYS) {
        const value = values[key]
        const setting = SETTING_OF[key]
        if (value !== undefined && setting !== undefined && !settings().set(setting, value)) log('[ipfs] a setting the node page reported is not one this browser takes')
      }
    }
  }
}
