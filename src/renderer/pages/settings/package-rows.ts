// The rows of a built-in package's page that Settings' search still finds: each opens the package's page and is not drawn here. They are the rows the page
// itself draws, so a word that finds one on the page finds it here, and a package that gains a row is found with no change in Settings.
import { BUILTIN_MODULES } from '../package-gui/builtin-modules.js'
import type { PackageGuiModule } from '../package-gui/module.js'
import type { Row, Section } from './model.js'

const searchableOf = (module: PackageGuiModule): Row[] => module.sections.flatMap((section) => section.rows.map((row): Row => ({
  id: row.id,
  label: row.label,
  ...(row.help === undefined ? {} : { help: row.help }),
  ...(row.keywords === undefined ? {} : { keywords: row.keywords }),
  control: { type: 'info', text: () => '' },
  opens: { page: 'package-gui', path: `/GUI/${module.name}` }
})))

/** One search-only section for each built-in package that has a page, titled by the package so a hit says where it opens. */
export const packageRowSections = (): readonly Section[] => BUILTIN_MODULES.map((module) => ({ id: `package-${module.name}`, title: `${module.title} package`, rows: searchableOf(module) }))
