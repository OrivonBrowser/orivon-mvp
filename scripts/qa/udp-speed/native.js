// The worker of the Bare worker's spec under a native Bare, beside no page: what it would tell the page it prints.
Bare.IPC = { write: (text) => { console.log(text.trimEnd()) }, on: () => {} }
require('./worker.js')
