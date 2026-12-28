// Your uploads: what this browser remembers having uploaded, each checked against the chain. A folder is shown as the tree its
// manifests list, read back from Ethereum, and every node says whether its name still holds the file the manifest names. The
// record is a convenience; what a row says comes from the chain.

import { chainOf } from '../chain.js'
import { el, fill } from '../dom.js'
import { chainLabel, plural, visible, whenLabel } from '../format.js'
import { describeError } from '../orivon.js'
import { checkTree, loadTree } from '../tree.js'
import { forget, readRecord } from '../uploads-record.js'
import { treeView } from './tree-view.js'

/**
 * @param {HTMLElement} root
 * @param {{ ethfs: ReturnType<typeof import('../orivon.js').createEthfs>, inOrivon: boolean, storage: Storage | null }} app
 * @returns {() => void}
 */
export function uploadsView (root, app) {
  let stopped = false
  const list = el('div', { class: 'uploads' })

  /** @param {import('../uploads-record.js').RecordedUpload} entry */
  function block (entry) {
    const body = el('div', { class: 'upload-body' }, el('p', { class: 'muted', text: app.inOrivon ? 'Checking the chain...' : 'Open this page in Orivon to check these against the chain.' }))
    const box = el('section', { class: 'panel upload', 'data-upload': entry.id },
      el('header', { class: 'upload-head' },
        el('h2', { class: 'mono', text: visible(entry.mode === 'folder' ? `${entry.prefix}/` : entry.prefix) }),
        el('span', { class: 'muted', text: `${whenLabel(entry.at)} | ${chainLabel(entry.chainId)} | ${plural(entry.files.length, 'file')}` }),
        el('button', { class: 'btn', type: 'button', text: 'Forget', title: 'Take it off this list. What is on the chain stays.', on: { click: () => { forget(app.storage, entry.id); draw() } } })),
      body)
    if (app.inOrivon) void check(entry, body)
    return box
  }

  /** @param {import('../uploads-record.js').RecordedUpload} entry @param {HTMLElement} body */
  async function check (entry, body) {
    try {
      const handle = await app.ethfs.handle()
      if (handle === null) {
        fill(body, el('p', { class: 'problem', role: 'alert', text: 'EthFS was not allowed, so nothing can be checked.' }))
        return
      }
      const chain = chainOf(handle)
      if (entry.mode === 'file') {
        const only = entry.files[0]
        /** @type {import('../tree.js').TreeNode} */
        const node = { name: entry.prefix, type: 'file', pointer: only?.pointer ?? '', path: entry.prefix, children: [], status: 'unchecked', note: '' }
        const root = { name: entry.prefix, type: /** @type {const} */ ('folder'), pointer: '', path: null, children: [node], status: /** @type {const} */ ('on-chain'), note: '' }
        const view = treeView(root, { showRoot: false })
        fill(body, view.element)
        await checkTree(root, (filename) => chain.pointerOf(filename), () => { if (!stopped) view.refresh() })
        view.refresh()
        return
      }
      const tree = await loadTree({ read: (target) => chain.readManifest(target), root: { name: entry.prefix, filename: `${entry.prefix}/.ethfs-folder.json` } })
      if (stopped) return
      const view = treeView(tree)
      fill(body, view.element)
      await checkTree(tree, (filename) => chain.pointerOf(filename), () => { if (!stopped) view.refresh() })
      view.refresh()
    } catch (error) {
      if (!stopped) fill(body, el('p', { class: 'problem', role: 'alert', text: describeError(error) }))
    }
  }

  function draw () {
    const entries = readRecord(app.storage)
    fill(list, entries.length === 0
      ? el('div', { class: 'panel empty' },
        el('p', { text: 'Nothing uploaded from this browser yet.' }),
        el('p', { class: 'muted', text: 'Uploads you make on the Upload page are listed here. A folder you uploaded elsewhere can be opened by its manifest on the Open page.' }),
        el('a', { class: 'btn primary', href: '#/', text: 'Upload something' }))
      : entries.map(block))
  }

  fill(root,
    el('header', { class: 'page-head' },
      el('h1', { text: 'Your uploads' }),
      el('p', { class: 'lede', text: 'The files and folders this browser uploaded, each read back from the chain. A folder is a tree built from the manifests it keeps on EthFS.' })),
    list)
  draw()
  return () => { stopped = true }
}
