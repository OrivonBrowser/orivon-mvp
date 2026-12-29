// One file: read through ETHFS_0_1, its stored text unwrapped, and shown for what it is. The preview is a sandboxed frame that
// runs nothing; the file can be downloaded, and its address copied or opened. A folder manifest is shown as the tree it lists.

import { exampleByPointer } from '../catalog.js'
import { chainOf } from '../chain.js'
import { downloadName, kindOf, unwrap } from '../detect.js'
import { el, fill } from '../dom.js'
import { bytesLabel, visible } from '../format.js'
import { describeError } from '../orivon.js'
import { hexDump, previewDocument } from '../preview.js'
import { fileHash } from '../router.js'
import { addressOf, parseTarget, readArgument } from '../target.js'
import { loadTree } from '../tree.js'
import { copyButton } from './copy-button.js'
import { treeView } from './tree-view.js'

/**
 * @param {HTMLElement} root
 * @param {import('../router.js').Route} route
 * @param {{ ethfs: ReturnType<typeof import('../orivon.js').createEthfs>, inOrivon: boolean, navigate: (hash: string) => void }} app
 */
export function fileView (root, route, app) {
  const target = parseTarget(route.target ?? '')
  const head = el('header', { class: 'page-head' }, el('h1', { text: 'File' }))
  const body = el('div', { class: 'file-body' })
  fill(root, head, body)
  if (target.kind === 'invalid') {
    fill(body, el('p', { class: 'problem', role: 'alert', text: target.reason }), el('a', { class: 'btn', href: '#/open', text: 'Open another' }))
    return
  }
  const asked = target
  const example = asked.kind === 'pointer' ? exampleByPointer(asked.pointer) : undefined
  fill(head,
    el('h1', { text: example?.title ?? (asked.kind === 'pointer' ? 'File' : visible(asked.filename)) }),
    example !== undefined && el('p', { class: 'lede', text: example.why }))

  /** @param {string} text @param {boolean} [retry] */
  function say (text, retry = false) {
    fill(body, el('p', { class: retry ? 'problem' : 'muted', role: retry ? 'alert' : 'status', text }),
      retry && el('button', { class: 'btn', type: 'button', text: 'Try again', on: { click: () => { void load() } } }))
  }

  async function load () {
    if (!app.inOrivon) {
      say('Reading a file needs Orivon, which asks your Ethereum node and checks every byte. In another browser this page can only list the examples.', true)
      return
    }
    say('Reading from your Ethereum node...')
    try {
      const handle = await app.ethfs.handle()
      if (handle === null) {
        say('EthFS was not allowed, or nothing here can answer for it.', true)
        return
      }
      const chain = chainOf(handle)
      const stored = await handle.readFile(readArgument(asked), 'stored')
      if (!(stored instanceof Uint8Array)) throw new Error('EthFS answered with something that is not bytes.')
      const pointer = asked.kind === 'pointer' ? asked.pointer : await chain.pointerOf(asked.filename)
      show(stored, pointer, chain)
    } catch (error) {
      say(describeError(error), true)
    }
  }

  /**
   * @param {Uint8Array} stored @param {string | null} pointer
   * @param {ReturnType<typeof chainOf>} chain
   */
  function show (stored, pointer, chain) {
    const wrapped = unwrap(stored, { asStored: route.stored })
    const { kind, mime } = kindOf(wrapped.bytes)
    const name = example?.filename ?? (asked.kind === 'filename' ? asked.filename : null)
    const label = wrapped.base64 ? (wrapped.gzip ? 'base64, then gzip, undone' : 'base64, undone') : 'as the chain keeps it'
    const preview = previewDocument(wrapped.bytes, mime, kind)
    const address = pointer === null ? null : addressOf(pointer)
    fill(body,
      el('dl', { class: 'facts-list' },
        el('dt', { text: 'Address' }),
        el('dd', { class: 'mono', 'data-address': address ?? '', text: address ?? 'unknown' }),
        el('dt', { text: 'Size' }),
        el('dd', { text: `${bytesLabel(wrapped.bytes.length)} (${bytesLabel(stored.length)} stored)` }),
        el('dt', { text: 'Kind' }),
        el('dd', { text: `${mime}, ${label}` }),
        el('dt', { text: 'Checked' }),
        el('dd', { text: asked.kind === 'pointer' ? 'Every byte against this address.' : 'Every byte against the address your Ethereum node says this name holds.' }),
        example !== undefined && example.license !== '' && [el('dt', { text: 'Licence' }), el('dd', { class: 'licence', text: example.license })]),
      el('div', { class: 'actions' },
        address !== null && el('a', { class: 'btn primary', href: address, target: '_blank', rel: 'noopener', text: 'Open eth:// address' }),
        address !== null && copyButton(address, 'Copy address'),
        el('button', { class: 'btn', type: 'button', text: 'Download', on: { click: () => { download(wrapped.bytes, mime, name ?? address ?? 'file') } } }),
        wrapped.base64 && el('a', { class: 'btn', href: fileHash(readArgument(asked), true), text: 'Show as stored' }),
        route.stored && el('a', { class: 'btn', href: fileHash(readArgument(asked)), text: 'Undo the wrapping' })),
      kind === 'manifest' ? manifest(wrapped.bytes, pointer, chain) : previewBlock(preview, wrapped.bytes, kind))
  }

  /** @param {Uint8Array} bytes @param {string} mime @param {string} name */
  function download (bytes, mime, name) {
    const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: mime }))
    const link = el('a', { href: url, download: downloadName(name.replace(/^eth:\/\//, '').replace(/\.gz$/, ''), mime) })
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => { URL.revokeObjectURL(url) }, 10_000)
  }

  /** @param {{ srcdoc: string, note: string } | null} preview @param {Uint8Array} bytes @param {import('../detect.js').Kind} kind */
  function previewBlock (preview, bytes, kind) {
    if (preview === null) {
      return el('section', { class: 'preview' },
        el('p', { class: 'muted', text: kind === 'pdf' ? 'A PDF is not previewed here; download it to read it.' : 'No preview for this kind of file. The first bytes:' }),
        kind !== 'pdf' && el('pre', { class: 'hex', text: hexDump(bytes) }))
    }
    return el('section', { class: 'preview' },
      el('iframe', { class: 'frame', sandbox: '', srcdoc: preview.srcdoc, title: 'Preview of the file', 'data-kind': kind }),
      preview.note !== '' && el('p', { class: 'muted', text: preview.note }))
  }

  /** @param {Uint8Array} bytes @param {string | null} pointer @param {ReturnType<typeof chainOf>} chain */
  function manifest (bytes, pointer, chain) {
    const holder = el('section', { class: 'preview', 'data-manifest': '' }, el('p', { class: 'muted', text: 'This file lists a folder. Reading the folders under it...' }))
    void bytes
    const root = { name: asked.kind === 'filename' ? asked.filename.replace(/\/\.ethfs-folder\.json$/, '') : 'folder', ...(pointer === null ? {} : { pointer }) }
    loadTree({ read: (each) => chain.readManifest(each), root }).then((tree) => {
      fill(holder, el('h2', { text: 'The folder it lists' }), treeView(tree, { showRoot: false }).element)
    }, (error) => { fill(holder, el('p', { class: 'problem', role: 'alert', text: describeError(error) })) })
    return holder
  }

  void load()
}
