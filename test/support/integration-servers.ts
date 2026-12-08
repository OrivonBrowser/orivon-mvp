// The seam that lets a fixture answer for a server an integration holds an `https.connect` pattern for (ORIVON_TEST_INTEGRATION_SERVERS, read by
// src/main/route/integration-test-seam.ts): a certificate for the real names, which the shell's own sockets trust through
// `NODE_EXTRA_CA_CERTS`, and the launch environment that maps each `host:port` a pattern names to the loopback port the fixture listens on. The shell
// still dials under the declared name, so the handshake and the certificate check are the real ones. Not *.test.ts, so vitest does not collect it.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { selfSigned } from './self-signed.js'

export interface ServerIdentity {
  /** The certificate and key a fixture serves under, valid for every name this identity was made for. */
  readonly cert: string
  readonly key: string
  /**
   * The environment of a launch that trusts the certificate and maps each `host:port` a pattern names to the loopback port that answers for it. A launch that also reaches fixtures
   * of another identity (a fixture gateway, `ipfsGatewayEnv`) gives that environment as `alongside`: the launch has one map and one file of trusted certificates, so the result holds
   * both maps and trusts both certificates, and a server named in both is the one `servers` gives.
   */
  readonly env: (servers: Readonly<Record<string, number>>, alongside?: Readonly<Record<string, string>>) => Record<string, string>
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
    env: (servers, alongside) => {
      if (alongside === undefined) return { NODE_EXTRA_CA_CERTS: certFile, ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify(servers) }
      const others = JSON.parse(alongside['ORIVON_TEST_INTEGRATION_SERVERS'] ?? '{}') as Record<string, number>
      const theirs = alongside['NODE_EXTRA_CA_CERTS']
      const bundle = join(dir, 'ca-bundle.pem')
      writeFileSync(bundle, theirs === undefined ? tls.cert : `${tls.cert}\n${readFileSync(theirs, 'utf8')}`)
      return { NODE_EXTRA_CA_CERTS: bundle, ORIVON_TEST_INTEGRATION_SERVERS: JSON.stringify({ ...others, ...servers }) }
    },
    close: () => { rmSync(dir, { recursive: true, force: true }) }
  }
}
