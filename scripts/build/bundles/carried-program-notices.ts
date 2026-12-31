// The notices of programs the build carries as files and loads as no module, so `licence-notices-plugin.ts` finds none of them: a pre-installed site that is under a licence of its
// own, which Orivon runs as a separate program in its own page. Each says where its source is and reproduces its licence, and takes what the served tree says of the code compiled into it.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Notice } from './licence-notices-plugin.js'

const PROGRAMS = [
  {
    name: 'NymVPN',
    folder: 'resources/preinstalled-sites/nymvpn',
    licence: 'GPL-3.0-only',
    text: 'scripts/build/bundles/gpl-3.0.txt',
    source: 'https://github.com/OrivonBrowser/orivon-ports/tree/main/apps/nymvpn'
  }
]

/** The file a served tree names the licences of what is compiled into it by. */
const THIRD_PARTY = 'THIRD_PARTY_LICENSES.txt'

/** The notices of the programs the project at `root` carries: one whose folder is not there is not carried, and has none. */
export function carriedProgramNotices (root: string): Notice[] {
  return PROGRAMS.filter(({ folder }) => existsSync(join(root, folder))).map(({ name, folder, licence, text, source }) => {
    const read = (path: string): string => readFileSync(join(root, path), 'utf8').trim()
    const { version } = JSON.parse(read(`${folder}/.well-known/orivon.json`)) as { version: string }
    const about = `${name} comes with this application as a separate program, run in a page of its own, under ${licence}. It is not part of Orivon's own code and is not under Orivon's licence.\nIts complete source, with what it takes to build it: ${source}`
    const third = `${folder}/${THIRD_PARTY}`
    return {
      name,
      version,
      licence,
      texts: [{ file: 'SOURCE', text: about }, { file: 'LICENSE', text: read(text) }, ...(existsSync(join(root, third)) ? [{ file: THIRD_PARTY, text: read(third) }] : [])]
    }
  })
}
