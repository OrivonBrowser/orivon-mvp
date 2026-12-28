// The runner page of the node: what the node last said of itself, drawn, and a button that asks it to pause or resume. It speaks to the
// node's host document only on the channel they share, since they are in one session.
const channel = new BroadcastChannel('node-runner')
const seen = { statuses: 0, last: null }
window.runnerState = () => seen

const byId = (id) => document.getElementById(id)
const gigabytes = (bytes) => `${(bytes / 1_073_741_824).toFixed(1)} GB`
const number = (value) => value.toLocaleString('en-US')

function draw (status) {
  const percent = Math.floor((status.sync.done / status.sync.total) * 100)
  const used = Math.floor((status.disk.used / status.disk.limit) * 100)
  byId('state').textContent = status.paused ? 'Paused' : 'Syncing'
  byId('sync-percent').textContent = String(percent)
  byId('sync-bar').style.width = `${percent}%`
  byId('sync-bar').setAttribute('aria-valuenow', String(percent))
  byId('sync-blocks').textContent = `${number(status.sync.done)} of ${number(status.sync.total)} blocks`
  byId('peers').textContent = String(status.peers)
  byId('disk').textContent = gigabytes(status.disk.used)
  byId('disk-bar').style.width = `${used}%`
  byId('disk-bar').setAttribute('aria-valuenow', String(used))
  byId('disk-limit').textContent = `of ${gigabytes(status.disk.limit)} it may use`
  const toggle = byId('toggle')
  toggle.disabled = false
  toggle.textContent = status.paused ? 'Resume syncing' : 'Pause syncing'
}

channel.onmessage = (event) => {
  if (event.data?.type !== 'status') return
  seen.statuses += 1
  seen.last = event.data.status
  draw(event.data.status)
}

byId('toggle').addEventListener('click', () => {
  channel.postMessage({ type: seen.last?.paused === true ? 'resume' : 'pause' })
})

channel.postMessage({ type: 'hello' })
