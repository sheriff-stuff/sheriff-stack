import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

// One calm colour for bold terms: a soft gold, which stands out on a blue
// background without looking like an error or a warning.
const GOLD = '#FFD75F'

const isOff = atom({ plugin: 'bold-colour', key: 'isOff' } as const, false)

// Inline parts of a line: code spans, bold terms and links. Anything else is plain text.
const INLINE = /(`[^`\n]+`|\*\*(?=\S)[^\n]+?(?<=\S)\*\*|\[[^\]\n]+\]\([^)\s]+\))/
const BOLD = /\*\*(?=\S)[^\n]+?(?<=\S)\*\*/
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const HEADING = /^#{1,6}\s+(.*)$/

// `isBold` marks a part inside a bold term, so a bold link or bold code is coloured too.
export type Part = { kind: 'text' | 'code' | 'link'; text: string; href?: string; isBold?: boolean }
export type Segment =
  | { kind: 'markdown'; text: string }
  | { kind: 'blank' }
  | { kind: 'line'; marker: string; isHeading: boolean; parts: Part[] }

// A line this mod draws itself: it has a bold term outside code, and is not a
// table row or a quote, which Markdown draws better.
function hasBold(line: string): boolean {
  if (/^\s*[|>]/.test(line)) return false
  return BOLD.test(line.replace(/`[^`\n]+`/g, ''))
}

export function parts(text: string, isBold = false): Part[] {
  return text
    .split(INLINE)
    .filter((piece) => piece !== '')
    .flatMap((piece): Part[] => {
      if (piece.startsWith('`')) return [{ kind: 'code', text: piece.slice(1, -1), isBold }]
      if (piece.startsWith('**')) return parts(piece.slice(2, -2), true)
      const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(piece)
      if (link) return [{ kind: 'link', text: link[1] ?? piece, href: link[2] ?? '', isBold }]
      return [{ kind: 'text', text: piece, isBold }]
    })
}

// Splits a reply into Markdown runs, blank lines, and lines with bold terms.
// Lines inside a code fence always stay Markdown.
export function segments(text: string): Segment[] {
  const out: Segment[] = []
  let run: string[] = []
  let inFence = false
  const flush = () => {
    if (run.length) out.push({ kind: 'markdown', text: run.join('\n') })
    run = []
  }
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
    if (inFence || /^\s*(```|~~~)/.test(line) || !hasBold(line)) {
      if (!inFence && line.trim() === '') {
        flush()
        out.push({ kind: 'blank' })
      } else run.push(line)
      continue
    }
    flush()
    const list = LIST.exec(line)
    const heading = HEADING.exec(line)
    if (list) out.push({ kind: 'line', marker: `${list[1] ?? ''}${list[2] ?? ''} `, isHeading: false, parts: parts(list[3] ?? '') })
    else if (heading) out.push({ kind: 'line', marker: '', isHeading: true, parts: parts(heading[1] ?? '') })
    else out.push({ kind: 'line', marker: '', isHeading: false, parts: parts(line) })
  }
  flush()
  // Drop blank lines at the start and end, and runs of more than one.
  return out.filter((s, i) => s.kind !== 'blank' || (i > 0 && i < out.length - 1 && out[i - 1]?.kind !== 'blank'))
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'bold-colour',
      description: 'Turn the colour on bold terms in replies on or off',
    })
    return next(e)
  })

  on('command.run', { command: 'bold-colour' }, async ($) => {
    let nowOff = false
    await update($, isOff, (off) => (nowOff = !off))
    return { text: nowOff ? 'Bold colour is off.' : 'Bold colour is on.' }
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const off = await read($, isOff)
    if (off || e.surface !== 'terminal' || e.props.isSummary) return next(e)
    const list = segments(e.props.text)
    if (!list.some((s) => s.kind === 'line')) return next(e)

    const { Box, Text, Markdown, Link } = $.ui.resolve(e)
    const drawPart = (p: Part, i: number) => {
      // A bold part is gold whatever its kind; code that isn't bold keeps the code colour.
      const color = p.isBold ? GOLD : p.kind === 'code' ? 'permission' : undefined
      const text = <Text key={`p${i}`} bold={p.isBold} color={color}>{p.text}</Text>
      if (p.kind === 'link') return <Link key={`p${i}`} href={p.href ?? ''}>{text}</Link>
      return text
    }
    const rows = list.map((s, i) => {
      if (s.kind === 'markdown') return <Markdown key={`s${i}`} text={s.text} />
      if (s.kind === 'blank') return <Text key={`s${i}`}> </Text>
      return (
        <Box key={`s${i}`} flexDirection="row">
          {s.marker ? <Text>{s.marker}</Text> : null}
          <Text bold={s.isHeading}>{s.parts.map(drawPart)}</Text>
        </Box>
      )
    })
    return (
      <Box flexDirection="row">
        <Text>{e.props.isFirstOfReply ? '● ' : '  '}</Text>
        <Box flexDirection="column">{rows}</Box>
      </Box>
    )
  })
}
