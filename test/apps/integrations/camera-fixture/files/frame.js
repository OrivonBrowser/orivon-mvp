// A frame inside the panel: it asks for the camera and tells the panel what it was given.
navigator.mediaDevices.getUserMedia({ video: true }).then(
  (stream) => { parent.postMessage({ frame: `tracks:${stream.getTracks().length}` }, location.origin) },
  (error) => { parent.postMessage({ frame: `ERR:${error && error.name}` }, location.origin) }
)
