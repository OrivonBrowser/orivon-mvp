// The signed list the Windows setup program reads, and what that program was built with. The program's bytes never
// change once released, so the words of the list, its addresses and its keys are frozen here.
// test:changed reads packaging/windows-setup/ build/
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SETUP_LIST_NAME, SETUP_PROGRAM_NAME, SETUP_RELEASE_TAG, serialOf, setupListBody, signSetupList, verifiedSetupList, windowsPackage } from '../setup-list.mjs'

const pair = (): { pem: string, privatePem: string } => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return { pem: publicKey.export({ type: 'spki', format: 'pem' }).toString(), privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
}

const SAMPLE = { name: 'Orivon-Setup-1.2.3-x64.exe', size: 123456789, sha256: 'ab'.repeat(32) }

const PROGRAM = join(process.cwd(), 'packaging', 'windows-setup', SETUP_PROGRAM_NAME)
const source = (name: string): string => readFileSync(join(process.cwd(), 'packaging', 'windows-setup', 'src', name), 'utf8')

describe('the words of the setup list', () => {
  it('are these for a release, and can never change', () => {
    expect(setupListBody('1.2.3', SAMPLE, 'OrivonBrowser/orivon-mvp')).toBe([
      'version 1.2.3',
      'serial 100200300',
      'otherwise Orivon needs a 64-bit Windows: Windows 10 from version 1809, or Windows 11.',
      'page https://www.orivonstack.com/',
      'smart-app-control https://apps.microsoft.com/detail/9MXV3FNMFBP4',
      `package Orivon-Setup-1.2.3-x64.exe 123456789 ${'ab'.repeat(32)}`,
      'for x64 17763',
      'for arm64 22000',
      'from https://latest.orivon.eth.limo/Orivon-Setup-1.2.3-x64.exe',
      'from https://github.com/OrivonBrowser/orivon-mvp/releases/download/v1.2.3/Orivon-Setup-1.2.3-x64.exe',
      ''
    ].join('\n'))
    expect(windowsPackage('1.2.3')).toBe(SAMPLE.name)
  })

  it('carry a number that rises with the version, and fits the program', () => {
    const rising = ['0.2.9', '0.2.10', '0.3.0', '1.0.0', '1.0.1', '999.999.999'].map((version) => serialOf(version))
    expect([...rising].sort((a, b) => a - b)).toEqual(rising)
    expect(serialOf('0.2.9', 1)).toBeGreaterThan(serialOf('0.2.9'))
    expect(serialOf('0.2.9', 99)).toBeLessThan(serialOf('0.2.10'))
    expect(String(serialOf('999.999.999', 99)).length).toBeLessThanOrEqual(15)
    expect(() => serialOf('1.2.3-beta')).toThrow()
    expect(() => serialOf('1.2.1000')).toThrow()
  })
})

describe('the signature of the setup list', () => {
  const key = pair()
  const body = setupListBody('1.2.3', SAMPLE, 'OrivonBrowser/orivon-mvp')
  const signed = signSetupList(body, key.privatePem)

  it('round trips, under either of two keys', () => {
    expect(signed).toMatch(/^orivon-setup\/1 [0-9a-f]{128}\n/)
    expect(verifiedSetupList(signed, [pair().pem, key.pem])).toBe(body)
  })

  it('does not hold once a byte changes', () => {
    expect(verifiedSetupList(signed.replace('123456789', '123456788'), [key.pem])).toBeNull()
    expect(verifiedSetupList(`${signed}\n`, [key.pem])).toBeNull()
    expect(verifiedSetupList(signed.replace('orivon-setup/1', 'orivon-setup/2'), [key.pem])).toBeNull()
  })

  it('is not a stranger\'s', () => {
    expect(verifiedSetupList(signSetupList(body, pair().privatePem), [key.pem])).toBeNull()
    expect(verifiedSetupList(body, [key.pem])).toBeNull()
  })
})

describe('the program\'s source', () => {
  it('asks these four addresses, in this order', () => {
    const block = /LISTS\[\] = \{([\s\S]*?)\};/.exec(source('main.c'))?.[1] ?? ''
    expect([...block.matchAll(/"([^"]+)"/g)].map((match) => match[1])).toEqual([
      `https://latest.orivon.eth.limo/${SETUP_LIST_NAME}`,
      `https://github.com/OrivonBrowser/orivon-mvp/releases/latest/download/${SETUP_LIST_NAME}`,
      `https://github.com/OrivonBrowser/orivon-mvp/releases/download/${SETUP_RELEASE_TAG}/${SETUP_LIST_NAME}`,
      `https://orivonstack.com/${SETUP_LIST_NAME}`
    ])
  })

  it('believes the two keys of build/, in keys.h as in the .pub.pem files', () => {
    const block = /TRUSTED_KEYS\[2\]\[32\] = \{([\s\S]*?)\n\};/.exec(source('keys.h'))?.[1] ?? ''
    const bytes = [...block.matchAll(/0x([0-9a-f]{2})/g)].map((match) => match[1]).join('')
    const pem = (name: string): string => createPublicKey(readFileSync(join(process.cwd(), 'build', name))).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex')
    expect(bytes).toBe(pem('update-signing-key.pub.pem') + pem('spare-signing-key.pub.pem'))
  })
})

describe('the committed program', () => {
  it.skipIf(!existsSync(PROGRAM))(`${SETUP_PROGRAM_NAME} is the file its .sha256 names (skipped until it is committed)`, () => {
    const [hash, name] = readFileSync(`${PROGRAM}.sha256`, 'utf8').trim().split(/\s+\*?/)
    expect(name).toBe(SETUP_PROGRAM_NAME)
    expect(createHash('sha256').update(readFileSync(PROGRAM)).digest('hex')).toBe(hash)
  })
})
