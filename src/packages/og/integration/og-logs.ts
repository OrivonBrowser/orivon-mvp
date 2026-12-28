import { decodeAbiParameters } from 'viem'
import type { Log } from './chain.js'
import type { LimoLogs, TextLog, ValueLog } from './freshness.js'
import { hashOf } from './hex.js'
import { TOPICS } from './pins.js'

// The logs of the OG.LIMO wrapper, the OG Resolver and a child registrar, read into what the freshness rule takes. Their values are not
// indexed, so they are in the data; a log whose data does not decode is dropped, which can only take a write away from a name.

const is = (log: Log, topic: string): boolean => log.topics[0]?.toLowerCase() === topic
const place = (log: Log): { blockNumber: number, logIndex: number } => ({ blockNumber: log.blockNumber, logIndex: log.logIndex })

function decoded<const T extends readonly { type: string }[]> (types: T, log: Log): readonly unknown[] | null {
  try {
    return decodeAbiParameters(types as never, log.data) as readonly unknown[]
  } catch {
    return null
  }
}

/** The logs of one node, from the wrapper and the resolver. */
export function limoLogsOf (logs: readonly Log[]): LimoLogs {
  const legacyContent: ValueLog[] = []
  const texts: TextLog[] = []
  for (const log of logs) {
    if (is(log, TOPICS.legacyContentChanged)) {
      const value = decoded([{ type: 'bytes32' }], log)?.[0]
      if (typeof value === 'string') legacyContent.push({ ...place(log), value })
    } else if (is(log, TOPICS.textChanged)) {
      const [key, value] = decoded([{ type: 'string' }, { type: 'string' }], log) ?? []
      if (typeof key === 'string' && typeof value === 'string') texts.push({ ...place(log), key, valueHash: hashOf(value) })
    }
  }
  return { generations: logs.filter((log) => is(log, TOPICS.ownershipGeneration)).map(place), legacyContent, texts }
}

/** The `RecordChanged` logs of one label. */
export function childRecordsOf (logs: readonly Log[]): ValueLog[] {
  return logs.flatMap((log) => {
    const value = is(log, TOPICS.recordChanged) ? decoded([{ type: 'address' }, { type: 'bytes32' }], log)?.[1] : undefined
    return typeof value === 'string' ? [{ ...place(log), value }] : []
  })
}
