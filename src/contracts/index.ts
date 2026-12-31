// The single import site for the Orivon capability surface. Consumers import
// from here, never from a sibling directly, so the internal file split can
// change without touching any stream.
//
// This directory references only its own siblings -- no electron, no node:*,
// no package -- and emits almost no runtime code; ./limits.js, ./standards.js,
// ./pay.js, ./mark.js, ./integrations.js and ./ipc.js hold the only runtime values. See
// scripts/guards/contracts-pure.mjs and
// docs/planning/repo-and-parallel-work-design.md Part B.
//
// The two specifications this transcribes are the highest-care artefacts in
// the repository (ADR-0002): docs/architecture/capability-api.md and
// docs/architecture/handle-contracts.md. The Electron shell beneath this
// surface is disposable; this interface is not.
//
// Reading order for someone new: errors -> handles -> manifest -> embed ->
// integrations -> name-calls -> account-descriptors -> integration-protocols -> name-gateways -> integration-search -> crypto-integration -> wallet-integrations -> capability-api -> app -> trust -> fetch -> installed -> mark ->
// standards -> pay -> integration-host-tunnel -> integration-host -> devices. Those are the product surface; ./limits.ts, ./standards.ts, ./pay.ts, ./mark.ts,
// ./integrations.ts and ./ipc.ts hold its runtime values, and this file re-exports all of them.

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
  MediaCapability,
  ClipboardCapability,
  SecretsCapability,
  TrustCapability,
  FetchCapability,
  IntegrationsCapability,
  InstallCapability,
  Grant,
  GrantId,
  CapabilityKind,
  NativeCapability,
  NativeProgram,
  PackageInfo,
  Pattern
} from './manifest.js'

export type { EmbedCapability } from './embed.js'

export type {
  IntegrationType,
  IntegrationHosting,
  IntegrationUse,
  IntegrationBase,
  NetworkNodeIntegration,
  TunnelIntegration,
  NameCallShape,
  NameCallArg,
  NameCallRead,
  NameCallFunction,
  NameCallContract,
  NameResolutionIntegration,
  DataGatheringIntegration,
  Web3ScoreIntegration,
  ExtensionIntegration,
  LibraryIntegration,
  StandardIntegration,
  CatalogueIntegration,
  DashboardIntegration,
  LinkSchemeIntegration,
  AiAgentIntegration,
  Integration,
  IntegrationWidget
} from './integrations.js'
export type { CoinAsset, CryptoIntegration, PageDoor, PageDoorConnection, PageDoorError, PageDoorNow, PageDoorOlder, PageDoorQuiet, PageDoorValue, QuietAnswer, QuietRead, SignedSend } from './crypto-integration.js'
export { INTEGRATION_TYPES, INTEGRATION_LIMITS, PACKAGE_LIMITS, NETWORK_CAPABILITIES, NETWORK_FREE_TYPES } from './integrations.js'

export type {
  AccountAlgorithm,
  AccountKey,
  AccountContext,
  AccountDescriptor,
  AccountIntegration
} from './account-descriptors.js'

export type { CallRow, LoadRowDeclaration, ProtocolIntegration } from './integration-protocols.js'
export { LOAD_ROW_LIMITS } from './integration-protocols.js'

export type { NameForm, NameSignPlace } from './name-forms.js'
export type { NameGateway } from './name-gateways.js'

export type { SearchIntegration } from './integration-search.js'
export { SEARCH_KEYWORD_PATTERN } from './integration-search.js'

export type { AddressListIntegration, AddressListPath, PaymentIntegration } from './wallet-integrations.js'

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

export type { OrivonApp, OrivonSite, CapabilityRequest } from './app.js'

export type { OrivonTrust, WebsiteScore } from './trust.js'

export type { OrivonFetch, OrivonFetchInit, OrivonFetchResponse } from './fetch.js'

export type { InstallOutcome, InstallRequest, InstalledPackage, OrivonIntegrations } from './installed.js'

export type {
  OrivonMarkAttributes,
  MarkId,
  MarkSize,
  MarkGrade,
  AddedMark,
  MarkResult,
  MarkEventMap
} from './mark.js'
export { MARK_LIMITS } from './mark.js'

export type {
  PaymentAmount,
  PaymentAccept,
  PaymentRequest,
  PaymentStatus,
  PaymentReceipt,
  PaymentHandle,
  OrivonPay
} from './pay.js'
export { PAY_LIMITS } from './pay.js'

export type {
  StandardCode,
  UseOptions,
  CodeHandle,
  CodeStream,
  UseResult,
  OrivonUse
} from './standards.js'
export { BUDGET_REASON, USE_LIMITS } from './standards.js'

export { AGENT_MODES, AGENT_PLAN_LIMITS } from './integration-host.js'
export type {
  AgentMode,
  AgentPlanStep,
  OrivonAgentHost,
  OrivonIntegrationHost,
  OrivonRouterPort,
  RouterMapping,
  IntegrationCallContext,
  IntegrationFunction,
  IntegrationImplementation,
  TunnelTarget,
  TunnelStream,
  TunnelOpener,
  TunnelDatagram,
  TunnelDatagrams,
  TunnelDatagramOpener,
  ReportFact
} from './integration-host.js'

export type { OrivonNative, NativeConnection, OrivonAgentPanel } from './integration-host-native.js'

export type { DevicesCapability, HidDeviceFilter } from './devices.js'
export type { ResourcesCapability } from './resources.js'
export type { ConsentGranularity } from './consent.js'

export type { LanPort } from './lan.js'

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
