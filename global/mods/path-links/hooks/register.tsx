import type { Register } from 'claude-code'

// A bare drive path (C:\... or C:/...) or home path (~\... or ~/...) in running text, not mid-word.
const PATH = /(?<![\w~])((?:[A-Za-z]:|~)[\\/][^\s`'"<>|()\[\]]*[^\s`'"<>|()\[\].,;:!?])/g
// Fenced code blocks, existing markdown links, inline code spans and bare URLs are split out of running text.
const SPLIT = /(```[\s\S]*?(?:```|$)|\[[^\]]*\]\([^)]*\)|`[^`\n]+`|\b[a-z][a-z0-9+.-]*:\/\/[^\s<>]*)/i
const ABSOLUTE = /^(?:[A-Za-z]:|~)[\\/]/
// A trailing :line, :line:col or :first-last range, kept in the label and left off the link.
const LINE = /:\d+(?::\d+|[-–]\d+)?$/

const isSpan = (part: string) => part.startsWith('`') && !part.startsWith('```')

// Inline code that could be a project-relative path: holds a separator, and is not absolute, a URL
// or a command line. Whether it names a real file is the caller's check.
function asRelative(span: string): string | undefined {
  const inner = span.slice(1, -1).trim().replace(LINE, '')
  if (ABSOLUTE.test(inner) || /^[a-z][a-z0-9+.-]*:/i.test(inner) || !/[\\/]/.test(inner)) return
  if (/[<>|"*?{}$]/.test(inner) || /(^|\s)-/.test(inner)) return
  return inner.replace(/\\/g, '/').replace(/^\.\//, '')
}

export function relativeCandidates(text: string): string[] {
  const found = new Set<string>()
  text.split(SPLIT).forEach((part, i) => {
    const rel = i % 2 && isSpan(part) ? asRelative(part) : undefined
    if (rel) found.add(rel)
  })
  return [...found]
}

// `existing` holds the relative paths known to exist under root; any other relative span stays code.
// With `withLine`, a link to a written :line or :line:col carries it as `#L<line>` or
// `#L<line>:<col>`, for openInWarp to read. A range carries its first line. Without it, links stay plain file URLs, which
// Windows opens from a ctrl+click.
export function linkify(
  text: string,
  root: string,
  home: string,
  existing: Set<string> = new Set(),
  withLine = false,
): string {
  const rootDir = root.replace(/\//g, '\\').replace(/\\$/, '')
  const rootKey = rootDir.toLowerCase() + '\\'
  const link = (label: string, abs: string, line = '') =>
    `[${label}](file:///${encodeURI(abs.replace(/\\/g, '/')).replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/#/g, '%23')}${
      withLine && line ? `#L${line.slice(1).replace(/[-–]\d+$/, '')}` : ''
    })`
  const absolute = (written: string) => {
    const file = written.replace(LINE, '')
    const abs = file.replace(/^~/, home).replace(/\//g, '\\')
    const inRoot = abs.toLowerCase().startsWith(rootKey)
    const line = written.slice(file.length)
    return link(inRoot ? abs.slice(rootKey.length).replace(/\\/g, '/') + line : written, abs, line)
  }
  return text
    .split(SPLIT)
    .map((part, i) => {
      if (i % 2 === 0) return part.replace(PATH, (_, written: string) => absolute(written))
      if (!isSpan(part)) return part
      const inner = part.slice(1, -1).trim()
      if (ABSOLUTE.test(inner)) return /[<>|"*?]/.test(inner) ? part : absolute(inner)
      const rel = asRelative(part)
      const line = inner.match(LINE)?.[0] ?? ''
      return rel && existing.has(rel) ? link(inner, `${rootDir}\\${rel.replace(/\//g, '\\')}`, line) : part
    })
    .join('')
}

// The file links linkify wrote into `text`.
export function fileLinks(text: string): string[] {
  return [...new Set([...text.matchAll(/\]\((file:\/\/\/[^)\s]+)\)/g)].map((m) => m[1] ?? ''))]
}

// The warp:// URL that opens a linkify file link in Warp's editor, at its line when it has one.
export function warpUrl(href: string): string {
  const [file = '', fragment = ''] = href.replace(/^file:\/\/\//, '').split('#')
  const path = decodeURIComponent(file).replace(/\//g, '\\')
  const [, line, column] = fragment.match(/^L(\d+)(?::(\d+))?$/) ?? []
  let url = `warp://action/open_file_editor?path=${encodeURIComponent(path)}`
  if (line) url += `&line=${line}${column ? `&column=${column}` : ''}`
  return url
}

// A miss is checked again on the next render, since the file may be written after the message
// that names it.
const knownExistingPaths = new Set<string>()

export const register: Register = (on) => {
  // Whether the session runs in Warp: there a plain click on a file link opens it in Warp's
  // editor. Elsewhere the links stay plain file URLs.
  let isInWarp = false

  on('session.start', async ($, e, next) => {
    isInWarp = (await $.env.get('TERM_PROGRAM')) === 'WarpTerminal'
    return next(e)
  })

  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    const root = await $.session.root()
    const home = (await $.env.get('USERPROFILE')) ?? ''
    const rootDir = root.replace(/[\\/]$/, '')
    await Promise.all(
      relativeCandidates(e.props.text)
        .filter((rel) => !knownExistingPaths.has(rel))
        .map(async (rel) => {
          if (await $.fs.exists(`${rootDir}\\${rel.replace(/\//g, '\\')}`).catch(() => false)) knownExistingPaths.add(rel)
        }),
    )
    const isWarp = isInWarp && e.surface === 'terminal' && !e.props.isSummary
    const text = linkify(e.props.text, root, home, knownExistingPaths, isWarp)
    const links = isWarp ? fileLinks(text) : []
    if (links.length === 0) return next({ ...e, props: { ...e.props, text } })

    const { Markdown } = $.ui.resolve(e)
    return (
      <Markdown
        key="paths"
        text={text}
        pressableLinks={links}
        onLinkPress={async (link) => {
          await $.process.run(['rundll32', 'url.dll,FileProtocolHandler', warpUrl(link.href)])
        }}
      />
    )
  })
}
