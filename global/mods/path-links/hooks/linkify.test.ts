import { test, expect } from 'claude-code/testing'
import { fileLinks, linkify, relativeCandidates, warpUrl } from './register'

test('with lines on, a link carries its line and column for Warp', () => {
  const existing = new Set(['src/Main.java'])
  const text = linkify('`src/Main.java:12:3` and C:\\x\\y.txt:4', root, home, existing, 'file-with-line')
  expect(text).toBe(
    '[src/Main.java:12:3](file:///C:/Users/PC/work/app/src/Main.java#L12:3) and [C:\\x\\y.txt:4](file:///C:/x/y.txt#L4)',
  )
  expect(fileLinks(text)).toEqual(['file:///C:/Users/PC/work/app/src/Main.java#L12:3', 'file:///C:/x/y.txt#L4'])
})

test('a file link becomes the Warp editor URL', () => {
  expect(warpUrl('file:///C:/Users/PC/work/app/src/Main.java#L12:3')).toBe(
    'warp://action/open_file_editor?path=C%3A%5CUsers%5CPC%5Cwork%5Capp%5Csrc%5CMain.java&line=12&column=3',
  )
  expect(warpUrl('file:///C:/Program%20Files/a%20%28b%29.txt')).toBe(
    'warp://action/open_file_editor?path=C%3A%5CProgram%20Files%5Ca%20(b).txt',
  )
})

const root = 'C:\\Users\\PC\\work\\app'
const home = 'C:\\Users\\PC'

test('path inside the project is labelled relative to it', () => {
  expect(linkify('see `C:\\Users\\PC\\work\\app\\src\\Main.java`.', root, home))
    .toBe('see [src/Main.java](file:///C:/Users/PC/work/app/src/Main.java).')
})

test('path outside the project keeps its full path as label', () => {
  expect(linkify('C:\\Windows\\notepad.exe', root, home))
    .toBe('[C:\\Windows\\notepad.exe](file:///C:/Windows/notepad.exe)')
})

test('home path expands for the link', () => {
  expect(linkify('~/.claude/CLAUDE.md', root, home))
    .toBe('[~/.claude/CLAUDE.md](file:///C:/Users/PC/.claude/CLAUDE.md)')
})

test('code blocks and existing links are left alone', () => {
  const text = '```\nC:\\x\\y.txt\n```\n[a](file:///C:/a.txt)'
  expect(linkify(text, root, home)).toBe(text)
})

test('relative path in backticks links when it exists', () => {
  const existing = new Set(['cards/Brynn/alts/Brynn_2.png'])
  expect(linkify('at `cards/Brynn/alts/Brynn_2.png` now', root, home, existing))
    .toBe('at [cards/Brynn/alts/Brynn_2.png](file:///C:/Users/PC/work/app/cards/Brynn/alts/Brynn_2.png) now')
})

test('relative path that does not exist stays code', () => {
  expect(linkify('`a/b`', root, home)).toBe('`a/b`')
})

test('spaces and brackets in a path are encoded', () => {
  const existing = new Set(['cards/Helen (Jab Comix)/Helen.md'])
  expect(linkify('`cards/Helen (Jab Comix)/Helen.md`', root, home, existing))
    .toBe('[cards/Helen (Jab Comix)/Helen.md](file:///C:/Users/PC/work/app/cards/Helen%20%28Jab%20Comix%29/Helen.md)')
})

test('line suffix stays in the label and off the link', () => {
  const existing = new Set(['src/Main.java'])
  expect(linkify('`src/Main.java:12`', root, home, existing))
    .toBe('[src/Main.java:12](file:///C:/Users/PC/work/app/src/Main.java)')
})

test('a line range stays in the label, and the link goes to its first line', () => {
  const existing = new Set(['src/Main.java'])
  expect(linkify('`src/Main.java:684-694` and C:\\x\\y.txt:5–9', root, home, existing))
    .toBe('[src/Main.java:684-694](file:///C:/Users/PC/work/app/src/Main.java) and [C:\\x\\y.txt:5–9](file:///C:/x/y.txt)')
  expect(linkify('`C:\\Users\\PC\\work\\app\\src\\Main.java:684-694`', root, home, existing, 'file-with-line'))
    .toBe('[src/Main.java:684-694](file:///C:/Users/PC/work/app/src/Main.java#L684)')
})

test('absolute path with spaces in backticks links whole', () => {
  expect(linkify('`C:\\Program Files\\x.txt`', root, home))
    .toBe('[C:\\Program Files\\x.txt](file:///C:/Program%20Files/x.txt)')
})

test('bare URLs are left alone', () => {
  const text = 'open https://dash.cloudflare.com/argotunnel?aud=&callback=https%3A%2F%2Fx.org%2Fa%3D or http://a.com/~me/C:/x'
  expect(linkify(text, root, home)).toBe(text)
})

test('a path after a URL still links', () => {
  expect(linkify('https://a.com then C:\\x\\y.txt', root, home))
    .toBe('https://a.com then [C:\\x\\y.txt](file:///C:/x/y.txt)')
})

test('commands, URLs and words without a separator are not candidates', () => {
  expect(relativeCandidates('`python scripts/x.py --name a` `https://a.com/b` `--slot` `docs/x.md` ```\nc/d\n```'))
    .toEqual(['docs/x.md'])
})
