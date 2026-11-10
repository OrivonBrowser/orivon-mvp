import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createCallLedger } from '../call-ledger.js'
import { ledgerFile } from '../ledger-file.js'
import { NOW } from './provider-support.js'

const ENTRY = { at: NOW, caller: 'https://bisq.eth', provider: 'model-0123456789ab', model: 'small', destination: 'https://api.example.test', inputTokens: 5, outputTokens: 2, outcome: 'end' as const }
const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-ledger-file-'))

describe('the call record on disk', () => {
  it('comes back as it was written, to the next run', () => {
    const path = join(folder(), 'model-calls.json')
    createCallLedger({ now: () => NOW, storage: ledgerFile(path) }).record(ENTRY)
    expect(createCallLedger({ now: () => NOW, storage: ledgerFile(path) }).entries()).toEqual([ENTRY])
  })

  it('is readable by the person alone', () => {
    const path = join(folder(), 'model-calls.json')
    createCallLedger({ now: () => NOW, storage: ledgerFile(path) }).record(ENTRY)
    if (process.platform !== 'win32') expect(statSync(path).mode & 0o077).toBe(0)
  })

  it('holds no content: a field the entry does not have never reaches the file', () => {
    const path = join(folder(), 'model-calls.json')
    createCallLedger({ now: () => NOW, storage: ledgerFile(path) }).record({ ...ENTRY, prompt: 'what is my balance', text: 'it is 40 ETH', apiKey: 'sk-secret' } as typeof ENTRY)
    expect(readFileSync(path, 'utf8')).not.toMatch(/balance|40 ETH|sk-secret/)
  })

  it('starts empty from a file that is not one, and a file that was edited cannot add an entry the ledger would refuse', () => {
    const path = join(folder(), 'model-calls.json')
    writeFileSync(path, '{ not json')
    expect(createCallLedger({ now: () => NOW, storage: ledgerFile(path) }).entries()).toEqual([])
    writeFileSync(path, JSON.stringify({ version: 1, entries: [ENTRY, { ...ENTRY, outcome: 'invented' }, { ...ENTRY, destination: 'file:///etc/passwd' }, 7] }))
    expect(createCallLedger({ now: () => NOW, storage: ledgerFile(path) }).entries()).toEqual([ENTRY])
  })
})
