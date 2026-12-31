// The app's /fork.js for ./node-processes-entry.ts: a module a Node program would fork, told what to do by its first argument.

const [mode, extra] = process.argv.slice(2)

if (mode === 'answer') {
  process.send?.(42)
} else if (mode === 'ipc') {
  process.on('message', (value: unknown) => { process.send?.({ echoed: value, types: Object.entries(value as object).map(([key, item]) => `${key}:${typeof item}`) }) })
  process.on('disconnect', () => { process.exitCode = 4 })
  process.send?.({ args: process.argv.slice(2), greeting: process.env.GREETING, connected: process.connected })
} else if (mode === 'advanced') {
  process.on('message', (value: unknown) => {
    const got = value as { when: unknown, table: unknown }
    process.send?.({ when: got.when instanceof Date, table: got.table instanceof Map })
  })
  process.send?.('ready')
} else if (mode === 'silent') {
  console.log('to stdout')
  process.stderr.write('to stderr\n')
  process.exit(Number(extra))
} else if (mode === 'term') {
  process.on('SIGTERM', () => {
    process.stdout.write('asked to stop\n')
    process.exit(9)
  })
  process.on('message', () => {})
  process.send?.('ready')
} else if (mode === 'hang') {
  setInterval(() => {}, 1000)
  process.send?.('ready')
} else if (mode === 'throw') {
  throw new Error('the child failed on purpose')
}
