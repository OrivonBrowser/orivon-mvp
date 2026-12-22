// The hosts that run as Workers, as this process has them: the pages over Electron, the bootstrap from the build's output, and a member read from
// the spec every host is started from. The rules are `shared-host.ts`.
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { RouteController } from '../route/route-controller.js'
import { createHostHandler } from './host-handler.js'
import type { HostSpec } from './host-pool.js'
import { createSharedHosts } from './shared-host.js'
import type { SharedHosts, SharedMemberSpec } from './shared-host.js'
import { openSharedPage } from './shared-page.js'
import type { IsCarried } from './share-group.js'

export function electronSharedHosts (controller: Pick<RouteController, 'tunnelOf'>, carried: IsCarried): SharedHosts {
  const built = (name: string): string => join(import.meta.dirname, '../preload', name)
  let bootstrap: Promise<string> | undefined
  return createSharedHosts({
    openPage: async (group, answer) => await openSharedPage({ group, answer, preload: built('integration-shared-host.js'), tunnelOf: (target) => controller.tunnelOf(target) }),
    bootstrap: async () => {
      const read = bootstrap ??= readFile(built('integration-worker.js'), 'utf8')
      // A read that failed is made again by the next Worker, or one bad moment would stop them all until the browser restarts.
      read.catch(() => { if (bootstrap === read) bootstrap = undefined })
      return await read
    },
    carried,
    randomKey: randomUUID,
    now: () => Date.now(),
    write: (level, line) => { console[level](line) }
  })
}

export function workerMemberOf (spec: HostSpec, worker: NonNullable<HostSpec['worker']>, packageName: string | undefined, hide: (text: string) => string): SharedMemberSpec {
  return {
    principal: spec.principal,
    origin: spec.origin,
    declarationId: spec.declarationId,
    bundleHash: spec.source.bundleHash,
    type: worker.type,
    kind: spec.kind,
    ...(spec.route === undefined ? {} : { route: spec.route }),
    script: worker.script,
    provides: spec.provides ?? {},
    files: async () => await createHostHandler(spec.source, spec.origin),
    ...(packageName === undefined ? {} : { packageName }),
    hide
  }
}
