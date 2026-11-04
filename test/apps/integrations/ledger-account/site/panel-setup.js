// The panel opened to set the Account up, with no request to sign: it reads the first five addresses of the Ledger Ethereum account from the
// device, lets the person pick one and keeps its path, address and public key in the storage the host reads. The panel runs in the host's
// own session, so that storage is the host's and a device the person connects here is the one the host is given.
import { accountStore } from './host.js'
import { describeWord, ledgerEth } from './ledger-eth.js'
import { LedgerError, openTransport, requestLedger } from './ledger-hid.js'

const COUNT = 5

function element (tag, className, text) {
  const made = document.createElement(tag)
  if (className !== undefined) made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

/** Wires the setup page in `root`. `hid` is read when Connect Ledger is pressed, so the device chooser it reaches is the browser's at that moment. */
export function runSetup (root, { storage = localStorage, hid = () => navigator.hid } = {}) {
  const store = accountStore(storage)
  const connect = root.querySelector('#setup-connect')
  const status = root.querySelector('#setup-status')
  const list = root.querySelector('#addresses')
  const add = root.querySelector('#add')
  const added = root.querySelector('#added')
  let found = []

  const say = (text, problem = false) => {
    status.textContent = text
    status.className = problem ? 'problem' : ''
  }

  const renderAdded = () => {
    added.replaceChildren(...store.accounts().map((account) => element('li', undefined, `${account.label} (${account.path})`)))
  }

  const renderAddresses = () => {
    const have = new Set(store.accounts().map((account) => account.path))
    list.replaceChildren(list.querySelector('legend'), ...found.map((item, at) => {
      const radio = element('input')
      radio.type = 'radio'
      radio.name = 'address'
      radio.value = String(at)
      radio.disabled = have.has(item.path)
      radio.addEventListener('change', () => { add.disabled = false })
      const label = element('label')
      label.append(radio, element('span', 'address', item.address), element('span', 'path', have.has(item.path) ? `${item.path} (added)` : item.path))
      return label
    }))
    list.hidden = false
    add.disabled = true
  }

  connect.addEventListener('click', async () => {
    say('Reading your Ledger...')
    let transport
    try {
      const api = hid()
      if (api === undefined) throw new LedgerError('no-device')
      const device = await requestLedger(api)
      if (device === undefined) throw new LedgerError('no-device')
      transport = await openTransport(device, api)
      const ledger = ledgerEth(transport)
      found = []
      for (let index = 0; index < COUNT; index++) {
        const path = `m/44'/60'/0'/0/${String(index)}`
        found.push({ path, ...await ledger.getAddress(path) })
      }
      renderAddresses()
      say('Pick the address to add.')
    } catch (error) {
      say(describeWord(error instanceof LedgerError ? error.word : 'device'), true)
    } finally {
      await transport?.close()
    }
  })

  add.addEventListener('click', () => {
    const picked = list.querySelector('input:checked')
    const item = picked === null ? undefined : found[Number(picked.value)]
    if (item === undefined) return
    const account = store.add(item)
    say(`Added ${account.label}.`)
    renderAddresses()
    renderAdded()
  })

  renderAdded()
}
