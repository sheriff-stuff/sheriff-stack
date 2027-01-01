import { expect, mock, test } from 'claude-code/testing'

const REPLY = {
  plugin: 'path-links',
  surface: 'terminal',
  component: 'AssistantMessage',
  props: { text: 'See `src/Main.java`.', isFirstOfReply: true },
} as const

const LINKED = 'See [src/Main.java](file:///C:/work/app/src/Main.java).'

test('a path is looked up on each render until it is found, then not again', async ($, on) => {
  const lookups: string[] = []
  let isWritten = false
  mock.env(on, { USERPROFILE: 'C:\\Users\\PC' })
  on('session.root', () => ({ value: 'C:\\work\\app' }))
  on('fs.exists', (_, e) => {
    lookups.push(e.path)
    return { value: isWritten }
  })
  on('ui.render', { component: 'AssistantMessage' }, ($, e) => {
    const { Markdown } = $.ui.resolve(e)
    return <Markdown text={e.props.text} />
  })
  const render = async () => {
    const ui = await $.ui.mount(REPLY)
    const text = (await ui.find({ type: 'Markdown' }))?.text
    await ui.unmount()
    return text
  }

  expect(await render()).toBe(REPLY.props.text)
  expect(lookups).toEqual(['C:\\work\\app\\src\\Main.java'])

  isWritten = true
  expect(await render()).toBe(LINKED)
  expect(lookups).toHaveLength(2)

  expect(await render()).toBe(LINKED)
  expect(lookups).toHaveLength(2)
})
