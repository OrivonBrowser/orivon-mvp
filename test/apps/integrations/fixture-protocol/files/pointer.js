// A name of the fixture protocol that points at content which can change, when `PROTOCOL_CONFIG.pointer` names a source (`pointer-source.mjs`): the page asks the source which update the name points at now and
// for its files, checks the files against the content name the update gives, and keeps the newest update it followed in its own IndexedDB, for each space the browser opens a name in (`partition`).
// A name visited before opens at once from the copy kept for its space, read back and checked again, whatever the source answers; one look for a newer update runs behind it, and a newer update it finds
// is kept for the next mount while the mount in hand goes on reading the update it opened with (its answers say `newer` once the look has found one). The highest index followed in a space is its floor: an
// update the source gives below it is never taken, so a name is never read older than it has been in that space. A name with nothing kept waits for the source. Without a source this file defines nothing.
const settings = window.PROTOCOL_CONFIG.pointer

if (settings !== undefined) {
  const encoder = new TextEncoder()
  const failure = (problem, detail) => Object.assign(new Error(detail), { problem, detail })
  const hex = (buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('')

  /** The name an update's files go by, which the source computes the same way. */
  const contentNameOf = async (files) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))))))

  const database = new Promise((resolve, reject) => {
    const opening = indexedDB.open('pointer-kept', 1)
    opening.onupgradeneeded = () => { opening.result.createObjectStore('rows') }
    opening.onsuccess = () => { resolve(opening.result) }
    opening.onerror = () => { reject(opening.error) }
  })
  const rows = async (mode, work) => {
    const opened = await database
    return await new Promise((resolve, reject) => {
      const transaction = opened.transaction('rows', mode)
      const request = work(transaction.objectStore('rows'))
      transaction.oncomplete = () => { resolve(request.result) }
      transaction.onerror = () => { reject(transaction.error) }
    })
  }
  const keyOf = (partition, name) => JSON.stringify([partition, name])
  const floorKeyOf = (partition, name) => `floor:${keyOf(partition, name)}`

  const ask = async (path) => {
    const answer = await fetch(`${settings.source}${path}`, { cache: 'no-store' })
    if (answer.status === 404) return null
    if (!answer.ok) throw failure('unavailable', `The source answered ${String(answer.status)}.`)
    return await answer.json()
  }

  /** The update kept for this space, read back and checked again: a copy that fails its check is deleted, as with none. */
  async function keptCopy (partition, name) {
    const row = await rows('readonly', (store) => store.get(keyOf(partition, name)))
    if (row === undefined) return undefined
    if (await contentNameOf(row.files) === row.root) return row
    await rows('readwrite', (store) => store.delete(keyOf(partition, name)))
    return undefined
  }

  /** Asks the source for the newest update of the name and keeps it unless it is older than the space has followed: `none`, `older`, or the row kept. */
  async function followNewest (partition, name) {
    const pointer = await ask(`/pointer/${encodeURIComponent(name)}`)
    if (pointer === null) return { kind: 'none' }
    const floor = await rows('readonly', (store) => store.get(floorKeyOf(partition, name))) ?? -1
    if (pointer.index < floor) return { kind: 'older' }
    const content = await ask(`/content/${pointer.root}`)
    if (content === null) throw failure('unavailable', 'The source does not hold the files of the update it named.')
    if (await contentNameOf(content.files) !== pointer.root) throw failure('unverifiable', 'The files the source gave are not the update it named.')
    const row = { index: pointer.index, root: pointer.root, files: content.files }
    await rows('readwrite', (store) => { store.put(row, keyOf(partition, name)); return store.put(pointer.index, floorKeyOf(partition, name)) })
    return { kind: 'found', row }
  }

  /** At most one look runs for a name in a space. */
  const looking = new Map()
  function look (partition, name) {
    const key = keyOf(partition, name)
    if (!looking.has(key)) looking.set(key, followNewest(partition, name).finally(() => { looking.delete(key) }))
    return looking.get(key)
  }

  const typeOf = (path) => path.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8'
  const pagesOf = (files) => Object.fromEntries(Object.entries(files).map(([path, body]) => [path === 'index.html' ? 'index' : path, { status: 200, type: typeOf(path), body }]))
  const versionOf = (index) => `update-${String(index)}`

  window.POINTER = {
    /** What a mount of the name reads: its pages, the version they are, and the state its answers read `newer` from; or the problem and its words. */
    open: async (name, partition) => {
      try {
        const kept = await keptCopy(partition, name)
        if (kept !== undefined) {
          const state = { newer: false }
          look(partition, name).then((found) => { if (found.kind === 'found' && found.row.index > kept.index) state.newer = true }, () => {})
          return { pages: pagesOf(kept.files), version: versionOf(kept.index), state }
        }
        const followed = await followNewest(partition, name)
        if (followed.kind === 'none') return { problem: 'not-found', detail: `The source points ${name} at nothing.` }
        if (followed.kind === 'older') return { problem: 'unavailable', detail: 'The source holds only updates older than the one this space followed.' }
        return { pages: pagesOf(followed.row.files), version: versionOf(followed.row.index), state: { newer: false } }
      } catch (error) {
        return { problem: error.problem ?? 'unavailable', detail: error.detail ?? 'The source could not be asked.' }
      }
    },
    /** What the page has kept: for each row, the space it is kept for, the name, the update's index and its content name. */
    kept: async () => {
      const opened = await database
      const keys = await new Promise((resolve, reject) => { const request = opened.transaction('rows').objectStore('rows').getAllKeys(); request.onsuccess = () => { resolve(request.result) }; request.onerror = () => { reject(request.error) } })
      const found = []
      for (const key of keys.filter((candidate) => !candidate.startsWith('floor:'))) {
        const row = await rows('readonly', (store) => store.get(key))
        const [partition, name] = JSON.parse(key)
        found.push({ partition, name, index: row.index, root: row.root })
      }
      return found
    },
    /** Makes the copy kept for the name in a space no longer match the content name it carries, as a disk that gave back other bytes does. */
    spoil: async (partition, name) => {
      const row = await rows('readonly', (store) => store.get(keyOf(partition, name)))
      await rows('readwrite', (store) => store.put({ ...row, files: { ...row.files, 'data.txt': 'spoiled' } }, keyOf(partition, name)))
    }
  }
}
