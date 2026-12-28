// The Account's setup, with no page in it: the paired devices, and the steps that add one.
//
//   list      the paired devices (name, fingerprint, first addresses), Remove, and Add a device
//   choose    which device, and what to do on it
//   scan      the camera reads its connection code
//   check     what the code says (fingerprint, an address for every key it would keep, what it adds to a device already paired), for the person to check
//             against the device's own screen, then Add
//
// A pairing code is not signed by the device, so nothing here can prove it came from the seed it names: the person is the check. What
// Add keeps is exactly what `accountStore.add` keeps, and the preview of it is that same call run on a copy of the storage.

import { firstAddresses, keyAddresses } from './account/addresses.js'
import { DEFAULT_NAME, PairingError, readPairing } from './account/pairing.js'
import { accountStore, StoreError } from './account/store.js'
import { createDecoder } from './account/ur-codec.js'
import { deviceById, isTestedName, KEYSTONE } from './devices.js'

/** What a device shows to connect. */
export const PAIRING_TYPES = Object.freeze(['crypto-hdkey', 'crypto-account', 'crypto-multi-accounts'])
export const NOT_TESTED = 'not tested by Orivon'
export const CHECK_WORDS = 'Check these addresses on your device'
const UNUSABLE = 'This code could not be used to add a device.'

/**
 * @typedef {{ kind: string, text: string, detail: string }} CameraProblem
 * @typedef {{ chain: 'ethereum' | 'bitcoin', label: string, path: string, address: string }} AddressRow
 * @typedef {{ id: string, name: string, fingerprint: string, label: string, tested: boolean, addresses: AddressRow[] }} Summary
 * @typedef {{ kind: 'new' | 'joins' | 'known', fingerprint: string, name: string, tested: boolean, label: string, skipped: number, rows: AddressRow[] }} Preview
 * @typedef {{ view: 'list' | 'add', step: 'choose' | 'scan' | 'check', device: string, accounts: Summary[], armed: string | null, status: string | null, camera: 'off' | 'starting' | 'on' | 'problem', problem: CameraProblem | null, progress: number, notice: { kind: string, text: string } | null, preview: Preview | null }} SetupState
 */

const summary = (account) => ({
  id: account.id,
  name: account.device.name,
  fingerprint: account.fingerprint,
  label: account.label,
  tested: isTestedName(account.device.name),
  addresses: firstAddresses(account.keys)
})

/** A store whose writes stay in memory: `add` on it says what the real one would do, and changes nothing. */
function previewStoreOf (storage) {
  const written = new Map()
  return accountStore({
    getItem: (key) => (written.has(key) ? written.get(key) : storage.getItem(key)),
    setItem: (key, value) => { written.set(key, value) }
  })
}

const wordsOf = (error) => (error instanceof PairingError || error instanceof StoreError ? error.message : UNUSABLE)

/** What the problem report is told of a refused code: the rule and the path it was about, in a word. A path is no secret; a key never goes here. */
const reportOf = (error) => {
  if (!(error instanceof PairingError || error instanceof StoreError)) return 'unreadable'
  return typeof error.path === 'string' ? `${error.code} at ${error.path}` : error.code
}

/**
 * @param {{ storage: { getItem: (key: string) => string | null, setItem: (key: string, value: string) => void }, makeDecoder?: typeof createDecoder, note?: (reason: string, detail: string) => void }} deps
 * `note` is the problem report's hook: it hears of a camera that did not start and of a code that was refused, with the rule and the path.
 */
