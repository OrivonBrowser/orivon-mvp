// The Account's setup page, as a skeleton made once and filled in afterwards (the camera's `<video>` must stay where it is). What a
// spec can wait on:
//
//   #setup[data-view]  list | add;   [data-step]  choose | scan | check;   [data-camera]  off | starting | on | problem
//   #paired > li[data-account]   one paired device: .name, .tag (not tested by Orivon), .fingerprint, .address rows, .remove
//   #device-steps   what to do on the chosen device;   [name=device] radios, value = the device's id
//   #progress[data-progress]   the share of the code read;   #notice[data-kind]   why a code was not taken
//   #check   the addresses to check (#check-rows .address) and the buttons #add and #scan-again;   #status   what the last Add or Remove did
//   buttons: #add-device  #scan-start  #cancel-add  #back  #retry-camera  #add  #scan-again

import { el, fill, setText } from './dom.js'
import { DEVICES, deviceById } from './devices.js'
import { createRing } from './ring.js'
import { CHECK_WORDS, NOT_TESTED } from './setup-model.js'

const CHECK_HELP = 'The code is not signed by the device, so you are the check: each address must be the one your device shows for the same account.'

const setShown = (node, on) => {
  if (on) node.removeAttribute('hidden')
  else node.setAttribute('hidden', '')
}

const addressRows = (rows) => rows.map((row) => el('li', { class: 'row-address' }, el('span', { class: 'label', text: row.label }), el('span', { class: 'address', text: row.address })))

/**
 * @param {{ root: HTMLElement, flow: ReturnType<typeof import('./setup-model.js').createSetupFlow>, scanner: ReturnType<typeof import('./scanner.js').createScanner> }} deps
 */
