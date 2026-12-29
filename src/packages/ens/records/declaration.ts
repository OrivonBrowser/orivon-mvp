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
 * The one use it declares is the Ethereum read code it judges a change with. The page runs as the site of its origin, so the keys code that signs the one transaction the person confirms on
 * the sheet (`ETH_0_1`) and the nodes code that sends the signed bytes (`ETH_NET_0_1`) are asked of the person as a site's are, at the page's own use and never at the install: the integration's
 * principal is never a caller, so declaring them would grant it groups nothing reads, and an origin that holds a group serves every page of it. The groups it asks for are in `set-record.ts`.
 */
export const ENS_RECORDS_DECLARATION: DashboardIntegration = {
  type: 'dashboard',
  id: ENS_RECORDS_ID,
  name: ENS_RECORDS_NAME,
  hosting: 'page',
  entry: ENS_RECORDS_ENTRY,
  icon: ENS_ICON,
  uses: [
    { code: 'ETH_NET_0_1_READONLY', why: 'Reads who controls a name, the resolver it uses and the address it points to now, through your Ethereum nodes.' }
  ]
}
