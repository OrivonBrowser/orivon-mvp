// The hidden host of the fixture Account. It shares a session with the panel, so a message the panel puts on the channel reaches it,
// and a value it keeps in storage is the panel's to read.
const CHANNEL = 'panel-fixture'
const state = { heard: [] }
window.hostState = () => state
localStorage.setItem('host-wrote', 'yes')

const channel = new BroadcastChannel(CHANNEL)
channel.onmessage = (event) => {
  const type = event.data?.type
  if (typeof type !== 'string') return
  state.heard.push(type)
  if (type === 'hello') channel.postMessage({ type: 'hello-ack' })
}
