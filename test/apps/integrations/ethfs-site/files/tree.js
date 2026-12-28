// The tree of an upload, read back from the chain alone. A folder keeps `<folder>/.ethfs-folder.json`, a file listing its children's
// names and the pointers of their Files (for a folder, the pointer of its own manifest). Every manifest is untrusted text: it is
// validated entry by entry, bounded in depth and size, and a manifest that lists itself ends the walk. Reads are injected, so the
// walk can be tested without a chain.

import { visible } from './format.js'
import { FOLDER_FORMAT, FOLDER_MANIFEST } from './library/ethfs-library.js'

const POINTER = /^0x[0-9a-f]{40}$/
const MAX_DEPTH = 8
const MAX_NODES = 400
const MAX_ENTRIES = 256
const MAX_NAME = 255
const CHECK_CONCURRENCY = 6

/** A name quoted for a message, its control and format characters spelled out. @param {string} name */
const quoted = (name) => visible(JSON.stringify(name))

/**
 * @typedef {'file' | 'folder'} EntryType
 * @typedef {'unchecked' | 'on-chain' | 'other' | 'missing' | 'unreadable'} Status
 * @typedef {{
 *   name: string, type: EntryType, pointer: string, path: string | null,
 *   children: TreeNode[], status: Status, note: string
 * }} TreeNode
 * @typedef {{ name: string, type: EntryType, pointer: string }} Entry
 */

/**
 * The entries of a manifest, or why it is not one.
 * @param {string} text
 * @returns {{ entries: Entry[] } | { error: string }}
 */
export function parseManifest (text) {
  let value
  try {
    value = JSON.parse(text)
  } catch {
    return { error: 'The file is not JSON.' }
  }
  if (typeof value !== 'object' || value === null || value.format !== FOLDER_FORMAT) return { error: `The file is not a folder manifest (${FOLDER_FORMAT}).` }
  if (!Array.isArray(value.entries) || value.entries.length > MAX_ENTRIES) return { error: `A folder lists at most ${MAX_ENTRIES} entries.` }
  /** @type {Entry[]} */
  const entries = []
  const names = new Set()
  for (const entry of value.entries) {
    if (typeof entry !== 'object' || entry === null) return { error: 'An entry of the manifest is not an object.' }
    const { name, type, pointer } = entry
    if (typeof name !== 'string' || name === '' || name.length > MAX_NAME || name.includes('/') || name === '.' || name === '..' || name === FOLDER_MANIFEST) return { error: 'An entry of the manifest has a name no folder keeps.' }
    if (type !== 'file' && type !== 'folder') return { error: `The entry ${quoted(name)} is neither a file nor a folder.` }
    if (typeof pointer !== 'string' || !POINTER.test(pointer)) return { error: `The entry ${quoted(name)} has no pointer.` }
    if (names.has(name)) return { error: `The name ${quoted(name)} is listed twice.` }
    names.add(name)
    entries.push({ name, type, pointer })
  }
  return { entries }
}

/**
 * Reads a folder's manifest and, under it, every folder's.
 * `read` answers the decoded manifest text of a target, or throws; `pointer` is the File it came from.
 * @param {{
 *   read: (target: { filename: string } | { pointer: string }) => Promise<{ text: string, pointer: string }>,
 *   root: { name: string, filename?: string, pointer?: string }
 * }} request
 * @returns {Promise<TreeNode>}
 */
export async function loadTree ({ read, root }) {
  let nodes = 0
  /**
   * @param {string} name @param {string | null} path  the folder's name on EthFS, when it is known
   * @param {{ filename: string } | { pointer: string }} target @param {number} depth
   * @param {ReadonlySet<string>} above  the pointers of the manifests this folder sits under: a manifest that lists one of them is a loop
   * @returns {Promise<TreeNode>}
   */
  async function walk (name, path, target, depth, above) {
    /** @type {TreeNode} */
    const node = { name, type: 'folder', pointer: 'pointer' in target ? target.pointer : '', path, children: [], status: 'unchecked', note: '' }
    let manifest
    try {
      manifest = await read(target)
    } catch (error) {
      node.status = 'unreadable'
      node.note = error instanceof Error ? error.message : 'The folder could not be read.'
      return node
    }
    node.pointer = manifest.pointer
    if (above.has(manifest.pointer)) {
      node.status = 'unreadable'
      node.note = 'This folder lists itself.'
      return node
    }
    const here = new Set(above).add(manifest.pointer)
    const parsed = parseManifest(manifest.text)
    if ('error' in parsed) {
      node.status = 'unreadable'
      node.note = parsed.error
      return node
    }
    for (const entry of parsed.entries) {
      if (nodes >= MAX_NODES) {
        node.note = `Only the first ${MAX_NODES} entries are shown.`
        break
      }
      nodes += 1
      const childPath = path === null ? null : `${path}/${entry.name}`
      if (entry.type === 'folder' && depth < MAX_DEPTH) {
        const child = await walk(entry.name, childPath, { pointer: entry.pointer }, depth + 1, here)
        child.pointer = entry.pointer
        node.children.push(child)
      } else {
        node.children.push({ name: entry.name, type: entry.type, pointer: entry.pointer, path: childPath, children: [], status: 'unchecked', note: entry.type === 'folder' ? 'Folders nest only this deep here.' : '' })
      }
    }
    return node
  }
  const target = root.filename !== undefined ? { filename: root.filename } : { pointer: root.pointer ?? '' }
  return await walk(root.name, root.filename === undefined ? null : root.filename.slice(0, -(FOLDER_MANIFEST.length + 1)), target, 0, new Set())
}

/** The filename a node is kept under, when its place in the tree names it. @param {TreeNode} node */
export function filenameOf (node) {
  if (node.path === null) return null
  return node.type === 'folder' ? `${node.path}/${FOLDER_MANIFEST}` : node.path
}

/**
 * Asks the chain whether each node is kept under the name its place gives it, at the pointer the manifest says.
 * @param {TreeNode} root
 * @param {(filename: string) => Promise<string | null>} pointerOf
 * @param {(node: TreeNode) => void} [onChecked]
 */
export async function checkTree (root, pointerOf, onChecked = () => {}) {
  /** @type {TreeNode[]} */
  const all = []
  const collect = (/** @type {TreeNode} */ node) => { all.push(node); node.children.forEach(collect) }
  collect(root)
  const queue = all.filter((node) => node.status === 'unchecked')
  let next = 0
  async function worker () {
    while (next < queue.length) {
      const node = /** @type {TreeNode} */ (queue[next++])
      const filename = filenameOf(node)
      if (filename === null) continue
      try {
        const found = await pointerOf(filename)
        if (found === null) node.status = 'missing'
        else if (found === node.pointer || node.pointer === '') node.status = 'on-chain'
        else node.status = 'other'
      } catch {
        node.status = 'unreadable'
      }
      onChecked(node)
    }
  }
  await Promise.all(Array.from({ length: Math.min(CHECK_CONCURRENCY, queue.length) }, worker))
  return root
}

/** How many files and folders a tree holds, the root not counted. @param {TreeNode} root */
export function countTree (root) {
  let files = 0
  let folders = 0
  const visit = (/** @type {TreeNode} */ node) => {
    for (const child of node.children) {
      if (child.type === 'file') files += 1
      else folders += 1
      visit(child)
    }
  }
  visit(root)
  return { files, folders }
}
