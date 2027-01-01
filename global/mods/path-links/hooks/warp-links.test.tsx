import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const PLAIN = '[C:\\x\\y.txt:12:3](file:///C:/x/y.txt)'
const WITH_LINE = '[C:\\x\\y.txt:12:3](file:///C:/x/y.txt#L12:3)'

type Reply = { terminalProgram: string; surface: 'terminal' | 'desktop'; isSummary?: true }

async function mountReply($: Engine, on: On, { terminalProgram, surface, isSummary }: Reply) {
  mock.env(on, { TERM_PROGRAM: terminalProgram, USERPROFILE: 'C:\\Users\\PC' })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: 'C:\\work\\app' }))
  on('ui.render', { component: 'AssistantMessage' }, ($, e) => {
    const { Markdown } = $.ui.resolve(e)
    return <Markdown text={e.props.text} />
  })
  await $.session.start({ cwd: 'C:\\work\\app', surface, isInteractive: true })
  return $.ui.mount({
    plugin: 'path-links',
    surface,
    component: 'AssistantMessage',
    props: { text: 'C:\\x\\y.txt:12:3', isFirstOfReply: true, ...(isSummary && { isSummary }) },
  })
}

test('a link in Warp carries its line, and a click opens the file there', async ($, on) => {
  const commands: (readonly string[])[] = []
  on('process.run', (_, e) => {
    commands.push(e.argv)
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const ui = await mountReply($, on, { terminalProgram: 'WarpTerminal', surface: 'terminal' })
  expect((await ui.find({ type: 'Markdown' }))?.text).toBe(WITH_LINE)

  await ui.press({ key: 'paths', link: { href: 'file:///C:/x/y.txt#L12:3' } })
  expect(commands).toEqual([
    ['rundll32', 'url.dll,FileProtocolHandler', 'warp://action/open_file_editor?path=C%3A%5Cx%5Cy.txt&line=12&column=3'],
  ])
  await ui.unmount()
})

const PLAIN_CASES: [string, Reply][] = [
  ['another terminal', { terminalProgram: 'vscode', surface: 'terminal' }],
  ['the desktop app', { terminalProgram: 'WarpTerminal', surface: 'desktop' }],
  ['a summary in Warp', { terminalProgram: 'WarpTerminal', surface: 'terminal', isSummary: true }],
]

for (const [name, reply] of PLAIN_CASES) {
  test(`a link in ${name} leaves its line off`, async ($, on) => {
    const ui = await mountReply($, on, reply)
    expect((await ui.find({ type: 'Markdown' }))?.text).toBe(PLAIN)
    await ui.unmount()
  })
}
