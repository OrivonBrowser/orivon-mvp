// The worker of e2e-app-bare-worker.test.ts. It runs under Bare inside the page's WebAssembly host; argv[2] picks what it does.
const [mode, ...rest] = Bare.argv.slice(2)
const say = (value) => Bare.IPC.write(JSON.stringify(value) + '\n')

function onLines (handle) {
  let held = ''
  Bare.IPC.on('data', (data) => {
    held += data.toString()
    let at
    while ((at = held.indexOf('\n')) >= 0) {
      const line = held.slice(0, at)
      held = held.slice(at + 1)
      handle(JSON.parse(line))
    }
  })
}

const modes = {
  // The first chunk is answered with what the worker was started with; every later one is sent back as it came.
  echo () {
    let first = true
    Bare.IPC.on('data', (data) => {
      if (!first) return Bare.IPC.write(data)
      first = false
      say({ argv: Bare.argv.slice(2), got: data.toString() })
    })
    Bare.IPC.on('end', () => Bare.exit(7))
  },

  idle () {
    setInterval(() => {}, 1000)
    Bare.IPC.on('data', () => {})
    say({ ready: true })
  },

  fs () {
    const fs = require('bare-fs')
    onLines(() => {
      fs.writeFileSync('from-worker.txt', 'written by the worker')
      say({ read: fs.readFileSync('from-page.txt', 'utf8') })
    })
    say({ ready: true })
  },

  // A rename over a file that is there, then a database, which renames as it opens: each says what went wrong instead.
  store () {
    const fs = require('bare-fs')
    const RocksDB = require('rocksdb-native')
    onLines(async () => {
      try {
        fs.writeFileSync('over', 'before')
        fs.writeFileSync('new', 'after')
        fs.renameSync('new', 'over')
        const renamed = fs.readFileSync('over', 'utf8')
        const db = new RocksDB('store')
        await db.ready()
        // `close` waits for every batch that was not destroyed.
        const write = db.write({ autoDestroy: true })
        write.put('key', 'value')
        await write.flush()
        const read = db.read({ autoDestroy: true })
        const got = read.get('key')
        read.flush()
        const value = (await got).toString()
        await db.close()
        say({ renamed, there: fs.existsSync('new'), value })
      } catch (error) {
        say({ error: error.message, code: error.code })
      }
    })
    say({ ready: true })
  },

  files () {
    const fs = require('bare-fs')
    const total = Number(rest[0])
    onLines(async () => {
      const started = Date.now()
      fs.mkdirSync('many', { recursive: true })
      let next = 0
      const writer = async () => {
        while (next < total) {
          const at = next++
          await fs.promises.writeFile('many/' + at + '.txt', 'file ' + at)
        }
      }
      await Promise.all(Array.from({ length: 4 }, writer))
      say({ written: fs.readdirSync('many').length, ms: Date.now() - started })
    })
    say({ ready: true })
  },

  // udx <server|client> <own port> <other port> <bytes> [bind address]: the client sends `bytes` of a known pattern, the server checks them.
  udx () {
    const [side, own, other, size] = [rest[0], Number(rest[1]), Number(rest[2]), Number(rest[3])]
    try {
      const UDX = require('udx-native')
      const udx = new UDX()
      const socket = udx.createSocket()
      socket.bind(own, rest[4] ?? '127.0.0.1')
      const stream = udx.createStream(side === 'server' ? 1 : 2)
      stream.connect(socket, side === 'server' ? 2 : 1, other, '127.0.0.1')
      const failed = (error) => say({ error: error.message, code: error.code })
      stream.on('error', failed)
      // One buffer of the pattern, so that neither side spends the transfer in a loop of the engine's own over every byte.
      const known = Buffer.alloc(65536 + 251)
      for (let i = 0; i < known.length; i++) known[i] = i % 251
      const at = (offset, length) => known.subarray(offset % 251, (offset % 251) + length)
      if (side === 'server') {
        let received = 0
        let bad = 0
        let started = 0
        stream.on('data', (data) => {
          if (started === 0) started = Date.now()
          if (data.length > 65536 || !data.equals(at(received, data.length))) bad++
          received += data.length
          if (received >= size) say({ received, bad, ms: Date.now() - started })
        })
        say({ listening: true })
      } else {
        let sent = 0
        const chunk = () => {
          while (sent < size) {
            const piece = at(sent, Math.min(65536, size - sent))
            sent += piece.length
            if (!stream.write(piece)) return stream.once('drain', chunk)
          }
          say({ sent })
        }
        chunk()
      }
    } catch (error) {
      say({ error: error.message, code: error.code })
    }
    Bare.IPC.on('data', () => {})
    Bare.IPC.on('end', () => Bare.exit(0))
  }
}

modes[mode]()
