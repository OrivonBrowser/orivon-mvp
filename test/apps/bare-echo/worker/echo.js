// The worker the bare-echo app starts: JavaScript only, so no add-on is built for it. It prints its arguments as JSON on
// standard output, answers every chunk of its IPC connection with "echo:" and the chunk, and ends when the connection does.
console.log(JSON.stringify(Bare.argv.slice(2)))

Bare.IPC.on('data', (chunk) => {
  Bare.IPC.write(Buffer.concat([Buffer.from('echo:'), chunk]))
})
Bare.IPC.on('end', () => {
  Bare.IPC.end()
})
