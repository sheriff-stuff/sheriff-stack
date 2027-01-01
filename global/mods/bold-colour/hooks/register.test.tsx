import { expect, test } from 'claude-code/testing'

import { segments } from './register'

const REPLY = {
  plugin: 'bold-colour',
  surface: 'terminal',
  component: 'AssistantMessage',
} as const

test('a line with a bold term is split into coloured parts', () => {
  const list = segments('Intro text.\n\n- **Done:** the tests pass.\n\n```\n**not bold in code**\n```')
  expect(list.map((s) => s.kind)).toEqual(['markdown', 'blank', 'line', 'blank', 'markdown'])
  const line = list[2]
  expect(line?.kind === 'line' && line.marker).toBe('- ')
  expect(line?.kind === 'line' && line.parts.map((p) => [p.kind, p.isBold])).toEqual([['text', true], ['text', false]])
})

test('table rows, quotes and bold inside code are left to Markdown', () => {
  for (const line of ['| **a** | b |', '> **a** b', 'run `**a**` now']) {
    expect(segments(line)).toEqual([{ kind: 'markdown', text: line }])
  }
})

test('a bold link keeps its address and is marked bold', () => {
  const list = segments('- Read the **[docs](https://example.com/a)** for more.')
  const line = list[0]
  expect(line?.kind === 'line' && line.parts[1]).toEqual({ kind: 'link', text: 'docs', href: 'https://example.com/a', isBold: true })
})

test('a reply with bold is drawn by the mod', async ($) => {
  const ui = await $.ui.mount({ ...REPLY, props: { text: 'Plain.\n\n**Key** point.', isFirstOfReply: true } })
  expect(await ui.find({ type: 'Text', text: 'Key' })).toBeDefined()
  await ui.unmount()
})

test('a reply without bold is left to the engine', async ($) => {
  const ui = await $.ui.mount({ ...REPLY, props: { text: 'Nothing bold here.', isFirstOfReply: true } })
  expect(await ui.find({ type: 'Text', text: '● ' })).toBeUndefined()
  await ui.unmount()
})
