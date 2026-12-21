// The page of the bare-echo app. Each button does one thing with the worker the page started and writes what it saw into a
// data attribute of <body>, as JSON, which an end-to-end spec reads: the spec presses buttons and never calls `orivon` itself.
const record = (key, value) => { document.body.dataset[key] = JSON.stringify(value) }
const describe = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
const decoder = new TextDecoder()
const encoder = new TextEncoder()

let worker = null
let writer = null
let reader = null
let runs = 0

/** Writes the text of `stream` into `key` as it arrives, and `<key>Ended` when the stream has. */
async function collect (stream, key) {
  const lines = stream.getReader()
  let text = ''
  try {
    for (;;) {
      const { done, value } = await lines.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
      record(key, text)
    }
  } catch (error) {
    record(`${key}Error`, describe(error))
  }
  record(`${key}Ended`, true)
}

const actions = {
  async run () {
    for (const key of ['run', 'exit', 'closed', 'stdout', 'stdoutEnded', 'stderr', 'stderrEnded', 'echo', 'ipcEnded']) delete document.body.dataset[key]
    record('versions', orivon.bare.versions)
    runs += 1
    try {
      worker = await orivon.bare.run('echo.js', ['a', 'b'])
    } catch (error) {
      record('run', { ok: false, error: describe(error) })
      record('runsDone', runs)
      return
    }
    writer = worker.writable.getWriter()
    reader = worker.readable.getReader()
    void collect(worker.stdout, 'stdout')
    void collect(worker.stderr, 'stderr')
    worker.exit().then((exit) => { record('exit', exit) }, (error) => { record('exit', { error: describe(error) }) })
    worker.closed.then(() => { record('closed', { ok: true }) }, (error) => { record('closed', { ok: false, error: describe(error) }) })
    record('run', { ok: true })
    record('runsDone', runs)
  },

  /** A start the manifest does not list: the page asks for a file that is not one of its entries. */
  async runOther () {
    try {
      await orivon.bare.run('other.js')
      record('runOther', { ok: true })
    } catch (error) {
      record('runOther', { ok: false, error: describe(error) })
    }
  },

  /** One message to the worker, and the answer the worker's IPC connection gives. */
  async ping () {
    await writer.write(encoder.encode('ping'))
    let text = ''
    while (text.length < 'echo:ping'.length) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    record('echo', text)
  },

  /** Ends the page's side of the IPC connection, as a page that is done with the worker does, and waits for the worker's side. */
  async endIpc () {
    await writer.close()
    const { done } = await reader.read()
    record('ipcEnded', done)
  }
}

for (const [id, action] of Object.entries(actions)) {
  document.getElementById(id).addEventListener('click', () => {
    action().catch((error) => { record(`${id}Failed`, describe(error)) })
  })
}
record('ready', true)
