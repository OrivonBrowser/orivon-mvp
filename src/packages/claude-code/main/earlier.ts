// What the browser drops of an earlier version's Claude Code connection at a start: the row it listed, whose choice by a grant goes to the package's integration, the folder its sessions ran
// in and its record of calls. The model and the effort move into the package's page when the person adds it (`../packet.ts`'s listing, `../integration/carry.ts`). Tied to Electron through
// the profile folder alone.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { EARLIER_CALLS_FILE, EARLIER_ROW_ID, EARLIER_SESSIONS_FOLDER } from '../carry-wire.js'
import { CLAUDE_CODE_DECLARATION_ID, CLAUDE_CODE_ORIGIN } from '../integration/declaration.js'

export interface EarlierInputs {
  readonly folder: string | undefined
  /** Drops the rows of `rowIds`; a grant that chose one now chooses `replacement`. Throws while the registry cannot. */
  readonly retireRows: (rowIds: readonly string[], replacement: string) => void
  readonly say: (line: string) => void
}

/** Removes the earlier files now, and returns the step that drops the row, for when the registry holds its rows. */
export function dropEarlierConnection ({ folder, retireRows, say }: EarlierInputs): () => void {
  if (folder !== undefined) {
    for (const name of [EARLIER_SESSIONS_FOLDER, EARLIER_CALLS_FILE]) {
      try {
        rmSync(join(folder, name), { recursive: true, force: true })
      } catch (error) {
        say(`[claude-code] an earlier version's files were not removed: ${String(error)}`)
      }
    }
  }
  return () => {
    try {
      retireRows([EARLIER_ROW_ID], `${CLAUDE_CODE_ORIGIN}#${CLAUDE_CODE_DECLARATION_ID}`)
    } catch (error) {
      say(`[claude-code] the earlier row was not removed, and is looked for again at the next start: ${String(error)}`)
    }
  }
}
