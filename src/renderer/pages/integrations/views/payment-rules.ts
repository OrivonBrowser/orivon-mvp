// The rules of the Payments list: a card for each payment type with one line for each rule, every rule off until the person turns it
// on. A switch sends its rule to main, which checks it again and keeps it, and the page then asks for the rules and draws what main
// kept, so a refused rule turns its switch back. The fee limit is typed, so what was typed and not yet sent is kept here, because a
// redraw replaces the field.
import { h } from '../../shared/dom.js'
import { refusalWords } from '../model.js'
import {
  FEE_LIMIT_WORDS, FEE_UNIT, LAST_FACILITATOR_WORDS, NEVER_CUSTODIAL, NO_SHIELDING, ONLY_FACILITATORS, PREFER_LIGHTNING, RULES_INTRO, RULE_TYPES,
  SET_ASIDE_RULES_LABEL, SHIELD_THROUGH, TYPE_TITLE, fileWords, firstFacilitators, offersPreferLightning, parseFeeLimit, ruleOf, ruleWords, toggledFacilitators, unreadWords
} from '../payment-rules.js'
import type { PaymentRules, PaymentType, Rule, RuleKind, UnreadRules } from '../payment-rules.js'
import type { IntegrationRow, PageContext, Reply } from '../types.js'

/** What main answers to `paymentRules`. */
export interface RulesAnswer {
  readonly ok: true
  readonly rules: PaymentRules
  /** The protocols a facilitator that is on can shield through. */
  readonly shielding: readonly string[]
  /** Where the file holds rules this version cannot read; left out when it holds none. */
  readonly unread?: UnreadRules
}

/** What every line of the rules needs: the page, the way to ask for the rules again, what main last said, and the facilitators the person has. */
interface Lines {
  readonly ctx: PageContext
  readonly reload: () => void
  readonly answer: RulesAnswer
  readonly facilitators: readonly IntegrationRow[]
}

const drafts = new Map<PaymentType, string>()

/** Forgets what was typed and not sent; the view calls it when the person leaves the list. */
export const forgetDrafts = (): void => { drafts.clear() }

const focusKey = (type: PaymentType, kind: RuleKind, part: string): string => `rule:${type}:${kind}:${part}`

function send (lines: Lines, type: PaymentType, kind: RuleKind, rule: Rule | null, done?: () => void): void {
  void lines.ctx.request<Reply | undefined>('setPaymentRule', { paymentType: type, kind, rule }).then((reply) => {
    const answer: Reply = reply ?? { ok: false, reason: 'invalid-request' }
    // A person who pressed Keep has done nothing wrong: the switch goes back to what is kept.
    lines.ctx.say(answer.ok || answer.reason === 'declined' ? null : refusalWords(answer.reason, answer.detail))
    done?.()
    lines.reload()
  })
}

function ruleSwitch (type: PaymentType, kind: RuleKind, label: string, on: boolean, change: (on: boolean, input: HTMLInputElement) => void, disabled = false): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: on, disabled, onchange: () => { change(input.checked, input) } })
  input.setAttribute('aria-label', ruleWords(label, type, on))
  input.dataset['focus'] = focusKey(type, kind, 'switch')
  return h('label', { className: 'switch' }, input, h('span', { className: 'track' }))
}

const lineOf = (text: Node, control: HTMLElement, below: HTMLElement | null = null): HTMLElement =>
  h('li', { className: 'rule-line' }, h('div', { className: 'rule-head' }, text, control), below)

function simpleLine (lines: Lines, type: PaymentType, kind: 'never-custodial' | 'prefer-lightning', label: string): HTMLElement {
  const held = ruleOf(lines.answer.rules, type, kind) !== undefined
  return lineOf(h('span', { className: 'rule-text', textContent: label }), ruleSwitch(type, kind, label, held, (on) => { send(lines, type, kind, on ? { kind } : null) }))
}

function feeLine (lines: Lines, type: PaymentType): HTMLElement {
  const { ctx } = lines
  const rule = ruleOf(lines.answer.rules, type, 'max-fee')
  /** Sends the limit typed; one that is not an amount above zero is said in words, and the field goes back to what is kept. */
  const commit = (text: string): void => {
    const limit = parseFeeLimit(text)
    if (limit === null) {
      ctx.say(FEE_LIMIT_WORDS)
      drafts.delete(type)
      ctx.repaint()
      return
    }
    send(lines, type, 'max-fee', { kind: 'max-fee', limit, unit: FEE_UNIT }, () => { drafts.delete(type) })
  }
  const field = h('input', {
    type: 'text',
    className: 'text rule-limit',
    value: drafts.get(type) ?? rule?.limit ?? '',
    inputMode: 'decimal',
    placeholder: '0.00',
    oninput: () => { drafts.set(type, field.value) },
    onchange: () => { if (rule !== undefined) commit(field.value) }
  })
  field.setAttribute('aria-label', `Most to spend in fees, in ${FEE_UNIT}, for ${TYPE_TITLE[type]}`)
  field.dataset['focus'] = focusKey(type, 'max-fee', 'limit')
  const control = ruleSwitch(type, 'max-fee', 'Spend at most in fees', rule !== undefined, (on, input) => {
    if (!on) { send(lines, type, 'max-fee', null, () => { drafts.delete(type) }); return }
    if (parseFeeLimit(field.value) === null) {
      input.checked = false
      ctx.say(FEE_LIMIT_WORDS)
      field.focus()
      return
    }
    commit(field.value)
  })
  return lineOf(h('span', { className: 'rule-text' }, 'Spend at most ', field, ` ${FEE_UNIT} in fees`), control)
}

