// The fixture Account's panel: one button for each question a panel may be asked. What each settled to is kept in `window.__r`, and the
// stream the camera request was given in `window.__stream`, for a spec to read.
window.__r = { cam: null, camMic: null, mic: null, screen: null, frame: null }
window.__stream = null

const report = (key, text) => {
  window.__r[key] = text
  document.getElementById('status').textContent = `${key}: ${text}`
}
const ask = async (key, constraints) => {
  window.__r[key] = 'pending'
  try {
    const stream = await navigator.mediaDevices.getUserMedia(constraints)
    window.__stream = stream
    report(key, `tracks:${stream.getTracks().map((track) => `${track.kind}:${track.readyState}`).join(',')}`)
  } catch (error) {
    report(key, `ERR:${error && error.name}`)
  }
}

document.getElementById('cam').addEventListener('click', () => { void ask('cam', { video: true }) })
document.getElementById('cam-mic').addEventListener('click', () => { void ask('camMic', { video: true, audio: true }) })
document.getElementById('mic').addEventListener('click', () => { void ask('mic', { audio: true }) })
document.getElementById('screen').addEventListener('click', async () => {
  window.__r.screen = 'pending'
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true })
    report('screen', `tracks:${stream.getTracks().length}`)
  } catch (error) {
    report('screen', `ERR:${error && error.name}`)
  }
})

// A frame inside the panel asks for the camera itself and tells its parent what it got.
window.addEventListener('message', (event) => {
  if (event.origin === location.origin && event.data && typeof event.data.frame === 'string') report('frame', event.data.frame)
})
document.getElementById('frame').addEventListener('click', () => {
  window.__r.frame = 'pending'
  const frame = document.createElement('iframe')
  frame.src = '/frame.html'
  frame.setAttribute('allow', 'camera')
  document.body.append(frame)
})
