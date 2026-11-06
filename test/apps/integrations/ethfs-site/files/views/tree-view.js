// A tree of folders and files as nested lists, each row with where it stands on the chain. The rows are built once and `refresh`
// writes the status of every node again, so the tree can be shown while it is still being checked.

import { addressOf } from '../target.js'
import { el } from '../dom.js'
import { fileHash } from '../router.js'
import { shortPointer, visible } from '../format.js'
import { countTree, filenameOf } from '../tree.js'

/** @type {Record<string, { text: string, tone: string }>} */
const STATUS = {
  unchecked: { text: 'Checking', tone: 'wait' },
  'on-chain': { text: 'On chain', tone: 'ok' },
  other: { text: 'The name holds another file', tone: 'warn' },
  missing: { text: 'Not found on the chain your node serves now', tone: 'fail' },
  unreadable: { text: 'Could not be read', tone: 'fail' }
}

/**
 * @param {import('../tree.js').TreeNode} root
 * @param {{ showRoot?: boolean }} [options]
 * @returns {{ element: HTMLElement, refresh: () => void }}
 */
export function treeView (root, { showRoot = true } = {}) {
  /** @type {Array<{ node: import('../tree.js').TreeNode, badge: HTMLElement }>} */
  const badges = []

  /** @param {import('../tree.js').TreeNode} node */
  function row (node) {
    const named = filenameOf(node) !== null
    const badge = el('span', { class: 'badge', 'data-status': node.status })
    badges.push({ node, badge })
    const counts = node.type === 'folder' ? countTree(node) : null
    return el('span', { class: 'node-row' },
      el('span', { class: 'node-name', text: visible(node.type === 'folder' ? `${node.name}/` : node.name) }),
      counts !== null && el('span', { class: 'muted', text: `${counts.files} ${counts.files === 1 ? 'file' : 'files'}${counts.folders > 0 ? `, ${counts.folders} ${counts.folders === 1 ? 'folder' : 'folders'}` : ''}` }),
      named || node.status !== 'unchecked' ? badge : el('span', { class: 'muted', text: 'by address' }),
      node.pointer !== '' && el('a', { class: 'mono node-address', href: fileHash(node.pointer), title: addressOf(node.pointer), text: shortPointer(node.pointer) }),
      node.note !== '' && el('span', { class: 'muted', text: node.note }))
  }

  /** @param {import('../tree.js').TreeNode} node */
  function item (node) {
    if (node.type === 'folder') {
      return el('li', { class: 'node folder' },
        el('details', { open: true },
          el('summary', {}, row(node)),
          node.children.length > 0 && el('ul', { class: 'tree' }, node.children.map(item))))
    }
    return el('li', { class: 'node file' }, row(node))
  }

  const element = showRoot
    ? el('ul', { class: 'tree' }, item(root))
    : el('ul', { class: 'tree' }, root.children.map(item))

  function refresh () {
    for (const { node, badge } of badges) {
      const shown = STATUS[node.status] ?? STATUS.unchecked
      badge.dataset.status = node.status
      badge.dataset.tone = shown?.tone ?? 'wait'
      badge.textContent = shown?.text ?? ''
    }
  }
  refresh()
  return { element, refresh }
}
