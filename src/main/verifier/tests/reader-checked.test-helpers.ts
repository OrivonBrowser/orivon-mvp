// What the walk leaves on a mount an installed reader that hashes every block of the content read (`InstalledRow.checksIdentity`): the answer is `verified` on the identity the reader reported
// (`cid:<cid>`), and the reader is named, so that what it is rated at limits the page. A mount of content a spec needs checked is given this, as a host that sent a CID root once was.
import type { RecordType } from '../../../protocols/resolution/records.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'

/** The row of the reader: the id the walk gives a row an integration brought. */
export const READER_ROW = 'https://reader.example#reader@ipfs'

/** The `servedFrom` of a mount `READER_ROW` read for a record of `record`. */
export const checkedByReader = (record: RecordType = 'ipfs', row = READER_ROW): NonNullable<SiteProvenance['servedFrom']> => ({ source: row, record, checks: 'verified', checkedBy: { id: row, name: 'Reader' } })

