// Publishes ctx.integrationInstall: the install of the integrations a site offers, closed over this process's one loader,
// broker, standards and registry of integrations, with the site's files held in a store of their own. Puts back, at each
// start, the standards the installed integrations define. Kept apart from the runner, which stays free of Electron, as
// app-install-subsystem.ts is from app-install.ts.
//
// Must be listed after loaderSubsystem, brokerIpcSubsystem, standardsSubsystem and integrationsSubsystem (and librariesSubsystem, which sits above the loader).
import type { Principal } from '../../broker/policy/principal.js'
import { installIntegrationHostSeam, testBuildInvokeFor } from '../dev/dev-integration-install.js'
import { isDevEthName } from '../dev/eth-resolver.js'
import { netFetchJson } from '../browsing/score-provider-client.js'
import { askCaller } from '../consent/ask-caller.js'
import { createNodeHosting } from '../integration-host/node-hosting.js'
import { createIntegrationBundles } from '../integrations/integration-bundles.js'
import { createIntegrationInstall } from '../integrations/integration-install.js'
import { restoreInstalledStandards } from '../integrations/restore-standards.js'
import { publishIntegrationInstall } from '../registry.js'
import type { Subsystem } from '../registry.js'
import { hostedChannelsOf } from '../standards/hosted-providers.js'
import { forgetCodeFiles } from '../verifier/verifier-subsystem.js'
import { createDecoderHost } from '../standards/decoder-host/decoder-host-launch.js'
import { createDecoderRunner } from '../standards/decoder-runner.js'
import type { DecoderRunner } from '../standards/decoder-runner.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { relaunchBrowser } from '../pages/app-domain.js'
import { electronFetch } from '../../loader/electron/fetch.js'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { connectionIdOf } from '../../trust/score-provider.js'
import { installIntegrationInstallTestHook } from './integration-install-test-hook.js'

const CONNECTION_WAIT_MS = 3_000

export const integrationInstallSubsystem: Subsystem = {
  name: 'integration-install',
  afterReady: async (ctx) => {
    const { integrations, loader, standards, broker } = ctx
    if (integrations === undefined || loader === undefined || standards === undefined || broker === undefined) {
      console.error('[integrations] adding integrations is not available: the loader, the broker, the standards or the registry did not start')
      return
    }
    const bundles = createIntegrationBundles({ userData: ctx.app.getPath('userData'), fetch: electronFetch, resolve: electronResolveHost, now: () => Date.now() })
    // The host that runs a decoder is forked on the first decode, so a start that adds no standard never forks it.
    let runner: DecoderRunner | undefined
    const decoders: Pick<DecoderRunner, 'checkVectors'> = {
      checkVectors: async (decoder, wasm) => await (runner ??= createDecoderRunner({ host: createDecoderHost() })).checkVectors(decoder, wasm)
    }
    const installDeps = {
      loader,
      integrations,
      standards: { view: standards.view, providers: standards.providers },
      // Read at the moment of the question: the shield is published once the shell exists.
      softeningFor: async (origin, badge) => ctx.scoreSofteningFor === undefined ? { level: undefined, badge: undefined } : await ctx.scoreSofteningFor(origin, badge),
      now: () => Date.now(),
      bundles,
      registry: standards.registry,
      use: broker.use,
      provider: { fetchJson: netFetchJson, isDevEthName },
      decoders,
      ...(ctx.libraries === undefined ? {} : { libraries: ctx.libraries }),
      invokeFor: testBuildInvokeFor(standards.view),
      // A page node is tested in a host of its own, over the bundle the install just pinned; both are read when a node is started.
      nodes: createNodeHosting({ host: () => ctx.integrationHost, hub: () => hostedChannelsOf(standards), storage: (origin) => bundles.bundleStorageFor(origin), registry: standards.view }),
      // The person is told how well connected the content a node runs from is before they add it: the Web3 Score providers are asked, and a quiet one is waited for only briefly.
      connectionOf: async (bundleHash) => {
        const id = connectionIdOf(bundleHash)
        return id === undefined ? 'not rated' : await standards.connectionLevels.refreshContent(id, CONNECTION_WAIT_MS)
      },
      ask: askCaller,
      // A private session cannot start again, and adds no integrations.
      ...(ctx.privateSession ? {} : { restartOffer: { routed: (namespace: string) => BUILTIN_ADDRESSES.routedSuffixes().includes(namespace.slice(1)), restart: () => { relaunchBrowser(ctx.app) } } }),
      // Before any grant, record or file of the integration is touched: the host stops, its session is cleared, and only then does the removal go on.
      endHost: async (principal: Principal) => { await ctx.integrationHost?.end(principal) },
      // After the row is unlisted and the grants are gone, so no host can start and pin again: the pins the integration's code kept in the IPFS node, and the partitions they sit in.
      forgetKept: async (principal: Principal) => { await forgetCodeFiles(principal) }
    } satisfies Parameters<typeof createIntegrationInstall>[0]
    const install = createIntegrationInstall(installDeps)
    await restoreInstalledStandards({ integrations, bundles, registry: standards.registry })
    publishIntegrationInstall(ctx, install)
    installIntegrationInstallTestHook(install)
    installIntegrationHostSeam(installDeps, ctx.integrationHost, standards)
  }
}
