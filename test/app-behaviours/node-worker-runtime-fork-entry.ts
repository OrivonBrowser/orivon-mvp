// The app's /fork.js for ./node-worker-runtime-entry.ts: it answers each message with what it got.
process.on('message', (message: unknown) => { process.send?.({ echoed: message }) })
