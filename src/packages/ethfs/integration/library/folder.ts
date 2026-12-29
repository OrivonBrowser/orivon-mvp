// Plans the files of a folder and the manifest each folder keeps: `<folder>/.ethfs-folder.json`, a file on EthFS that lists the names and addresses of the
// folder's children, so the tree can be read back from the chain alone. Every address is known before anything is sent (a pointer commits to its bytes), so a
// folder's manifest names its subfolders' manifests, deepest first. Nothing here signs or sends; the transactions come out in the order they must be sent.

import { mapBounded } from '../../../../protocols/gateways/bounded.js'
import { encodeUpload } from './encoding.js'
import { SINGLETON_FACTORY } from './file-store.js'
import { checkFilename, inFolder } from './filename.js'
import { type EthfsLimits, withLimits } from './limits.js'
import { cachedReader, type EthfsReader } from './reader.js'
import { EthfsRefused } from './refused.js'
import { describeFile, planWrite, type PlannedTransaction } from './write.js'

/** The name of the manifest a folder keeps; a file of this name cannot be uploaded into a folder. */
export const FOLDER_MANIFEST = '.ethfs-folder.json'
export const FOLDER_FORMAT = 'ethfs-folder/1'
/** The longest name a manifest lists, in UTF-16 units: a reader of the manifest refuses a longer one, and the folder with it. */
export const MAX_ENTRY_NAME = 255
/** The most entries (files and subfolders) one folder's manifest lists. */
export const MAX_FOLDER_ENTRIES = 256
/** The most transactions one plan holds: the most the wallet signs in one series. */
export const MAX_PLAN_TRANSACTIONS = 256
/** Files planned at once; each asks the chain for its name and for the chunks it does not share with another. */
const PLAN_CONCURRENCY = 8

export interface FolderFile {
  /** Relative to the prefix, `/`-separated. */
  readonly path: string
  /** The text to store, exactly as it will read back. */
  readonly content: Uint8Array
  readonly metadata?: Uint8Array
}

export interface FolderRequest {
  readonly chainId: number
  readonly prefix: string
  readonly files: readonly FolderFile[]
  readonly fileStore?: string
  readonly deployer?: string
  readonly block?: string
  readonly limits?: Partial<EthfsLimits>
  readonly signal?: AbortSignal
}

export interface FolderEntry {
  readonly name: string
  readonly type: 'file' | 'folder'
  /** The pointer of the entry's File; for a folder, the pointer of its manifest. */
  readonly pointer: string
}

export interface PlannedFile {
  readonly filename: string
  readonly pointer: string
  readonly kind: 'file' | 'manifest'
  /** The name already holds this very File: nothing to send for it. */
  readonly alreadyPublished: boolean
}

export interface FolderPlan {
  /** Every file the plan stores: the files, then the manifests, deepest folder first. */
  readonly files: readonly PlannedFile[]
  readonly transactions: readonly PlannedTransaction[]
  readonly estimatedGas: number
}

interface Node {
  readonly path: string
  readonly files: Map<string, FolderEntry>
  readonly folders: Set<string>
}

function refuse (message: string): never {
  throw new EthfsRefused('bad-name', message)
}

/** A name a manifest lists, whether the file's own or a folder's on the way to it: the reader of the manifest ends the whole listing at one it refuses. */
function checkEntryName (name: string): void {
  if (name === FOLDER_MANIFEST) refuse(`${JSON.stringify(FOLDER_MANIFEST)} is the name of a folder's manifest, which the browser writes`)
  if (name.length > MAX_ENTRY_NAME) refuse(`${JSON.stringify(`${name.slice(0, 16)}...`)} is longer than the ${String(MAX_ENTRY_NAME)} UTF-16 units a name in a folder may have (a character outside the Basic Multilingual Plane counts as two)`)
}

/** The folders of the request with the entries of their files; a name that is both a file and a folder, a repeated path, and what the manifest reader would refuse (a name or a count) are refused. */
function treeOf (prefix: string, files: readonly FolderFile[], limits: EthfsLimits, deployer: string): Map<string, Node> {
  const tree = new Map<string, Node>()
  const nodeAt = (path: string): Node => {
    const found = tree.get(path)
    if (found !== undefined) return found
    const made: Node = { path, files: new Map(), folders: new Set() }
    tree.set(path, made)
    return made
  }
  nodeAt(prefix)
  const seen = new Set<string>()
  for (const file of files) {
    const filename = inFolder(prefix, file.path, limits)
    if (seen.has(filename)) refuse(`${JSON.stringify(file.path)} is listed twice`)
    seen.add(filename)
    const segments = file.path.split('/')
    for (const segment of segments) checkEntryName(segment)
    const leaf = segments[segments.length - 1] as string
    let folder = prefix
    for (const segment of segments.slice(0, -1)) {
      const child = `${folder}/${segment}`
      nodeAt(folder).folders.add(segment)
      folder = child
      nodeAt(folder)
    }
    nodeAt(folder).files.set(leaf, { name: leaf, type: 'file', pointer: describeFile(file.content, { deployer, limits }).filePointer })
  }
  for (const node of tree.values()) {
    for (const name of node.files.keys()) if (node.folders.has(name)) refuse(`${JSON.stringify(`${node.path}/${name}`)} is both a file and a folder`)
    if (node.files.size + node.folders.size > MAX_FOLDER_ENTRIES) {
      throw new EthfsRefused('too-large', `${JSON.stringify(node.path)} would list ${String(node.files.size + node.folders.size)} entries, more than the ${String(MAX_FOLDER_ENTRIES)} a folder's manifest holds; store it in parts`)
    }
  }
  return tree
}

