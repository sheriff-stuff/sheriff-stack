import type { Register } from 'claude-code'

const PATH = /(?<![\w~])((?:[A-Za-z]:|~)[\\/][^\s`'"<>|()\[\]]*[^\s`'"<>|()\[\].,;:!?])/g
const SPLIT = /(```[\s\S]*?(?:```|$)|\[[^\]]*\]\([^)]*\)|`[^`\n]+`|\b[a-z][a-z0-9+.-]*:\/\/[^\s<>]*)/i
const ABSOLUTE = /^(?:[A-Za-z]:|~)[\\/]/
const LINE = /:\d+(?::\d+|[-–]\d+)?$/

const isSpan = (part: string) => part.startsWith('`') && !part.startsWith('```')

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

// 'file-with-line' is only for links that warpUrl handles: Windows reads `#L12` as part of the
// file name, so a plain link to most file types would not open.
export type LinkStyle = 'file' | 'file-with-line'

export function linkify(
  text: string,
  root: string,
  home: string,
  existing: Set<string> = new Set(),
  style: LinkStyle = 'file',
): string {
  const rootDir = root.replace(/\//g, '\\').replace(/\\$/, '')
  const rootKey = rootDir.toLowerCase() + '\\'
  const link = (label: string, abs: string, line = '') =>
    `[${label}](file:///${encodeURI(abs.replace(/\\/g, '/')).replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/#/g, '%23')}${
      style === 'file-with-line' && line ? `#L${line.slice(1).replace(/[-–]\d+$/, '')}` : ''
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

export function fileLinks(text: string): string[] {
  return [...new Set([...text.matchAll(/\]\((file:\/\/\/[^)\s]+)\)/g)].map((m) => m[1] ?? ''))]
}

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
    const text = linkify(e.props.text, root, home, knownExistingPaths, isWarp ? 'file-with-line' : 'file')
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
