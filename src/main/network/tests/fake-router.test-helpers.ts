// A UPnP router on loopback, for tests of the port mapper: its description, and a control point that answers the three actions the mapper uses.

import { createServer } from 'node:http'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'

const SERVICE = 'urn:schemas-upnp-org:service:WANIPConnection:2'
const ENVELOPE = (body: string): string => `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body>${body}</s:Body></s:Envelope>`

export interface FakeRouterOptions {
  /** What the description names as the control URL, as a function of the router's own origin. The router's own path by default. */
  readonly controlURL?: (origin: string) => string
  /** The address the router says it has on the internet. */
  readonly externalIp?: string
  /** The external port the router hands out; the one asked for by default. */
  readonly reservedPort?: number
  /** Answers every action by sending the caller on to this address. */
  readonly redirect?: string
  /** Answers every action with a SOAP fault. */
  readonly refuse?: boolean
}

export interface FakeRouter {
  readonly origin: string
  readonly descriptor: URL
  /** Every action received on the control point, in order, with the arguments it carried. */
  readonly actions: Array<{ readonly action: string, readonly args: Readonly<Record<string, string>> }>
  /** Every path asked of any listener of this router that is not the control point's. */
  readonly strayRequests: string[]
  close: () => Promise<void>
}

function argsOf (body: string): Record<string, string> {
  const args: Record<string, string> = {}
  for (const match of body.matchAll(/<(New\w+)>([^<]*)<\/\1>/gu)) args[match[1] ?? ''] = match[2] ?? ''
  return args
}

export async function startFakeRouter (options: FakeRouterOptions = {}): Promise<FakeRouter> {
  const actions: FakeRouter['actions'] = []
  const strayRequests: string[] = []
  let origin = ''
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    request.on('end', () => {
      if (request.url === '/desc.xml') {
        const control = options.controlURL?.(origin) ?? '/control'
        response.writeHead(200, { 'content-type': 'text/xml' })
        response.end(`<?xml version="1.0"?><root xmlns="urn:schemas-upnp-org:device-1-0"><device><deviceType>urn:schemas-upnp-org:device:InternetGatewayDevice:2</deviceType><UDN>uuid:fake-router</UDN><serviceList><service><serviceType>${SERVICE}</serviceType><serviceId>urn:upnp-org:serviceId:WANIPConn1</serviceId><SCPDURL>/scpd.xml</SCPDURL><controlURL>${control}</controlURL><eventSubURL>/event</eventSubURL></service></serviceList></device></root>`)
        return
      }
      if (request.url !== '/control') {
        strayRequests.push(`${request.method ?? ''} ${request.url ?? ''}`)
        response.writeHead(404).end()
        return
      }
      const body = Buffer.concat(chunks).toString('utf8')
      const action = /<u:(\w+) xmlns:u=/u.exec(body)?.[1] ?? ''
      const args = argsOf(body)
      actions.push({ action, args })
      if (options.redirect !== undefined) {
        response.writeHead(307, { location: options.redirect }).end()
        return
      }
      if (options.refuse === true) {
        response.writeHead(500, { 'content-type': 'text/xml' })
        response.end(ENVELOPE('<s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError><errorCode>606</errorCode><errorDescription>Action not authorized</errorDescription></UPnPError></detail></s:Fault>'))
        return
      }
      response.writeHead(200, { 'content-type': 'text/xml' })
      if (action === 'GetExternalIPAddress') response.end(ENVELOPE(`<u:GetExternalIPAddressResponse xmlns:u="${SERVICE}"><NewExternalIPAddress>${options.externalIp ?? '93.184.216.34'}</NewExternalIPAddress></u:GetExternalIPAddressResponse>`))
      else if (action === 'AddAnyPortMapping') response.end(ENVELOPE(`<u:AddAnyPortMappingResponse xmlns:u="${SERVICE}"><NewReservedPort>${String(options.reservedPort ?? args['NewExternalPort'] ?? '')}</NewReservedPort></u:AddAnyPortMappingResponse>`))
      else response.end(ENVELOPE(`<u:${action}Response xmlns:u="${SERVICE}"></u:${action}Response>`))
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const { port } = server.address() as AddressInfo
  origin = `http://127.0.0.1:${String(port)}`
  return {
    origin,
    descriptor: new URL(`${origin}/desc.xml`),
    actions,
    strayRequests,
    close: async () => { await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
  }
}
