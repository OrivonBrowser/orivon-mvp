// The hidden host of the fixture Account. A spec calls this from main, as the Account's own code would ask for the camera. The host has no
// panel and shows nothing, so it must be refused.
window.hostCamera = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true })
    const kinds = stream.getTracks().map((track) => track.kind).join(',')
    stream.getTracks().forEach((track) => { track.stop() })
    return `tracks:${kinds}`
  } catch (error) {
    return `ERR:${error && error.name}`
  }
}
