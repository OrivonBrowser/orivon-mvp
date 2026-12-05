// How the ENS package declares its record page: one `dashboard` integration beside the resolver in the manifest of the same site. The resolver answers every site's lookups and so
// may never use the person's keys; changing where a name points is this page's, which acts as a site does: it asks for the person's account and signing one change at a time, on a
// sheet that names it, and answers no code of the browser to anyone.
import type { DashboardIntegration } from '../../../contracts/index.js'
import { ENS_ICON } from '../integration/declaration.js'

export const ENS_RECORDS_ID = 'ens-records'
/** What the person reads for the page, on its row. */
export const ENS_RECORDS_NAME = "Orivon's ENS record page"
export const ENS_RECORDS_ENTRY = 'records.html'
export const ENS_RECORDS_SCRIPT_PATH = '/records.js'

/**
 * The Ethereum read code it judges a change with, and the two that make it: `ETH_0_1` signs the one transaction the person confirms on the sheet (the groups `addresses` and `sign`), and
 * `ETH_NET_0_1` sends the signed bytes (the group `broadcast`). The series and the plan of `ETH_0_1` are not used: a record change is one transaction, signed and then sent as two confirmed steps,
 * so no group that signs and sends in one step is needed. A declaration names codes, not groups, so the packet's first start grants only the groups the page asks for (`groups.ts`, `ENS_RECORDS_TAKES`).
 */
export const ENS_RECORDS_DECLARATION: DashboardIntegration = {
  type: 'dashboard',
  id: ENS_RECORDS_ID,
  name: ENS_RECORDS_NAME,
  hosting: 'page',
  entry: ENS_RECORDS_ENTRY,
  icon: ENS_ICON,
  uses: [
    { code: 'ETH_NET_0_1_READONLY', why: 'Reads who controls a name, the resolver it uses and the address it points to now, through your Ethereum nodes.' },
    { code: 'ETH_0_1', optional: true, why: 'Signs the change of where a name points with your Ethereum account, once for each change you confirm.' },
    { code: 'ETH_NET_0_1', optional: true, why: 'Sends the change of where a name points through your Ethereum nodes.' }
  ]
}