export function mountSetup ({ root, flow, scanner }) {
  const button = (id, text, onClick, extra = '') => el('button', { id, type: 'button', class: `btn${extra}`, text, on: { click: onClick } })
  const ring = createRing()
  const status = el('p', { id: 'status', role: 'status', class: 'dim' })
  const paired = el('ul', { id: 'paired', class: 'cards' })
  const none = el('p', { id: 'none', class: 'dim', text: 'No device is paired yet.' })
  const addDevice = button('add-device', 'Add a device', () => { flow.startAdding() }, ' primary')
  const list = el('section', { id: 'list-view' }, el('h2', { text: 'Paired devices' }), status, paired, none, addDevice)

  const choices = DEVICES.map((device) => {
    const input = el('input', { type: 'radio', name: 'device', value: device.id, on: { change: () => { flow.chooseDevice(device.id) } } })
    return { input, node: el('label', { class: 'choice' }, input, el('span', { text: device.tested ? device.name : `${device.name} (${NOT_TESTED})` })) }
  })
  const steps = el('ol', { id: 'device-steps' })
  const untested = el('p', { id: 'untested', class: 'dim', text: 'Orivon has not tested this device. It speaks the same QR language, so it is accepted; check its addresses with care.' })
  const choose = el('div', { id: 'choose' }, el('fieldset', { class: 'choices' }, el('legend', { text: 'Which device?' }), choices.map((choice) => choice.node)), steps, untested,
    el('div', { class: 'row' }, button('scan-start', 'Scan its code', () => { flow.startScan() }, ' primary'), button('cancel-add', 'Cancel', () => { flow.leaveAdding() })))

  const notice = el('p', { id: 'notice', role: 'status', class: 'problem' })
  const retry = button('retry-camera', 'Try the camera again', () => { flow.retryCamera() })
  const scan = el('div', { id: 'scan', class: 'stage' }, el('div', { id: 'camera-box', class: 'media' }, scanner.video),
    el('div', { class: 'side' }, el('p', { text: 'Show the device\'s connection code to your camera.' }), ring.node, notice, el('div', { class: 'row' }, button('back', 'Back', () => { flow.back() }), retry)))

  const checkTitle = el('h3', { text: CHECK_WORDS })
  const checkWho = el('p', { id: 'check-who' })
  const checkRows = el('ul', { id: 'check-rows', class: 'cards' })
  const checkNote = el('p', { id: 'check-note', class: 'dim' })
  const checkSkipped = el('p', { id: 'check-skipped', class: 'dim' })
  const addButton = button('add', 'Add', () => { flow.add() }, ' primary')
  const checkNotice = el('p', { id: 'check-notice', role: 'status', class: 'problem' })
  const check = el('div', { id: 'check' }, checkTitle, checkWho, checkRows, checkNote, checkSkipped, el('p', { class: 'dim', text: CHECK_HELP }), checkNotice,
    el('div', { class: 'row' }, addButton, button('scan-again', 'Scan again', () => { flow.scanAgain() }), button('cancel-check', 'Cancel', () => { flow.leaveAdding() })))

  const add = el('section', { id: 'add-view' }, el('h2', { text: 'Add a device' }), choose, scan, check)
  root.replaceChildren(list, add)

  function renderList (state) {
    fill(paired, state.accounts.map((account) => el('li', { class: 'card', 'data-account': account.id },
      el('div', { class: 'head' }, el('strong', { class: 'name', text: account.name }), account.tested ? null : el('span', { class: 'tag', text: NOT_TESTED }), el('span', { class: 'fingerprint dim', text: account.fingerprint })),
      el('ul', { class: 'addresses' }, addressRows(account.addresses)),
      state.armed === account.id
        ? el('div', { class: 'row' }, button(`remove-${account.id}`, 'Remove it', () => { flow.remove(account.id) }, ' danger remove'), button(`keep-${account.id}`, 'Keep it', () => { flow.disarm() }))
        : button(`remove-${account.id}`, 'Remove', () => { flow.armRemove(account.id) }, ' small remove'))))
    setShown(none, state.accounts.length === 0)
    setText(status, state.status ?? '')
    setShown(status, state.status !== null)
  }

  function renderCheck (preview) {
    if (preview === null) return
    setText(checkWho, `${preview.name}, fingerprint ${preview.fingerprint}${preview.tested ? '' : ` (${NOT_TESTED})`}`)
    fill(checkRows, addressRows(preview.rows))
    setText(checkNote, {
      new: '',
      joins: `This device is already paired as ${preview.label}. Adding this code gives it these keys too:`,
      known: `${preview.label} is already paired with every key in this code. There is nothing new to add.`
    }[preview.kind])
    setText(checkSkipped, preview.skipped === 0 ? '' : `${String(preview.skipped)} ${preview.skipped === 1 ? 'key' : 'keys'} in the code, of other coins, ${preview.skipped === 1 ? 'is' : 'are'} not used.`)
    setShown(addButton, preview.kind !== 'known')
  }

  function update (state) {
    const adding = state.view === 'add'
    root.setAttribute('data-view', state.view)
    root.setAttribute('data-step', adding ? state.step : 'choose')
    root.setAttribute('data-camera', state.camera)
    setShown(list, !adding)
    setShown(add, adding)
    if (!adding) renderList(state)
    setShown(choose, adding && state.step === 'choose')
    setShown(scan, adding && state.step === 'scan')
    setShown(check, adding && state.step === 'check')
    for (const choice of choices) choice.input.checked = choice.input.getAttribute('value') === state.device
    const device = deviceById(state.device)
    fill(steps, device.steps.map((words) => el('li', { text: words })))
    setShown(untested, !device.tested)
    setShown(scanner.video, state.camera !== 'problem')
    setShown(ring.node, state.camera !== 'problem')
    setShown(retry, state.camera === 'problem')
    ring.set(state.progress)
    const words = state.problem === null ? state.notice : { kind: state.problem.kind, text: state.problem.text }
    const where = state.step === 'check' ? checkNotice : notice
    for (const place of [notice, checkNotice]) {
      const here = place === where && words !== null
      setShown(place, here)
      place.setAttribute('data-kind', here ? words.kind : '')
      setText(place, here ? words.text : '')
    }
    renderCheck(state.preview)
    if (adding && state.step === 'scan' && state.camera === 'starting') void scanner.start()
    else if (!adding || state.step !== 'scan') scanner.stop()
  }

  flow.subscribe((state, kind) => {
    if (kind === 'progress') ring.set(state.progress)
    else update(state)
  })
  update(flow.state())
  return { update }
}
