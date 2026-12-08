// What a built-in package gives the package page to draw: its sections, over the rows and cards of Settings, and the parts that load what main says of them.
// A package's own code is under src/packages/<name>/renderer/, and it hands the page this object from its `index.ts`, the one file core imports of it.
import type { Section } from '../settings/model.js'
import type { SettingsPartDef } from '../settings/settings-parts.js'

export interface PackageGuiModule {
  /** The package's name: `orivon.ipfs`, as the address `orivon://integrations/GUI/<name>` writes it. */
  readonly name: string
  /** What Settings' search calls the package where a hit for one of its rows is listed. */
  readonly title: string
  readonly sections: readonly Section[]
  readonly parts: readonly SettingsPartDef[]
  /** The package has a page of its own as well (its manifest's `package.gui`), drawn beside the sections. */
  readonly page?: true
}
