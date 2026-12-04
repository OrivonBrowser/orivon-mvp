// The seam that lets a fixture answer for a server an integration declares in `net` (ORIVON_TEST_INTEGRATION_SERVERS, read by
// src/main/route/integration-test-seam.ts): a certificate for the real names, which the shell's own sockets trust through
// `NODE_EXTRA_CA_CERTS`, and the launch environment that maps each declared `host:port` to the loopback port the fixture listens on. The shell
// still dials under the declared name, so the handshake and the certificate check are the real ones. Not *.test.ts, so vitest does not collect it.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { selfSigned } from './self-signed.js'

export interface ServerIdentity {
  /** The certificate and key a fixture serves under, valid for every name this identity was made for. */
  readonly cert: string
  readonly key: string
  /** The environment of a launch that trusts the certificate, may reach loopback, and maps each declared `host:port` to the loopback port that answers for it. */
  readonly env: (servers: Readonly<Record<string, number>>) => Record<string, string>
  /** Removes the files the identity wrote. */
  readonly close: () => void
}

export function serverIdentity (names: readonly string[]): ServerIdentity {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-integration-servers-'))
  const tls = selfSigned(dir, names)
  const certFile = join(dir, 'ca.pem')
  writeFileSync(certFile, tls.cert)
  return {
    cert: tls.cert,
    key: tls.key,
    env: (servers) => ({ NODE_EXTRA_CA_CERTS: certFile, ORIVON_TEST_INTEGRATION_LOOPBACK: '1', ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify(servers) }),
    close: () => { rmSync(dir, { recursive: true, force: true }) }
  }
}