export function createSetupFlow ({ storage, makeDecoder = createDecoder, note = () => {} }) {
  const store = accountStore(storage)
  const listeners = new Set()
  /** @type {SetupState} */
  let state = { view: 'list', step: 'choose', device: KEYSTONE, accounts: store.accounts().map(summary), armed: null, status: null, camera: 'off', problem: null, progress: 0, notice: null, preview: null }
  let decoder = null
  let pairing = null

  const emit = (kind) => {
    const snapshot = Object.freeze({ ...state })
    for (const listener of [...listeners]) listener(snapshot, kind)
  }
  const set = (changes, kind = 'structure') => {
    state = { ...state, ...changes }
    emit(kind)
  }
  const refreshed = () => store.accounts().map(summary)
  const startReading = () => { decoder = makeDecoder({ accept: PAIRING_TYPES }) }

  /** What adding `named` would do, from the store's own answer, as the rows the person checks. */
  function describe (named) {
    const result = previewStoreOf(storage).add(named)
    const { account } = result
    const base = { fingerprint: account.fingerprint, name: account.device.name, tested: isTestedName(account.device.name), label: account.label, skipped: named.skipped.length }
    if (result.created) return { ...base, kind: 'new', rows: keyAddresses(account.keys) }
    if (result.added.length === 0) return { ...base, kind: 'known', rows: [] }
    return { ...base, kind: 'joins', rows: keyAddresses(account.keys.filter((key) => result.added.includes(key.path))) }
  }

  /** Reads another code. */
  function scanAgain () {
    if (state.step !== 'check') return false
    pairing = null
    startReading()
    set({ step: 'scan', camera: 'starting', problem: null, progress: 0, notice: null, preview: null })
    return true
  }

  return {
    state: () => Object.freeze({ ...state }),
    subscribe (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },

    /** The list again, from storage. */
    refresh () { set({ accounts: refreshed() }) },

    /** Remove asks twice: the first press arms it. */
    armRemove (id) {
      if (!state.accounts.some((account) => account.id === id)) return false
      set({ armed: id, status: null })
      return true
    },
    disarm () { set({ armed: null }) },
    remove (id) {
      if (state.armed !== id) return false
      const label = state.accounts.find((account) => account.id === id)?.label
      const done = store.remove(id)
      set({ accounts: refreshed(), armed: null, status: done ? `Removed ${label ?? 'the device'}.` : null })
      return done
    },

    startAdding () {
      decoder = null
      pairing = null
      set({ view: 'add', step: 'choose', armed: null, status: null, camera: 'off', problem: null, progress: 0, notice: null, preview: null })
    },
    leaveAdding () {
      decoder = null
      pairing = null
      set({ view: 'list', step: 'choose', camera: 'off', problem: null, progress: 0, notice: null, preview: null, accounts: refreshed() })
    },
    chooseDevice (id) {
      if (state.view !== 'add' || state.step !== 'choose') return
      set({ device: deviceById(id).id })
    },
    /** The device shows its code: the camera starts. */
    startScan () {
      if (state.view !== 'add' || state.step !== 'choose') return false
      startReading()
      set({ step: 'scan', camera: 'starting', problem: null, progress: 0, notice: null })
      return true
    },
    /** Back a step: from the camera to the choice, from the check to the camera. */
    back () {
      if (state.view !== 'add') return false
      if (state.step === 'scan') {
        decoder = null
        set({ step: 'choose', camera: 'off', problem: null, progress: 0, notice: null })
        return true
      }
      if (state.step === 'check') return scanAgain()
      return false
    },
    /**
     * @param {SetupState['camera']} camera
     * @param {CameraProblem | null} [problem]
     */
    cameraChanged (camera, problem = null) {
      if (state.step !== 'scan' || (camera !== 'problem' && camera === state.camera)) return
      if (camera === 'problem') note(`camera-${problem?.kind ?? 'failed'}`, problem?.detail ?? '')
      set({ camera, problem: camera === 'problem' ? problem : null })
    },
    retryCamera () {
      if (state.step !== 'scan' || state.camera !== 'problem') return false
      set({ camera: 'starting', problem: null })
      return true
    },

    /** One QR text the camera read. */
    scanned (text) {
      if (state.step !== 'scan' || decoder === null || typeof text !== 'string') return
      const heard = decoder.receive(text)
      if (heard.error !== undefined) {
        if (state.notice?.text !== heard.error.message) set({ notice: { kind: heard.error.code, text: heard.error.message } })
        return
      }
      if (heard.ignored === true) return
      if (!heard.complete) {
        if (state.notice !== null) set({ notice: null })
        if (heard.progress !== state.progress) set({ progress: heard.progress }, 'progress')
        return
      }
      try {
        const code = readPairing({ type: heard.type, cbor: heard.cbor })
        // A code with no name for its device is called what the person said it is.
        const named = { ...code, device: { ...code.device, name: code.device.name === DEFAULT_NAME ? deviceById(state.device).name : code.device.name } }
        const preview = describe(named)
        pairing = named
        decoder = null
        set({ step: 'check', camera: 'off', problem: null, progress: 1, notice: null, preview })
      } catch (error) {
        // The code was whole but is not one to keep: say why, and read the next one.
        note('pairing-refused', reportOf(error))
        startReading()
        set({ progress: 0, notice: { kind: 'refused', text: wordsOf(error) } })
      }
    },

    scanAgain,

    /** Keeps the device the person checked. */
    add () {
      if (state.step !== 'check' || pairing === null || state.preview === null || state.preview.kind === 'known') return false
      let result
      try {
        result = store.add(pairing)
      } catch (error) {
        note('pairing-refused', reportOf(error))
        set({ notice: { kind: 'refused', text: wordsOf(error) } })
        return false
      }
      const words = result.created ? `Added ${result.account.label}.` : `Added ${String(result.added.length)} ${result.added.length === 1 ? 'key' : 'keys'} to ${result.account.label}.`
      decoder = null
      pairing = null
      set({ view: 'list', step: 'choose', accounts: refreshed(), status: words, camera: 'off', problem: null, progress: 0, notice: null, preview: null })
      return true
    }
  }
}
