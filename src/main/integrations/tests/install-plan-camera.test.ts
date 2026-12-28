// The plan of an Account that declares the camera (`capabilities.media.camera`): the row it asks beside the Account's own, and that an Account that can
// show what it reads to the camera is held to keys kept on this computer or on a device and to no network; the same holds for `capabilities.devices.hid`.
import { describe, expect, it } from 'vitest'
import type { AccountIntegration, Integration } from '../../../contracts/index.js'
import { capabilityRisk } from '../../../standards/risk-table.js'
import { buildInstallPlan } from '../install-plan.js'
import type { InstallPlan } from '../install-plan.js'
import { manifestRead, planDeps, withUses } from './plan-support.js'
import { ORIGIN } from './support.js'

const CAMERA = { capabilities: { media: { camera: true } } }
const HID = { capabilities: { devices: { hid: [{ vendorId: 0x2c97 }] } } }
const CAMERA_AND_HID = { capabilities: { media: { camera: true }, devices: { hid: [{ vendorId: 0x2c97 }] } } }

const keys = (held: 'here' | 'device' | 'elsewhere', transport?: string): AccountIntegration['descriptors'][number] =>
  ({ algorithm: { mode: 'hd-wallet', scheme: 'secp256k1-ecdsa', capabilities: ['sign'] }, key: { keyList: ['m/{*}'], held, ...(transport === undefined ? {} : { transport }) }, context: { maxPayloadSize: 4096 } }) as AccountIntegration['descriptors'][number]
const account = (descriptors: AccountIntegration['descriptors'], uses: readonly string[] = [], extra: Record<string, unknown> = {}): Integration =>
  withUses({ type: 'account', id: 'acct', name: 'Test account', descriptors, ...extra } as Integration, ...uses)

async function planOf (declaration: Integration): Promise<InstallPlan> {
  const result = await buildInstallPlan(planDeps(manifestRead([declaration])).deps, { hintedUrl: ORIGIN })
  if (!result.ok) throw new Error(result.refusal.words)
  return result.plan
}
const grantsOf = async (declaration: Integration): Promise<InstallPlan['items'][number]['grants']> => (await planOf(declaration)).items[0]?.grants ?? []
const refusalsOf = async (declaration: Integration): Promise<InstallPlan['items'][number]['refusals']> => (await planOf(declaration)).items[0]?.refusals ?? []

describe('the grant to use the camera', () => {
  it('is a row of the camera kind beside the Account\'s, with the risk an app\'s camera row has and the words of an Account\'s camera', async () => {
    const grants = await grantsOf(account([keys('here')], [], CAMERA))
    expect(grants.map((grant) => [grant.id, grant.optional])).toEqual([['account', false], ['capability:media.camera', false]])
    expect(grants[1]).toMatchObject({ words: 'Use the camera in its panel', risk: capabilityRisk('media.camera', []), capability: 'media.camera', detail: expect.stringContaining('This Account reaches no network') })
  })

  it('is asked beside the USB grant when the Account declares both, each as the ledger\'s kind', async () => {
    const grants = await grantsOf(account([keys('device')], [], CAMERA_AND_HID))
    expect(grants.map((grant) => grant.id)).toEqual(['account', 'capability:media.camera', 'capability:devices.hid'])
    expect(grants.map((grant) => grant.capability)).toEqual([undefined, 'media.camera', 'devices.hid'])
  })

  it('is not asked of an Account that does not declare it, nor of a type that is not an Account', async () => {
    expect((await grantsOf(account([keys('here')]))).map((grant) => grant.id)).toEqual(['account'])
    expect((await grantsOf({ type: 'search', id: 'search', name: 'Search', url: 'https://s.example/?q=%s' })).map((grant) => grant.id)).toEqual(['search'])
  })
})

describe('an Account that declares the camera', () => {
  const WORDS = 'An Account that uses the camera keeps its keys on this computer or on a device and reaches no network.'

  it.each([
    ['here', [keys('here')]],
    ['on a device', [keys('device')]],
    ['here and on a device', [keys('here'), keys('device')]]
  ])('is runnable with its keys kept %s and no code used', async (_label, descriptors) => {
    expect(await refusalsOf(account(descriptors, [], CAMERA))).toEqual([])
  })

  it('is accepted together with USB devices when every key is on the device', async () => {
    expect(await refusalsOf(account([keys('device')], [], CAMERA_AND_HID))).toEqual([])
  })

  it('is refused USB devices with a key kept elsewhere or any code used, as the camera is', async () => {
    const reach = 'An Account that uses USB devices keeps every key on the device and reaches no network.'
    expect((await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1'], HID))).map((refusal) => refusal.words)).toEqual([reach])
    expect((await refusalsOf(account([keys('device')], ['BTC_NET_0_1'], HID))).map((refusal) => refusal.code)).toContain('account-reach')
    expect(await refusalsOf(account([keys('device')], [], HID))).toEqual([])
  })

  it('is accepted together with USB devices when every key is on the device (the same declaration again)', async () => {
    expect(await refusalsOf(account([keys('device')], [], CAMERA_AND_HID))).toEqual([])
  })

  it('is refused any use of a code, which could carry what it reads out', async () => {
    const refusals = await refusalsOf(account([keys('here')], ['BTC_NET_0_1'], CAMERA))
    expect(refusals.map((refusal) => [refusal.code, refusal.words])).toContainEqual(['account-reach', WORDS])
  })

  it('is refused a key kept elsewhere, even through the one transport such an Account would need', async () => {
    const refusals = await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1'], CAMERA))
    expect(refusals.map((refusal) => [refusal.code, refusal.words])).toEqual([['account-reach', WORDS]])
    expect((await refusalsOf(account([keys('here'), keys('elsewhere', 'BTC_NET_0_1')], [], CAMERA))).map((refusal) => refusal.words)).toEqual([WORDS])
  })

  it('is refused its camera before its USB devices when it reaches a network, so the person reads one refusal', async () => {
    const refusals = await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1'], CAMERA_AND_HID))
    expect(refusals.map((refusal) => refusal.words)).toEqual([WORDS])
  })

  it('is still held to the USB rule when it also lists devices: keys kept here are not on the device', async () => {
    const refusals = await refusalsOf(account([keys('here')], [], CAMERA_AND_HID))
    expect(refusals.map((refusal) => refusal.words)).toEqual(['An Account that uses USB devices keeps every key on the device and reaches no network.'])
  })

  it('is held to what it was before when it declares no camera', async () => {
    expect(await refusalsOf(account([keys('elsewhere', 'BTC_NET_0_1')], ['BTC_NET_0_1']))).toEqual([])
  })
})
