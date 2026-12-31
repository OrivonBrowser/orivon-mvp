// What ./socks-server.ts and ./socks-associate.ts write to a client: the codes of RFC 1928 section 6 and the frame that carries one.

export const VERSION = 0x05
export const REPLY_OK = 0x00
export const REPLY_FAILURE = 0x01
export const REPLY_NOT_ALLOWED = 0x02
export const REPLY_HOST_UNREACHABLE = 0x04
export const REPLY_TTL_EXPIRED = 0x06
export const REPLY_COMMAND_NOT_SUPPORTED = 0x07
export const REPLY_ADDRESS_NOT_SUPPORTED = 0x08

export function reply (code: number, bound: { address: string, port: number } = { address: '0.0.0.0', port: 0 }): Buffer {
  const out = Buffer.alloc(10)
  out[0] = VERSION
  out[1] = code
  out[3] = 0x01
  bound.address.split('.').forEach((part, index) => { out[4 + index] = Number(part) })
  out.writeUInt16BE(bound.port, 8)
  return out
}

export function describe (error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
