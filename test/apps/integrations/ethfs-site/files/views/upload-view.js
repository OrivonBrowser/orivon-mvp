// Upload files or a folder to EthFS. The plan is worked out here from the files themselves (what is stored, at which address,
// in how many transactions, for how much gas); the browser then asks the person once for the whole series, signs exactly that
// series, and sends it while this page follows its progress.

import { el, fill } from '../dom.js'
import { bytesLabel, gasLabel, plural, shortPointer, visible } from '../format.js'
import { describeError } from '../orivon.js'
import { cleanPath, commonFolder, planUpload, relativeTo, SEND_LIMITS, sizeProblems } from '../upload-plan.js'
import { confirmed, followUpload, POLL_MS } from '../upload-follow.js'
import { remember } from '../uploads-record.js'
import { chainOf } from '../chain.js'
import { fileHash } from '../router.js'
import { addressOf } from '../target.js'

const CANCELLED_UNSENT = 'You did not confirm, so nothing was sent.'
const STORING_UNAVAILABLE = "Storing did not start. Either no Ethereum node can be asked, or the EthFS answering here is this site's own copy, which only reads; storing needs the EthFS built into Orivon."
const STORING_REFUSED = 'Storing did not start: '
const STORING_BUSY = 'Storing did not start. This account is busy with another upload: one being confirmed or sent, or one you stopped whose last transaction is still to be mined, which can take several minutes. Or this page has too many uploads kept. Try again when it ends.'
const STOPPING = 'You stopped this upload, but a transaction already sent may still be mined. Upload stays off until it is, because the next upload would use the same transaction number.'

/**
 * What a store that was refused before anything was signed or sent is told as: the words of the integration that was asked (`<its name>: you did not confirm it, so nothing was signed or sent`),
 * which say why storing did not start better than a guess; null when the browser gave no such words.
 * @param {unknown} error
 */
function unsentWords (error) {
  const message = error instanceof Error ? error.message : ''
  return /nothing was (signed|sent)/.test(message) ? `${STORING_REFUSED}${message}.` : null
}

/**
 * @param {HTMLElement} root
 * @param {{ ethfs: ReturnType<typeof import('../orivon.js').createEthfs>, inOrivon: boolean, storage: Storage | null, pollMs?: number }} app
 * @returns {() => void} stops following an upload
 */
