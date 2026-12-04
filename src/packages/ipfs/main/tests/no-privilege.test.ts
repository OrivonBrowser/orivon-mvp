// test:changed reads src/protocols/verifier-host/ src/main/verifier/ src/main/standards/ src/main/integrations/ src/broker/ src/main/announce/ src/main/preview/
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ROOT, sourcesUnder } from '../../../tests/privilege-scan.js'

/**
 * What serves a page, runs a node, judges a source or answers a call: none of it may name the row the IPFS package ships, its packet or its folder. The browser reads the
 * node the package's declaration lists as it reads any installed node (`src/main/verifier/page-node.ts`), so a file of these folders that named the package would be a
 * privilege the installed integration of the same type lacks. The one line that may is the import of the package's door where the standards install.
 */
const FOLDERS = ['src/protocols/verifier-host', 'src/main/verifier', 'src/main/standards', 'src/main/integrations', 'src/broker', 'src/main/announce', 'src/main/preview']
const NAMES_THE_PACKAGE = /builtin:ipfs-node|\bIPFS_NODE_ID\b|\bIPFS_PACKET\b|packages\/ipfs\b|ipfs\.orivon\.eth/
const THE_DOOR = /^\s*import\b.*packages\/ipfs\/main\/index\.js/
const COMMENT = /^\s*(?:\/\/|\/?\*)/

describe('the IPFS package holds no privilege', () => {
  it('is named by no file that serves, runs a node, judges a source or answers a call, but for the import of its door', () => {
    const files = FOLDERS.flatMap(sourcesUnder)
    expect(files.length).toBeGreaterThan(300)
    const offending = files.flatMap((path) => readFileSync(join(ROOT, path), 'utf8').split('\n')
      .filter((line) => NAMES_THE_PACKAGE.test(line) && !THE_DOOR.test(line) && !COMMENT.test(line))
      .map((line) => `${path}: ${line.trim()}`))
    expect(offending).toEqual([])
  })

  it('is named by no file that describes the rows the browser ships: the registry holds the node\'s row only once the packet is added', () => {
    const describing = sourcesUnder('src/main/integrations/builtins')
    expect(describing.length).toBeGreaterThan(10)
    expect(describing.filter((path) => NAMES_THE_PACKAGE.test(readFileSync(join(ROOT, path), 'utf8')))).toEqual([])
  })

  it('finds a line that names the row, the packet or the folder, and passes the door\'s import and a comment', () => {
    const offends = (line: string): boolean => NAMES_THE_PACKAGE.test(line) && !THE_DOOR.test(line) && !COMMENT.test(line)
    expect(offends("const row = 'builtin:ipfs-node'")).toBe(true)
    expect(offends("import { IPFS_PACKET } from '../../packages/ipfs/main/index.js'")).toBe(false)
    expect(offends("import { installIpfsPackage } from '../../packages/ipfs/main/index.js'")).toBe(false)
    expect(offends("import { NODE_API_PORT } from '../../packages/ipfs/node/declaration.js'")).toBe(true)
    expect(offends("const site = 'https://ipfs.orivon.eth'")).toBe(true)
    expect(offends("const host = `${cid}.ipfs.orivon`")).toBe(false)
    expect(offends('// the package (src/packages/ipfs/) fills the hook')).toBe(false)
  })
})
