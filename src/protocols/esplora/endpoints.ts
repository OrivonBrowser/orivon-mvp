// The Esplora servers a Bitcoin read asks, in the order it asks them. Data only.

/** Asked first. */
export const ESPLORA_PRIMARY = 'https://mempool.space/api'
/** Asked when the first could not answer a read. */
export const ESPLORA_FALLBACK = 'https://blockstream.info/api'

export const ESPLORA_ENDPOINTS: readonly string[] = [ESPLORA_PRIMARY, ESPLORA_FALLBACK]

/** The servers a test build asks in place of the public ones (`ORIVON_TEST_ESPLORA_URL`, comma separated), else the public ones. */
export function esploraEndpoints (seam?: readonly string[]): readonly string[] {
  return seam === undefined || seam.length === 0 ? ESPLORA_ENDPOINTS : seam
}
