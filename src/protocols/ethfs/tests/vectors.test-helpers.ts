import { readFileSync } from 'node:fs'

export interface MainnetFile {
  readonly filename: string
  readonly pointer: string
  readonly mappingSlot: string
  readonly storageWord: string
  readonly fileCode: Uint8Array
  readonly sliceCodes: ReadonlyMap<string, Uint8Array>
  readonly size: number
  readonly readFileSha256: string
  readonly readFileLength: number
}

interface RawFile {
  filename: string
  pointer: string
  mappingSlot: string
  storageWord: string
  fileCodeBase64: string
  sliceCodesBase64: Record<string, string>
  size: number
  readFileSha256: string
  readFileLength: number
}

const raw = JSON.parse(readFileSync(new URL('./vectors/mainnet-files.json', import.meta.url), 'utf8')) as {
  rpc: string
  block: number
  blockHash: string
  files: RawFile[]
}

const decode = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64'))

/** Files read once from Ethereum mainnet; vectors/README.md says from where and at which block. */
export const MAINNET_FILES: readonly MainnetFile[] = raw.files.map(file => ({
  filename: file.filename,
  pointer: file.pointer,
  mappingSlot: file.mappingSlot,
  storageWord: file.storageWord,
  fileCode: decode(file.fileCodeBase64),
  sliceCodes: new Map(Object.entries(file.sliceCodesBase64).map(([pointer, code]) => [pointer, decode(code)])),
  size: file.size,
  readFileSha256: file.readFileSha256,
  readFileLength: file.readFileLength
}))

export function mainnetFile (filename: string): MainnetFile {
  const file = MAINNET_FILES.find(candidate => candidate.filename === filename)
  if (file === undefined) throw new Error(`no vector for ${filename}`)
  return file
}
