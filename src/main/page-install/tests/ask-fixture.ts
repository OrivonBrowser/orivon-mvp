// A real ask for the install sheet: the runner of the integrations is run over a site that offers a package, and the ask its sheet is handed is kept.
import type { Integration } from '../../../contracts/index.js'
import type { SofteningAnswer } from '../../consent/score-softening.js'
import type { PageSheetAsk } from '../../integrations/page-install.js'
import { ORIGIN, createRig } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { PACKAGE, PAGE_CONTENT, STORE, heldVersion, pageOf, replacing, rootOf, site } from '../../integrations/tests/page-install-rig.js'

export interface Captured {
  readonly ask: PageSheetAsk
  /** The address of the files, as a page would have named it. */
  readonly address: string
}

/**
 * The ask for adding the package of two integrations; with `held`, for the update of the version `STORE` asked for that holds those integrations,
 * and with `version`, the version the site now serves. `manifest` changes the manifest's own fields, `softening` what the score shield says of the asker.
 */
export async function capturedAsk (over: { held?: readonly Integration[], version?: string, manifest?: Record<string, unknown>, rig?: Parameters<typeof createRig>[0], softening?: SofteningAnswer } = {}): Promise<Captured> {
  const made: Rig = createRig({ content: PAGE_CONTENT, ...(over.rig ?? site(over.manifest)), ...(over.softening === undefined ? {} : { softening: over.softening }) })
  try {
    if (over.version !== undefined) made.serve({ version: over.version })
    if (over.held !== undefined) heldVersion(made, over.held)
    const page = pageOf(await rootOf(made), { package: over.manifest?.['id'] === undefined ? PACKAGE : String(over.manifest['id']) }, false)
    await (over.held === undefined ? made.runner : replacing(made)).install({ hintedUrl: ORIGIN, askedBy: STORE, page })
    const ask = page.sheet.mock.calls[0]?.[0]
    if (ask === undefined) throw new Error('the sheet was not shown')
    return { ask, address: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }
  } finally {
    made.dispose()
  }
}
