// The thread of page-waits-large-file-entry.ts: one file, opened once, written block by block at each block's own place.

import { Buffer } from 'buffer'
import { promises as fs } from 'fs'
import { parentPort, workerData } from 'worker_threads'

const BLOCK = 65_536

async function write (): Promise<string> {
  const { count } = workerData as { count: number }
  const file = await fs.open('by-thread', 'w')
  try {
    for (let at = 0; at < count; at++) await file.write(Buffer.alloc(BLOCK, at), 0, BLOCK, at * BLOCK)
  } finally {
    await file.close()
  }
  return 'written'
}

write().then((said) => { parentPort?.postMessage(said) }, (error: Error & { code?: string }) => { parentPort?.postMessage(`${String(error.code)}: ${error.message}`) })
