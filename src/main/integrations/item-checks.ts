// The checks an install makes of one declaration before it asks the person: the ones that read what the integration offers
// (a provider's files, a feed, a search address, a standard's module and decoder) and the vectors of the codes it provides.
// Each answers a module to install or a refusal in words, and writes nothing.
import type { Integration } from '../../contracts/index.js'
import type { ConformanceReport } from '../../standards/conformance.js'
import type { StandardModule } from '../../standards/module-format.js'
import { isWalletDeclaration, providesOf } from '../../integrations/dependency-graph.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { checkNameContracts, checkNode, checkProvides, checkStandard } from './conformance-at-install.js'
import type { ConformanceDeps } from './conformance-at-install.js'
import type { PageIntegration } from './node-hosting.js'
import { checkCatalogueFeed, checkScoreProvider, checkSearchTemplate } from './provider-checks.js'
import { checkWalletCode } from './wallet-code-checks.js'
import type { CheckResult, ProviderCheckDeps } from './provider-checks.js'
import type { RunRefusal } from './run-refusals.js'

export type ItemCheck =
  | {
    readonly ok: true
    /** The module a `standard` declaration defines, to install in the registry once the person agrees. */
    readonly module: StandardModule | undefined
    /** The tests that ran, or undefined when none did. */
    readonly conformance: ConformanceReport | undefined
    /** For an Address list: how each of its codes described itself, pinned in the grant record. */
    readonly lists?: Readonly<Record<string, string>>
  }
  | { readonly ok: false, readonly refusal: RunRefusal }

export interface ItemCheckDeps {
  readonly provider: ProviderCheckDeps
  readonly conformance: ConformanceDeps
}

const refused = (result: CheckResult): ItemCheck | undefined => result.ok ? undefined : result

/** The tests of a page or a component through a host of its own: what it passes, or why it is refused. */
async function checkedInHost (declaration: PageIntegration, deps: ConformanceDeps): Promise<ItemCheck> {
  const tested = await checkNode(declaration, deps)
  return 'refusal' in tested ? { ok: false, refusal: tested.refusal } : { ok: true, module: undefined, conformance: tested.report }
}

/** Everything an install can find out about `declaration` before it writes: its refusal, or the module and the tests it brings. */
export async function checkItem (declaration: Integration, deps: ItemCheckDeps): Promise<ItemCheck> {
  switch (declaration.type) {
    case 'web3-score': {
      const failed = refused(await checkScoreProvider(declaration, deps.provider))
      if (failed !== undefined) return failed
      break
    }
    case 'catalogue': {
      const failed = refused(await checkCatalogueFeed(declaration, deps.provider))
      if (failed !== undefined) return failed
      break
    }
    case 'search': {
      const failed = refused(checkSearchTemplate(declaration))
      if (failed !== undefined) return failed
      break
    }
    case 'name-resolution': {
      // The contracts it declares are vetted first: a declaration that claims more than its shape, or that the chain does not bear out, refuses the install.
      const vetted = await checkNameContracts(declaration, deps.conformance)
      if ('refusal' in vetted) return { ok: false, refusal: vetted.refusal }
      // Then its vectors go through a host of its own, as a node's do: nothing else reaches a page in a build that has no test stand-in.
      const hosting = effectiveHosting(declaration)
      if (hosting === 'page' || hosting === 'component') return await checkedInHost(declaration, deps.conformance)
      break
    }
    case 'standard': {
      const checked = await checkStandard(declaration, deps.conformance)
      return checked.ok ? { ok: true, module: checked.module, conformance: checked.conformance } : checked
    }
    case 'network-node': case 'data-gathering': case 'account': case 'payment': case 'protocol': case 'link-scheme': {
      const hosting = effectiveHosting(declaration)
      // A source that asks a server runs no page: the browser's own gatherer answers for it, so there is nothing to test.
      const throughHost = declaration.type === 'network-node' || declaration.type === 'protocol' ? hosting === 'page' || hosting === 'component' : hosting === 'page' && providesOf(declaration).length > 0
      if (!throughHost) break
      return await checkedInHost(declaration, deps.conformance)
    }
    case 'crypto': case 'address-list': {
      // The wallet asks them through an interface of its own, so their coin's vectors run through the wallet's proxy and not directly.
      // One for a coin the wallet does not run is only let in by a test build's install seam, and its codes are tested as any module's.
      if (!isWalletDeclaration(declaration)) break
      const tested = await checkWalletCode(declaration, deps.conformance)
      return 'refusal' in tested ? { ok: false, refusal: tested.refusal } : { ok: true, module: undefined, conformance: tested.report, ...(tested.lists === undefined ? {} : { lists: tested.lists }) }
    }
    default:
      break
  }
  const provided = await checkProvides(declaration, declaration.name, deps.conformance)
  return 'refusal' in provided ? { ok: false, refusal: provided.refusal } : { ok: true, module: undefined, conformance: provided.report }
}
