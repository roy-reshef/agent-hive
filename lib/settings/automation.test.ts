import { describe, expect, it } from 'vitest'
import type { AutomationSetting } from '@/types/automation'
import { aboveDefaultText, choiceLabel, choiceWarning, fieldText, groupSettings, inactiveReason, parseField, rowWarning, splitSettings } from './automation'

const setting = (over: Partial<AutomationSetting>): AutomationSetting => ({
  key: 'k', group: 'G', label: 'L', note: '', kind: 'number', default: 2, value: 2, ...over,
})

describe('parseField', () => {
  it('reads a number in range, and refuses other text', () => {
    const limit = setting({ min: 1, max: 10 })
    expect(parseField(limit, ' 3 ')).toBe(3)
    expect(parseField(limit, '2.5')).toBe(2.5)
    expect(parseField(limit, '0')).toBe('invalid')
    expect(parseField(limit, '11')).toBe('invalid')
    expect(parseField(limit, '3x')).toBe('invalid')
    expect(parseField(limit, '')).toBe('invalid')
  })

  it('trims a short text, and keeps a prompt as written', () => {
    expect(parseField(setting({ kind: 'text', default: '', value: '' }), ' a/{item} ')).toBe('a/{item}')
    expect(parseField(setting({ kind: 'prompt', default: '', value: '' }), ' Look \n')).toBe(' Look \n')
  })
})

describe('aboveDefaultText', () => {
  it('warns only for a limit above its default', () => {
    expect(aboveDefaultText(setting({ guard: true, value: 3, unit: 'min' }))).toBe('Above the default of 2 min')
    expect(aboveDefaultText(setting({ guard: true, value: 3 }))).toBe('Above the default of 2')
    expect(aboveDefaultText(setting({ guard: true, value: 1 }))).toBeNull()
    expect(aboveDefaultText(setting({ value: 3 }))).toBeNull()
  })
})

describe('choiceWarning', () => {
  it('warns only while the risky choice is the value', () => {
    const mode = (value: string) => setting({ kind: 'mode', default: 'dontAsk', value, warnings: { bypassPermissions: 'No checks.' } })
    expect(choiceWarning(mode('bypassPermissions'))).toBe('No checks.')
    expect(choiceWarning(mode('dontAsk'))).toBeNull()
    expect(choiceWarning(setting({ value: 3 }))).toBeNull()
  })
})

describe('inactiveReason', () => {
  it('gives the reason only while the other setting has the value', () => {
    const amount = setting({ key: 'code.maxBudgetUsd', inactiveWhen: { key: 'code.costCap', value: false, reason: 'Cost cap is off.' } })
    const capOff = setting({ key: 'code.costCap', kind: 'switch', default: false, value: false })
    expect(inactiveReason(amount, [capOff, amount])).toBe('Cost cap is off.')
    expect(inactiveReason(amount, [{ ...capOff, value: true }, amount])).toBeNull()
    expect(inactiveReason(capOff, [capOff, amount])).toBeNull()
  })
})

describe('rowWarning', () => {
  it('gives the choice warning, else the limit warning, and none while the setting has no effect', () => {
    const cap = setting({ key: 'code.costCap', kind: 'switch', default: false, value: false })
    const amount = setting({ key: 'code.maxBudgetUsd', guard: true, value: 30, inactiveWhen: { key: 'code.costCap', value: false, reason: 'Off.' } })
    const mode = setting({ key: 'code.permissionMode', kind: 'mode', default: 'dontAsk', value: 'bypassPermissions', warnings: { bypassPermissions: 'No checks.' } })
    expect(rowWarning(amount, [cap, amount])).toBeNull()
    expect(rowWarning(amount, [{ ...cap, value: true }, amount])).toBe('Above the default of 2')
    expect(rowWarning(mode, [mode])).toBe('No checks.')
  })
})

describe('splitSettings', () => {
  it('puts the agents apart, each agent as one group, in page order', () => {
    const parts = splitSettings([
      setting({ key: 'enabled', group: 'Loop' }),
      setting({ key: 'work.prompt', group: 'Work agent', agent: true }),
      setting({ key: 'git.branchPattern', group: 'Git' }),
      setting({ key: 'plan.model', group: 'Plan', agent: true }),
    ])
    expect(parts.factory.map((each) => each.group)).toEqual(['Loop', 'Git'])
    expect(parts.agents.map((each) => [each.group, each.settings.map((s) => s.key)])).toEqual([['Work agent', ['work.prompt']], ['Plan', ['plan.model']]])
  })
})

describe('groupSettings', () => {
  it('keeps the order and puts neighbors of one group together', () => {
    const groups = groupSettings([setting({ key: 'a', group: 'Loop' }), setting({ key: 'b', group: 'Loop' }), setting({ key: 'c', group: 'Plan' })])
    expect(groups.map((each) => [each.group, each.settings.map((s) => s.key)])).toEqual([['Loop', ['a', 'b']], ['Plan', ['c']]])
  })
})

describe('fieldText and choiceLabel', () => {
  it('shows a value as text, and the empty model as the profile model', () => {
    expect(fieldText(2.5)).toBe('2.5')
    expect(fieldText(true)).toBe('true')
    expect(choiceLabel('')).toBe("Profile's model")
    expect(choiceLabel('haiku')).toBe('haiku')
    expect(choiceLabel('bypassPermissions')).toBe('Allow all tools, no checks (bypassPermissions)')
  })
})
