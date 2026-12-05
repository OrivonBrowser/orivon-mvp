// The row of `.eth` as a profile holds it after its first start: the ENS package's declaration added from the site its listing names, as an installed row, for the tests of machinery
// that is about rows and not about the package. Core describes no `.eth` row.
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import { ENS_DECLARATION, ENS_DECLARATION_ID, ENS_NAMESPACE } from '../../../packages/ens/integration/declaration.js'
import { ENS_PACKET } from '../../../packages/ens/main/index.js'
import { originOf } from '../../preinstalled/snapshot.js'
import { installed } from './support.js'

/** The site the package is added from. */
export const ENS_ORIGIN = originOf(ENS_PACKET)
/** The id of its row: `<origin>#<declaration id>`. */
export const ENS_PACKET_ROW_ID = `${ENS_ORIGIN}#${ENS_DECLARATION_ID}`
/** The key of its row: the namespace it resolves. */
export const ENS_PACKET_KEY = ENS_NAMESPACE
/** What the person reads for the row. */
export const ENS_PACKET_NAME = ENS_DECLARATION.name
/** The principal the row's page acts as, which the router names its provider by. */
export const ENS_PACKET_PROVIDER = `integration:${ENS_PACKET_ROW_ID}`

/** The row the package's declaration makes at a first start. */
export const ensPacketRow = (): NewInstalled => installed(ENS_DECLARATION, ENS_PACKET_KEY, ENS_ORIGIN)
