// The text keys a name's records are read from: the one place they are spelled.

import type { RecordType } from '../resolution/records.js'

/** The text key of each record type a name carries beside its contenthash (`web3` is ERC-6821's `contentcontract`, the one key not under `content.`). `link` is ENSIP-5's `url`, which is shown and never loaded under the name. */
export const RECORD_KEYS = {
  ipfs: 'content.ipfs',
  bzz: 'content.bzz',
  arw: 'content.arw',
  magnet: 'content.magnet',
  ethfs: 'content.ethfs',
  web3: 'contentcontract',
  https: 'content.https',
  http: 'content.http',
  ddoc: 'content.ddoc',
  link: 'url'
} as const satisfies Readonly<Partial<Record<RecordType, string>>>

export type TextRecordType = keyof typeof RECORD_KEYS

/** The order the keys are read in, and the order their records are returned in. */
export const TEXT_RECORD_TYPES: readonly TextRecordType[] = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'ddoc', 'link']
