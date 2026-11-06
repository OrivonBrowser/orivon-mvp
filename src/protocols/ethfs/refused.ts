/**
 * Why bytes or a request were not used. `mismatch` means a source lied about content that names itself; `bad-answer` that the reader
 * answered in a shape no node should; the others, that the data is not usable or this build does not take the risk.
 */
export type RefusalReason =
  | 'mismatch'
  | 'bad-answer'
  | 'not-found'
  | 'malformed-file'
  | 'out-of-bounds'
  | 'size-mismatch'
  | 'too-large'
  | 'empty'
  | 'unverifiable'
  | 'bad-encoding'
  | 'bad-gzip'
  | 'bomb'
  | 'trailing-data'
  | 'bad-name'
  | 'taken'
  | 'unsupported-chain'

export class EthfsRefused extends Error {
  override readonly name = 'EthfsRefused'
  constructor (readonly reason: RefusalReason, message: string) {
    super(message)
  }
}
