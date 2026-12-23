// The single import site for the Orivon capability surface. Consumers import
// from here, never from a sibling directly, so the internal file split can
// change without touching any stream.
//
// This directory references only its own siblings -- no electron, no node:*,
// no package -- and emits almost no runtime code; ./limits.js and
// ./ipc.js hold the only two runtime values. See
// scripts/guards/contracts-pure.mjs and
// docs/planning/repo-and-parallel-work-design.md Part B.
//
// The two specifications this transcribes are the highest-care artefacts in
// the repository (ADR-0002): docs/architecture/capability-api.md and
// docs/architecture/handle-contracts.md. The Electron shell beneath this
// surface is disposable; this interface is not.
//
// Reading order for someone new: errors -> handles -> manifest ->
// capability-api -> app -> trust -> devices. Those seven are the product surface;
// ./limits.ts and ./ipc.ts hold its two runtime values, and this file
// re-exports all nine.

export type { OrivonErrorCode, OrivonError } from './errors.js'

export type {
  Handle,
  TcpSocket,
  SecureTcpSocket,
  SecureHandshake,
  PeerCertificate,
  TcpServer,
  UdpSocket,
  UdpMulticast,
  GroupOptions,
  Datagram,
  SendRefusal,
  LookupAddress,
  FileHandle,
  FileStat,
  DirectoryEntry,
  DirectoryHandle,
  FolderChange,
  FolderWatch,
  FolderWatchOptions,
  IdentityHandle,
  WebContext
} from './handles.js'

export type {
  Manifest,
  Capabilities,
  NetCapability,
  TcpCapability,
  UdpCapability,
  BindScopes,
  HttpsCapability,
  FsCapability,
  IdCapability,
  WebCapability,
  EmbedCapability,
  MediaCapability,
  ClipboardCapability,
  SecretsCapability,
  TrustCapability,
  Grant,
  GrantId,
  CapabilityKind,
  Pattern
} from './manifest.js'

export type { OrivonFs } from './fs.js'

export type {
  Orivon,
  OrivonNet,
  OrivonId,
  OrivonWeb,
  EmbedPopup,
  EmbedDownload,
  EmbedEventMap,
  WebContextOptions,
  OrivonSecrets,
  ConnectOptions,
  IpFamily,
  ListenAddress,
  OutgoingPort,
  ResolveOptions,
  DnsRecord,
  DnsRecordType,
  SecureConnectOptions,
  SecureListenOptions,
  BindScope
} from './capability-api.js'

export type {
  AcceptedHandshake,
  AcceptedSecureSocket,
  SecureTcpServer
} from './secure-listen.js'

export type { OrivonApp, CapabilityRequest } from './app.js'

export type { OrivonTrust, WebsiteScore } from './trust.js'

export type { DevicesCapability, HidDeviceFilter } from './devices.js'
export type { ResourcesCapability } from './resources.js'
export type { ConsentGranularity } from './consent.js'

export type { Limits } from './limits.js'
export { LIMITS } from './limits.js'

export type {
  RequestEnvelope,
  ResponseEnvelope,
  DataMessage,
  CreditMessage,
  StreamEndMessage,
  WriteMessage,
  WriteAckMessage,
  WriteFailedMessage,
  WriteEndMessage,
  WriteAbortMessage,
  DatagramMessage,
  DatagramDropMessage,
  DatagramCreditMessage,
  SendMessage,
  SendAckMessage,
  SendFailedMessage,
  AcceptedMessage,
  BrokerToRendererMessage,
  RendererToBrokerMessage,
  PortMessage
} from './ipc.js'
export {
  CREDIT_COALESCE_BYTES, DATAGRAM_CREDIT_COALESCE, DROP_REPORT_MS,
  WRITE_HEARTBEAT_MS, WRITE_SILENCE_TIMEOUT_MS
} from './ipc.js'