interface Manifest {
  readonly filename: string
  readonly content: Uint8Array
  readonly metadata: Uint8Array
  readonly pointer: string
}

/** The manifest of every folder, deepest first: a folder lists its subfolders by the pointer of their manifests, which are made before it. */
function manifestsOf (tree: ReadonlyMap<string, Node>, limits: EthfsLimits, deployer: string): Manifest[] {
  const made: Manifest[] = []
  const pointerOfFolder = new Map<string, string>()
  const depth = (path: string): number => path.split('/').length
  for (const node of [...tree.values()].sort((a, b) => depth(b.path) - depth(a.path) || (a.path < b.path ? -1 : 1))) {
    const entries: FolderEntry[] = [
      ...node.files.values(),
      ...[...node.folders].map((name): FolderEntry => ({ name, type: 'folder', pointer: pointerOfFolder.get(`${node.path}/${name}`) as string }))
    ].sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)
    const json = new TextEncoder().encode(JSON.stringify({ format: FOLDER_FORMAT, entries }))
    const upload = encodeUpload(json, `${node.path}/${FOLDER_MANIFEST}`, { type: 'application/json' })
    checkFilename(upload.filename, limits)
    const pointer = describeFile(upload.content, { deployer, limits }).filePointer
    pointerOfFolder.set(node.path, pointer)
    made.push({ filename: upload.filename, content: upload.content, metadata: upload.metadata, pointer })
  }
  return made
}

export async function planFolder (reader: EthfsReader, request: FolderRequest): Promise<FolderPlan> {
  const limits = withLimits(request.limits)
  if (request.files.length === 0) throw new EthfsRefused('empty', 'a folder needs at least one file')
  const deployer = (request.deployer ?? SINGLETON_FACTORY).toLowerCase()
  const tree = treeOf(request.prefix, request.files, limits, deployer)
  const manifests = manifestsOf(tree, limits, deployer)

  const shared = cachedReader(reader)
  const stored: Array<{ readonly filename: string, readonly kind: 'file' | 'manifest', readonly content: Uint8Array, readonly metadata?: Uint8Array }> = [
    ...request.files.map((file) => ({ filename: inFolder(request.prefix, file.path, limits), kind: 'file' as const, content: file.content, ...(file.metadata === undefined ? {} : { metadata: file.metadata }) })),
    ...manifests.map((manifest) => ({ filename: manifest.filename, kind: 'manifest' as const, content: manifest.content, metadata: manifest.metadata }))
  ]
  const plans = await mapBounded(stored, PLAN_CONCURRENCY, async (each) => {
    request.signal?.throwIfAborted()
    return await planWrite(shared, {
      chainId: request.chainId,
      filename: each.filename,
      content: each.content,
      ...(each.metadata === undefined ? {} : { metadata: each.metadata }),
      ...(request.fileStore === undefined ? {} : { fileStore: request.fileStore }),
      deployer,
      ...(request.block === undefined ? {} : { block: request.block }),
      limits,
      ...(request.signal === undefined ? {} : { signal: request.signal })
    })
  })

  // Two files that share a chunk deploy it once, at its first use; the order of the plans is the order of the files, then the manifests.
  const deployed = new Set<string>()
  const transactions: PlannedTransaction[] = []
  for (const plan of plans) {
    for (const tx of plan.transactions) {
      if (tx.step === 'chunk') {
        if (deployed.has(tx.pointer)) continue
        deployed.add(tx.pointer)
      }
      transactions.push(tx)
    }
  }
  if (transactions.length > MAX_PLAN_TRANSACTIONS) {
    throw new EthfsRefused('too-large', `storing this takes ${String(transactions.length)} transactions, more than the ${String(MAX_PLAN_TRANSACTIONS)} one series holds; store it in parts`)
  }
  return {
    files: plans.map((plan, i): PlannedFile => ({ filename: plan.filename, pointer: plan.filePointer, kind: (stored[i] as { kind: 'file' | 'manifest' }).kind, alreadyPublished: plan.alreadyPublished })),
    transactions,
    estimatedGas: transactions.reduce((sum, tx) => sum + tx.estimatedGas, 0)
  }
}
