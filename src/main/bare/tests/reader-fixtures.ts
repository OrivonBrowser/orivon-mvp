// The registry as a profile holds it for the reader gate: the IPFS package's own reader, as its real declaration is installed,
// and a reader of the same addresses that a site offered. The pin is the one an app opened at `ipns://<key>` gets.
import type { Integration } from '../../../contracts/index.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import type { PinRecord } from '../../../broker/policy/pin.js'
import { add } from '../../../integrations/registry-edit.js'
import type { NewInstalled } from '../../../integrations/registry-edit.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { accepted, installed } from '../../../integrations/tests/fixtures.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'

export const OWN_ORIGIN = 'https://ipfs.orivon.eth'
export const OTHER_ORIGIN = 'https://reader.example'

/** What installing `declaration` from `origin` writes: a row for each scheme and each row of the load order it brings. */
export function installedFrom (origin: string, declaration: Integration, before: readonly IntegrationEntry[] = []): readonly IntegrationEntry[] {
  const schemes = (declaration as { readonly schemes: readonly string[] }).schemes
  const inputs: NewInstalled[] = [
    ...schemes.map((scheme) => installed(declaration, scheme, { origin })),
    ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { origin, row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
  ]
  return inputs.reduce((entries, input) => accepted(add(entries, input)), before)
}

export const ownReader = (before?: readonly IntegrationEntry[]): readonly IntegrationEntry[] => installedFrom(OWN_ORIGIN, IPFS_DECLARATION, before)
export const otherReader = (before?: readonly IntegrationEntry[]): readonly IntegrationEntry[] => installedFrom(OTHER_ORIGIN, IPFS_DECLARATION, before)

/** The id of the first row of the load order the integration of `origin` brought, as a pin names its reader. */
export function rowOf (origin: string, entries: readonly IntegrationEntry[]): string {
  const row = entries.find((entry) => entry.type === 'data-gathering' && entry.origin === origin)
  if (row === undefined) throw new Error(`no row of ${origin}`)
  return row.id
}

/** The build's list of packages, as far as the gate asks it: `OWN_ORIGIN` holds the IPFS package's name and nobody else holds one. */
export const LISTED_NAMES = {
  of: (origin: string) => origin === OWN_ORIGIN ? { name: 'orivon.ipfs' } : undefined,
  paired: (name: string, origin: string) => name === 'orivon.ipfs' && origin === OWN_ORIGIN
}

const HASH = `sha256:${'a'.repeat(64)}`

/** The pin of an app's files; `reader` is the row whose word its key's content is, absent for files no reader is named for. */
export function pinReadBy (origin: string, reader: string | undefined): PinRecord {
  const cid = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
  return fromBundleTree(origin, HASH, [{ path: '/.well-known/orivon.json', leaf: HASH }], '1.0.0', 1_700_000_000_000,
    reader === undefined ? { identity: `cid:${cid}`, type: 'ipfs', via: 'content', pointersVerified: true } : { identity: `cid:${cid}`, type: 'ipfs', via: 'key', pointersVerified: false, reader: { row: reader } })
}