function facilitatorsLine (lines: Lines, type: PaymentType): HTMLElement {
  const rule = ruleOf(lines.answer.rules, type, 'only-facilitators')
  const present = new Set(lines.facilitators.map((row) => row.id))
  const named = (rule?.ids ?? []).filter((id) => present.has(id))
  const chips = lines.facilitators.map((row) => {
    const chip = h('button', {
      className: 'chip',
      type: 'button',
      textContent: row.name,
      disabled: rule === undefined,
      onclick: () => {
        const next = toggledFacilitators(named, row.id)
        if (next === null) { lines.ctx.say(LAST_FACILITATOR_WORDS); return }
        send(lines, type, 'only-facilitators', { kind: 'only-facilitators', ids: next })
      }
    })
    chip.setAttribute('aria-pressed', String(named.includes(row.id)))
    chip.dataset['focus'] = focusKey(type, 'only-facilitators', `chip:${row.id}`)
    return chip
  })
  const control = ruleSwitch(type, 'only-facilitators', ONLY_FACILITATORS, rule !== undefined, (on) => {
    send(lines, type, 'only-facilitators', on ? { kind: 'only-facilitators', ids: firstFacilitators(lines.facilitators) } : null)
  })
  return lineOf(h('span', { className: 'rule-text', textContent: ONLY_FACILITATORS }), control, h('div', { className: 'rule-chips' }, ...chips))
}

function shieldLine (lines: Lines, type: PaymentType): HTMLElement {
  const rule = ruleOf(lines.answer.rules, type, 'always-shield-through')
  const { shielding } = lines.answer
  if (shielding.length === 0) {
    const note = h('span', { className: 'rule-note muted', id: `shield-none-${type}`, textContent: NO_SHIELDING })
    const control = ruleSwitch(type, 'always-shield-through', SHIELD_THROUGH, rule !== undefined, (on) => { if (!on) send(lines, type, 'always-shield-through', null) }, rule === undefined)
    control.querySelector('input')?.setAttribute('aria-describedby', note.id)
    return lineOf(h('span', { className: 'rule-text' }, h('span', { textContent: SHIELD_THROUGH }), note), control)
  }
  const chosen = rule?.protocol ?? shielding[0]
  const protocol = h('select', { className: 'select rule-protocol' }, ...shielding.map((each) => h('option', { value: each, textContent: each, selected: each === chosen })))
  protocol.setAttribute('aria-label', `${SHIELD_THROUGH}, for ${TYPE_TITLE[type]}`)
  protocol.dataset['focus'] = focusKey(type, 'always-shield-through', 'protocol')
  protocol.onchange = () => { if (rule !== undefined) send(lines, type, 'always-shield-through', { kind: 'always-shield-through', protocol: protocol.value }) }
  const control = ruleSwitch(type, 'always-shield-through', SHIELD_THROUGH, rule !== undefined, (on) => {
    send(lines, type, 'always-shield-through', on ? { kind: 'always-shield-through', protocol: protocol.value } : null)
  })
  return lineOf(h('span', { className: 'rule-text' }, `${SHIELD_THROUGH} `, protocol), control)
}

function card (lines: Lines, type: PaymentType): HTMLElement {
  const list = h('ul', { className: 'rule-lines', role: 'list' },
    simpleLine(lines, type, 'never-custodial', NEVER_CUSTODIAL),
    feeLine(lines, type),
    offersPreferLightning(type) ? simpleLine(lines, type, 'prefer-lightning', PREFER_LIGHTNING) : null,
    facilitatorsLine(lines, type),
    shieldLine(lines, type))
  list.setAttribute('aria-label', `Rules for ${TYPE_TITLE[type]}`)
  const unread = unreadWords(lines.answer.unread, type)
  const note = unread === undefined ? null : h('p', { className: 'rule-unread', role: 'note', textContent: unread })
  return h('section', { className: 'rule-card' }, h('h4', { className: 'rule-card-title', textContent: TYPE_TITLE[type] }), note, list)
}

/** The words about a file this version does not read, and the button that sets it aside; main asks the person two presses before it does. */
function fileNote (lines: Lines): HTMLElement | null {
  const { unread } = lines.answer
  const words = fileWords(unread)
  if (words === undefined) return null
  const set = unread?.canSetAside === true
    ? h('button', { type: 'button', className: 'btn small', textContent: SET_ASIDE_RULES_LABEL, onclick: () => {
      void lines.ctx.request<Reply | undefined>('setAsidePaymentRules').then((reply) => {
        const answer: Reply = reply ?? { ok: false, reason: 'invalid-request' }
        lines.ctx.say(answer.ok || answer.reason === 'declined' ? null : refusalWords(answer.reason, answer.detail))
        lines.reload()
      })
    } })
    : null
  if (set !== null) set.dataset['key'] = 'rules-set-aside'
  return h('div', { className: 'rule-file', role: 'note' }, h('p', { className: 'rule-unread', textContent: words }), set)
}

/** The Rules part of the Payments list: a card for each payment type, over the facilitators the person has. `reload` asks for the rules again and draws them. */
export function paymentRulesSection (ctx: PageContext, answer: RulesAnswer, reload: () => void): HTMLElement {
  const facilitators = ctx.snapshot.rows.filter((row) => row.type === 'payment').sort((a, b) => a.order - b.order)
  const lines: Lines = { ctx, reload, answer, facilitators }
  return h('section', { className: 'group payment-rules' },
    h('h3', { className: 'group-head', textContent: 'Rules' }),
    h('p', { className: 'muted rules-intro', textContent: RULES_INTRO }),
    fileNote(lines),
    h('div', { className: 'rule-cards' }, ...RULE_TYPES.map((type) => card(lines, type))))
}
