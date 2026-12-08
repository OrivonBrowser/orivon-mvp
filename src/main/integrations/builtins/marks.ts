// The mark a built-in row shows beside its name is the id of a file the renderer bundles (`src/renderer/assets/integrations/`, and
// the tunnel list's logo), and each row names its own in the literal that describes it (`NewBuiltIn.icon`), so the file that describes a
// feature's rows says what they do and how they look. A feature of Orivon's own shows Orivon's mark, never a third party's. A row of a
// family Orivon makes with no table to list it (one for each standard, two for each link scheme) is given Orivon's mark here; a row that
// names none keeps the letter tile, and a test lists any that is left without one.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { SYSTEM_LINK_ROW_PREFIX } from '../../../integrations/registry-model.js'

/** The mark of the features Orivon makes itself. */
export const ORIVON_MARK = 'orivon'

/** The rows made one for each standard and two for each link scheme (asking each time, and sending its links to the system) are all Orivon's own. */
const ORIVON_PREFIXES: readonly string[] = ['builtin:std-', 'builtin:ask-', SYSTEM_LINK_ROW_PREFIX]

/** The row of `rows` with the id `id`: a table that lists a row by its id (a package, a card) reads the mark the row names from the source that describes it. A row that is not there is a build mistake. */
export function rowOf (rows: readonly NewBuiltIn[], id: string): NewBuiltIn {
  const row = rows.find((each) => each.id === id)
  if (row === undefined) throw new Error(`the build describes no built-in row ${id}`)
  return row
}

/** `rows`, each with the mark it shows: the one it names, else Orivon's for a row of a family that is Orivon's own, else none. */
export function withMarks (rows: readonly NewBuiltIn[]): NewBuiltIn[] {
  return rows.map((row) => {
    const icon = row.icon ?? (ORIVON_PREFIXES.some((prefix) => row.id.startsWith(prefix)) ? ORIVON_MARK : undefined)
    return icon === undefined ? row : { ...row, icon }
  })
}