export function uploadView (root, app) {
  let stopped = false
  /** @type {import('../upload-plan.js').Pick[]} */
  let picks = []
  /** @type {'file' | 'folder'} */
  let mode = 'file'
  let plan = /** @type {import('../upload-plan.js').Plan | null} */ (null)
  let planning = 0
  let busy = false
  /** @type {string[]} */
  let refusal = []
  /**
   * An upload whose progress cannot be read now: its series may still be sending, so Upload stays off until it is known.
   * @type {{ handle: import('../orivon.js').Handle, state: any, keep: (state: any) => void } | null}
   */
  let unread = null

  const files = /** @type {HTMLInputElement} */ (el('input', { id: 'pick-files', type: 'file', multiple: true }))
  const folder = /** @type {HTMLInputElement} */ (el('input', { id: 'pick-folder', type: 'file', webkitdirectory: true }))
  const name = /** @type {HTMLInputElement} */ (el('input', { id: 'upload-name', class: 'wide mono', type: 'text', autocomplete: 'off', spellcheck: 'false' }))
  const nameLabel = el('label', { for: 'upload-name', text: 'Name on EthFS' })
  const gzip = /** @type {HTMLInputElement} */ (el('input', { id: 'upload-gzip', type: 'checkbox' }))
  const gzipRow = el('label', { class: 'check', for: 'upload-gzip' }, gzip, ' Compress with gzip before storing (the name gets .gz)')
  const picked = el('div', { class: 'picked' })
  const planBox = el('div', { class: 'plan', 'aria-live': 'polite' })
  const send = /** @type {HTMLButtonElement} */ (el('button', { id: 'upload-send', class: 'btn primary', type: 'button', text: 'Upload', disabled: true }))
  const progress = el('div', { class: 'progress', 'aria-live': 'polite' })

  /** @param {File} file @param {string} path */
  async function pickOf (file, path) {
    return { path, bytes: new Uint8Array(await file.arrayBuffer()), type: file.type }
  }

  async function choose (/** @type {HTMLInputElement} */ input, /** @type {'files' | 'folder'} */ how) {
    const list = [...(input.files ?? [])]
    if (list.length === 0) return
    const named = list.map((file) => ({ file, path: how === 'folder' ? cleanPath(/** @type {any} */ (file).webkitRelativePath || file.name) : file.name }))
    // What the sizes alone rule out is said before a byte is read: a folder of thousands of files or of gigabytes is never held in memory.
    refusal = sizeProblems(named.map(({ file, path }) => ({ path, size: file.size })), how === 'folder' || list.length > 1 ? 'folder' : 'file')
    if (refusal.length > 0) {
      picks = []
      name.value = ''
      if (unread === null) progress.replaceChildren()
      await replan()
      return
    }
    /** @type {import('../upload-plan.js').Pick[]} */
    const read = []
    for (const { file, path } of named) read.push(await pickOf(file, path))
    picks = read
    if (how === 'folder' || read.length > 1) {
      mode = 'folder'
      const top = commonFolder(read)
      picks = relativeTo(read, top)
      name.value = top ?? ''
    } else {
      mode = 'file'
      name.value = read[0]?.path ?? ''
    }
    if (unread === null) progress.replaceChildren()
    await replan()
  }

  files.addEventListener('change', () => { void choose(files, 'files') })
  folder.addEventListener('change', () => { void choose(folder, 'folder') })
  name.addEventListener('input', () => { void replan() })
  gzip.addEventListener('change', () => { void replan() })

  async function replan () {
    const mine = ++planning
    nameLabel.textContent = mode === 'folder' ? 'Folder name on EthFS' : 'Name on EthFS'
    gzipRow.hidden = mode === 'folder'
    fill(picked, picks.length > 0 && el('table', { class: 'files' },
      el('thead', {}, el('tr', {}, el('th', { text: 'File' }), el('th', { text: 'Size' }))),
      el('tbody', {}, picks.slice(0, 50).map((pick) => el('tr', {}, el('td', { class: 'mono', text: visible(pick.path) }), el('td', { text: bytesLabel(pick.bytes.length) })))),
      picks.length > 50 && el('tfoot', {}, el('tr', {}, el('td', { colspan: 2, class: 'muted', text: `and ${picks.length - 50} more` })))))
    if (picks.length === 0) {
      plan = refusal.length > 0 ? { ok: false, problems: refusal } : null
      fill(planBox)
      send.disabled = true
      renderPlan()
      return
    }
    fill(planBox, el('p', { class: 'muted', text: 'Working out the plan...' }))
    const worked = await planUpload({ picks, mode, name: name.value.trim(), gzip: mode === 'file' && gzip.checked })
    if (mine !== planning || stopped) return
    plan = worked
    renderPlan()
  }

  function renderPlan () {
    if (plan === null) return
    send.disabled = busy || unread !== null || !plan.ok
    if (!plan.ok) {
      fill(planBox, el('ul', { class: 'problems', role: 'alert' }, plan.problems.map((text) => el('li', { class: 'problem', text }))))
      return
    }
    const manifests = plan.files.filter((file) => file.kind === 'manifest').length
    const data = plan.transactions - plan.files.length
    fill(planBox,
      el('h2', { text: 'The plan' }),
      el('dl', { class: 'facts-list' },
        el('dt', { text: 'Stores' }),
        el('dd', { id: 'plan-files', text: plural(plan.files.length - manifests, 'file') + (manifests > 0 ? ` and ${plural(manifests, 'folder manifest')}` : '') + `, ${bytesLabel(plan.files.reduce((sum, file) => sum + file.stored, 0))} of text` }),
        el('dt', { text: 'Transactions' }),
        el('dd', { id: 'plan-transactions', text: `${plan.transactions} at most (${data} for data, ${plan.files.length} to create files)` }),
        el('dt', { text: 'Gas' }),
        el('dd', { id: 'plan-gas', text: `up to ${gasLabel(plan.gas)} in all` })),
      el('table', { class: 'files addresses' },
        el('thead', {}, el('tr', {}, el('th', { text: 'Will be stored as' }), el('th', { text: 'Its address' }))),
        el('tbody', {}, plan.files.slice(0, 60).map((file) => el('tr', {}, el('td', { class: 'mono', text: visible(file.filename) }), el('td', { class: 'mono', title: addressOf(file.pointer), text: shortPointer(file.pointer) }))))),
      el('p', { class: 'muted', text: 'An address is known before anything is sent, because it commits to the file. A chunk or a file the chain already holds costs nothing and is left out of the series; the confirmation shows the series that is sent, and the fee.' }),
      el('p', { class: 'muted', text: 'What is stored is public and cannot be removed. EthFS names are one shared list: the first to write a name keeps it for good, and a folder of your own keeps yours safe.' }))
  }

  /** @param {any} state */
  function showProgress (state) {
    const steps = /** @type {Array<{ kind: string, state: string, error: string | null }>} */ (state.steps)
    const mined = steps.filter((step) => step.state === 'mined').length
    const words = { 'awaiting-confirmation': 'Waiting for your confirmation', sending: 'Sending', stopping: 'Stopping', done: 'Done', failed: 'Stopped', cancelled: 'Cancelled', 'nothing-to-send': 'Nothing to send: the chain holds all of it already' }
    const failed = steps.find((step) => step.state === 'failed')
    const unsent = state.state === 'cancelled' && steps.every((step) => step.state === 'skipped')
    fill(progress,
      el('h2', { text: 'Upload' }),
      el('p', { id: 'upload-id', class: 'muted mono', text: `Upload ${state.id}` }),
      el('p', { id: 'upload-state', 'data-state': state.state, text: `${words[/** @type {keyof typeof words} */ (state.state)] ?? state.state}${steps.length > 0 ? `: ${mined} of ${steps.length} transactions mined` : ''}` }),
      steps.length > 0 && el('progress', { max: steps.length, value: mined, 'aria-label': 'Transactions mined' }),
      failed !== undefined && el('p', { class: 'problem', role: 'alert', text: failed.error ?? 'A transaction failed.' }),
      unsent && el('p', { class: 'problem', role: 'alert', text: CANCELLED_UNSENT }),
      state.state === 'stopping' && el('p', { id: 'upload-stopping', class: 'muted', role: 'status', text: STOPPING }),
      (state.state === 'sending' || state.state === 'awaiting-confirmation') && el('button', { id: 'upload-cancel', class: 'btn', type: 'button', text: state.state === 'sending' ? 'Stop sending' : 'Cancel', on: { click: () => { void cancel(state.id) } } }),
      el('table', { class: 'files addresses' },
        el('thead', {}, el('tr', {}, el('th', { text: 'File' }), el('th', { text: 'Address' }))),
        el('tbody', {}, state.files.map((/** @type {{ filename: string, pointer: string }} */ file) => el('tr', {}, el('td', { class: 'mono', text: visible(file.filename) }), el('td', {}, el('a', { class: 'mono', href: fileHash(file.pointer), title: addressOf(file.pointer), text: shortPointer(file.pointer) })))))),
      (state.state === 'done' || state.state === 'nothing-to-send') && el('p', {}, el('a', { class: 'btn primary', href: '#/uploads', text: 'See it in Your uploads' })))
  }

  /** @type {import('../orivon.js').Handle | null} */
  let writing = null

  async function cancel (/** @type {string} */ id) {
    try { await writing?.uploadCancel(id) } catch { /* the next status says what happened */ }
  }

  async function upload () {
    if (plan === null || !plan.ok || busy || unread !== null) return
    const current = plan
    busy = true
    send.disabled = true
    fill(progress, el('p', { class: 'muted', role: 'status', text: 'Waiting for your permission and your confirmation...' }))
    try {
      const handle = await app.ethfs.handle({ write: true })
      if (handle === null) {
        fill(progress, el('p', { class: 'problem', role: 'alert', text: 'EthFS was not allowed to store files, or nothing here can answer for it.' }))
        return
      }
      writing = handle
      const root = current.mode === 'file' ? current.prefix : `${current.prefix}/.ethfs-folder.json`
      const expected = current.files.find((file) => file.filename === root)?.pointer
      const held = await chainOf(handle).pointerOf(root)
      if (held !== null && held !== expected) {
        fill(progress, el('p', { class: 'problem', role: 'alert', text: `${root} is already kept by another file (${shortPointer(held)}). EthFS keeps a name for whoever wrote it first: choose another name.` }))
        return
      }
      const typeOf = (/** @type {import('../upload-plan.js').Pick} */ pick) => pick.type === '' ? {} : { type: pick.type }
      const started = current.mode === 'file'
        ? await handle.uploadFile(name.value.trim(), /** @type {Uint8Array} */ (picks[0]?.bytes), { ...typeOf(/** @type {any} */ (picks[0])), ...(gzip.checked ? { gzip: true } : {}) })
        : await handle.uploadFolder(current.prefix, picks.map((pick) => ({ path: pick.path, bytes: pick.bytes, ...typeOf(pick) })))
      // Only an upload the person confirmed is remembered: one turned down, or never signed, is on the chain nowhere and would be listed as lost.
      const at = Date.now()
      let kept = false
      const keep = (/** @type {any} */ state) => {
        if (kept || !confirmed(state)) return
        kept = true
        remember(app.storage, {
          id: String(started.id), at, chainId: Number(started.chainId), mode: current.mode, prefix: current.prefix,
          files: started.files.map((/** @type {{ filename: string, pointer: string }} */ file) => ({ filename: file.filename, pointer: file.pointer }))
        })
      }
      await follow(handle, started, keep)
    } catch (error) {
      const code = typeof error === 'object' && error !== null ? /** @type {any} */ (error).code : undefined
      const text = code === 'denied' ? CANCELLED_UNSENT : code === 'unavailable' ? (unsentWords(error) ?? STORING_UNAVAILABLE) : code === 'limit' ? STORING_BUSY : describeError(error)
      fill(progress, el('p', { class: 'problem', role: 'alert', text }))
    } finally {
      busy = false
      renderPlan()
    }
  }

  /**
   * Follows an upload to its end. When its progress cannot be read it says so and keeps Upload off: the series is still being sent.
   * @param {import('../orivon.js').Handle} handle @param {any} first @param {(state: any) => void} keep  hears every state read, to remember the upload once it was confirmed
   */
  async function follow (handle, first, keep) {
    const { ending, state } = await followUpload({
      first,
      status: async (id) => await handle.uploadStatus(id),
      wait: async (ms) => { await new Promise((resolve) => { setTimeout(resolve, ms) }) },
      stopped: () => stopped,
      pollMs: app.pollMs ?? POLL_MS,
      onState: (state, troubled) => {
        keep(state)
        showProgress(state)
        if (troubled) progress.append(el('p', { class: 'muted', role: 'status', text: 'Could not read the progress, trying again.' }))
      }
    })
    unread = ending === 'unknown' ? { handle, state, keep } : null
    if (unread !== null) showUnread(unread)
  }

  /** @param {{ handle: import('../orivon.js').Handle, state: any, keep: (state: any) => void }} held */
  function showUnread (held) {
    showProgress(held.state)
    progress.append(
      el('p', { id: 'upload-unread', class: 'problem', role: 'alert', text: `The progress of upload ${held.state.id} cannot be read now. Its transactions may still be going out, so Upload stays off until the page can read it again.` }),
      el('button', { id: 'upload-recheck', class: 'btn', type: 'button', text: 'Check again', on: { click: () => { void recheck() } } }))
  }

  async function recheck () {
    if (unread === null || busy) return
    const { handle, state, keep } = unread
    busy = true
    renderPlan()
    try {
      await follow(handle, state, keep)
    } finally {
      busy = false
      renderPlan()
    }
  }

  send.addEventListener('click', () => { void upload() })

  fill(root,
    el('header', { class: 'page-head' },
      el('h1', { text: 'Upload to EthFS' }),
      el('p', { class: 'lede', text: 'Keep files or a folder on Ethereum, where they can be read for as long as Ethereum exists. You see the plan and its cost first; Orivon asks you once for the whole series.' })),
    !app.inOrivon && el('p', { class: 'notice', text: 'Uploading needs Orivon: it holds your account and sends the transactions. You can look at the plan in any browser.' }),
    el('div', { class: 'panel' },
      el('div', { class: 'row pickers' },
        el('label', { class: 'btn', for: 'pick-files', text: 'Choose files' }),
        el('label', { class: 'btn', for: 'pick-folder', text: 'Choose a folder' }),
        el('span', { class: 'muted', text: `About ${SEND_LIMITS.storedFileBytes.toLocaleString('en-US')} bytes a file (more when gzip shrinks it) and ${SEND_LIMITS.callBytes.toLocaleString('en-US')} in all.` })),
      el('div', { class: 'hidden-inputs' }, files, folder),
      picked,
      el('div', { class: 'field' }, nameLabel, name),
      gzipRow),
    el('div', { class: 'panel' }, planBox, el('div', { class: 'row' }, send)),
    progress)
  gzipRow.hidden = true
  return () => { stopped = true }
}
