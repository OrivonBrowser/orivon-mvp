// A page that answers STORE_0_1@store.eth by asking ETH_0_1_PLAN to send a plan of storage, inside the call it answers, so the ask serves the site that called
// the node: `store` hands the plan over, `status` and `cancel` read and stop it by id. `window.storeOwn` asks on the integration's own behalf, which the browser denies. Each answers the
// progress as JSON in `text`, or `refused: <code>` when the browser refused the ask. The plan arrives as the page of the site wrote it and goes on as it is.
const ETH = 'ETH_0_1_PLAN'

async function ask (use, fn, argument) {
  try {
    const handle = await use(ETH)
    if (handle === null) return { text: 'refused: no-handle' }
    return { text: JSON.stringify(await handle[fn](argument)) }
  } catch (error) {
    return { text: `refused: ${error?.code ?? 'error'}` }
  }
}

window.orivonIntegration.provide('STORE_0_1@store.eth', {
  store: (context, plan) => ask(context.use, 'sendPlan', plan),
  status: (context, id) => ask(context.use, 'planStatus', id),
  cancel: (context, id) => ask(context.use, 'planCancel', id)
})
window.storeOwn = (plan) => ask(window.orivonIntegration.use, 'sendPlan', plan)
