// The node reads the computer's extra trusted roots from a file beside its database. The page has no system store, so it reads them in the values its host is lent
// (`../extra-roots-offer.ts`) and writes the file before each start; with none, no file stays from an earlier run.
import type { WasiFs } from 'orivon-shim/wasi/context.js'
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { EXTRA_ROOTS_READING, EXTRA_ROOTS_VALUE } from '../extra-roots-offer.js'
import { EXTRA_ROOTS_FILE } from './config.js'
import type { ValuesFetch } from './routing-choice.js'

/** How long a start waits for a store that is still being read, and between its asks: as long as the browser's own connections wait for it. */
const READING_WAIT_MS = 5_000
const READING_ASK_MS = 250

const later = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }

/** The roots, as PEM, asked until the computer's store has been read or the wait is over; empty when there are none or they cannot be read. */
export async function extraRootsOf (ask: ValuesFetch, wait: (ms: number) => Promise<void> = later, now: () => number = () => performance.now()): Promise<string> {
  const until = now() + READING_WAIT_MS
  for (;;) {
    const text = await lentNow(ask)
    if (text !== EXTRA_ROOTS_READING) return text
    if (now() >= until) return ''
    await wait(READING_ASK_MS)
  }
}

async function lentNow (ask: ValuesFetch): Promise<string> {
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status !== 200) return ''
    const { values } = (await answer.json() ?? {}) as { values?: unknown }
    const text = typeof values === 'object' && values !== null ? (values as Record<string, unknown>)[EXTRA_ROOTS_VALUE] : undefined
    return typeof text === 'string' ? text : ''
  } catch {
    return ''
  }
}

export async function writeExtraRoots (fs: WasiFs, pem: string): Promise<void> {
  if (pem === '') {
    await fs.rm(EXTRA_ROOTS_FILE).catch((error: unknown) => {
      if ((error as { code?: unknown } | null)?.code !== 'notFound') throw error
    })
    return
  }
  const file = await fs.open(EXTRA_ROOTS_FILE, 'w')
  try {
    const bytes = new TextEncoder().encode(`${pem}\n`)
    for (let position = 0; position < bytes.length;) {
      const written = await file.write({ position, data: bytes.subarray(position) })
      if (written <= 0) throw new Error('the file took no more bytes')
      position += written
    }
  } finally {
    await file.close()
  }
}
