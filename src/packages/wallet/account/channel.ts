// What the panel says to the host over the one channel they share (the same session, so the same BroadcastChannel): hand a phrase to keep in memory for as long as the host runs, which is what an
// import is when nothing can seal it. The only message that carries a phrase, and it goes nowhere else: the channel is the session's and the host's page is the only listener that acts on it.
export const HOST_CHANNEL = 'orivon-wallet-account'

export interface MemoryImport {
  readonly type: 'import-memory'
  readonly nonce: string
  readonly phrase: string
  readonly label: string
}

export interface MemoryImported {
  readonly type: 'memory-imported'
  readonly nonce: string
  readonly ok: boolean
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

export const isMemoryImport = (value: unknown): value is MemoryImport =>
  isRecord(value) && value['type'] === 'import-memory' && typeof value['nonce'] === 'string' && typeof value['phrase'] === 'string' && value['phrase'].length <= 1024 && typeof value['label'] === 'string'

export const isMemoryImported = (value: unknown): value is MemoryImported =>
  isRecord(value) && value['type'] === 'memory-imported' && typeof value['nonce'] === 'string' && typeof value['ok'] === 'boolean'
