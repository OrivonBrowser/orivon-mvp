// The page that adds a Ledger account: it reads the first five addresses of the Ledger Ethereum account from the device, lets the person
// pick one and keeps its path, address and public key in this page's own storage. Opened as a site's page it runs in a tab's session, not
// the host's sealed one, so the host does not read what it keeps and the tab is given no device chooser: the add step belongs in the panel.
import { accountStore } from './host.js'
import { describeWord, ledgerEth } from './ledger-eth.js'
import { LedgerError, openTransport, requestLedger } from './ledger-hid.js'

const COUNT = 5
const store = accountStore(localStorage)
const connect = document.getElementById('connect')
const status = document.getElementById('status')
const list = document.getElementById('addresses')
const add = document.getElementById('add')
const added = document.getElementById('added')
let found = []

function say (text, problem = false) {
  status.textContent = text
  status.className = problem ? 'problem' : ''
}

function element (tag, className, text) {
  const made = document.createElement(tag)
  if (className !== undefined) made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

function renderAdded () {
  added.replaceChildren(...store.accounts().map((account) => element('li', undefined, `${account.label} (${account.path})`)))
}

function renderAddresses () {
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
    if (navigator.hid === undefined) throw new LedgerError('no-device')
    const device = await requestLedger(navigator.hid)
    if (device === undefined) throw new LedgerError('no-device')
    transport = await openTransport(device, navigator.hid)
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
