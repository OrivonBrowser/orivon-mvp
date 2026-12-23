// The app's /script.js for ./node-processes-entry.ts, run as `node /script.js <word> <exit code>`.

const [word, code] = process.argv.slice(2)
process.stdout.write(`script ${String(word)}\n`)
process.exitCode = Number(code ?? 0)
