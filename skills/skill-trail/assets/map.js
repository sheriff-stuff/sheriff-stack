// One skill, as data for the map page. scripts/build.mjs puts this file into the page.
// It runs before the page exists, so touch the page only inside a custom block's render().
// Put a custom block's state and functions above MAP.
// Row, note, card, line and chip text takes **bold** and `code`.

/**
 * @typedef {object} SkillMap
 * @property {string} title
 * @property {string} lede           What the skill does, in one line.
 * @property {Part[]} parts
 * @property {boolean} [ordered]     false when the parts are topics with no order. Default true.
 * @property {number} [firstNumber]  The number of the first step, when the skill does not count from 1.
 * @property {FileEntry[]} [files]   Leave out when the skill writes none.
 * @property {string} [filesTitle]   Where the files go, such as 'Temp folder'. Default 'Files'.
 * @property {string} [css]          Styles for custom blocks. The light series colors are hard to read as text;
 *                                   var(--ink) and var(--ink2) are the text colors. Other variables: --muted, --hair,
 *                                   --axis, --surface, --accent, --wash, --crit.
 *
 * @typedef {object} Part            One box in the strip. The reader sees one part at a time.
 * @property {string} name           It sits in a small box.
 * @property {Who} [who]             Who does most of it. Leave out when the part is not an action.
 * @property {boolean} [always]      true for a rule that holds through the whole run. It gets no step number.
 * @property {Row[]} rows            A few short lines.
 * @property {Block[]} [blocks]
 *
 * @typedef {'you' | 'agent' | 'script'} Who
 *   you: the person answers or decides. agent: the model does it, so two runs can differ. script: fixed code.
 *
 * @typedef {[label: string, text: string, kind?: 'limit' | 'gap']} Row
 *   A short label and one short sentence.
 *   limit: a known fault or cap. gap: something the reader needs that the skill's files do not settle.
 *
 * @typedef {object} FileEntry       A file the skill writes. It appears at the part that first writes it.
 * @property {string} name
 * @property {string} [desc]
 * @property {number} part           Index into parts, from 0.
 *
 * @typedef {CardsBlock | FlowBlock | GridBlock | CustomBlock} Block
 *   Each block also takes title?: string, and note?: string for one line under it.
 *
 * @typedef {object} CardsBlock      Things of one kind, side by side: options, rubrics, modes.
 * @property {'cards'} type
 * @property {Card[]} cards
 * @typedef {object} Card
 * @property {string} title
 * @property {Color} [color]
 * @property {string} [text]
 * @property {[label: string, value?: string, bad?: 'bad'][]} [lines]  A list, or a small table. 'bad' marks a failing value.
 * @property {string[]} [chips]
 * @property {number} [pick]         Index of the default chip.
 *
 * @typedef {object} FlowBlock       What leads to what.
 * @property {'flow'} type
 * @property {string[][]} chains     Each chain is a row of boxes joined by arrows.
 * @property {string[]} [between]    between[i] labels the drop from chain i to chain i + 1.
 *
 * @typedef {object} GridBlock       Many items against a few checks, such as the results of a real run.
 * @property {'grid'} type
 * @property {string[]} cols
 * @property {string} [colsLabel]
 * @property {string} [endLabel]
 * @property {GridRow[]} rows
 * @property {[mark: Mark, text: string][]} [legend]
 * @typedef {object} GridRow
 * @property {string} name
 * @property {Color} [color]
 * @property {(Mark | [mark: Mark, value: string, about?: string])[]} cells  One for each col. The long form adds a tooltip:
 *                                   value in bold, then about. With the mark 'text', the cell shows value.
 * @property {string} [end]          The last column: a total or an average.
 * @property {boolean} [sum]         A summary row, under a heavier line.
 * @typedef {'full' | 'part' | 'ring' | 'x' | 'skip' | 'text' | ''} Mark
 *   full: large dot. part: small dot. ring: empty circle. x: red cross, a failure. skip: a dash, not counted.
 *
 * @typedef {object} CustomBlock     The thing that text explains worst, as something the reader operates.
 * @property {'custom'} type
 * @property {(box: HTMLElement, h: Helpers) => void} render  Runs each time the part opens, so keep state outside it.
 * @property {(() => void)[]} [shots]  Each one puts the block in another state, such as a moved slider. The build takes
 *                                   one more screenshot after each, because a part's screenshot shows only the first state.
 * @typedef {object} Helpers
 * @property {(tag: string, className?: string, text?: string) => HTMLElement} el
 * @property {(parent: HTMLElement, text: string) => HTMLElement} rich  Appends text with **bold** and `code` to parent.
 * @property {(n: Color) => string} color
 * @property {(n: Color) => HTMLElement} swatch
 * @property {(node: HTMLElement, lines: () => [value: string, about?: string]) => void} hover  A tooltip: value in bold, then about.
 * @property {(o: {value: number, min?: number, max?: number, step?: number, color?: Color, label?: string,
 *             onInput?: (v: number) => void}) => HTMLInputElement & {set(v: number): void}} slider
 *   Returns the input to append. It shows no number, and is at most 360px wide unless you set its style.maxWidth.
 *   label is its name for screen readers.
 * @property {(options: string[], index: number, onPick: (i: number) => void) => HTMLElement & {set(i: number): void}} pick
 *   A row of buttons for a few fixed states. It marks the picked button itself.
 *
 * @typedef {1 | 2 | 3 | 4 | 5 | 6 | 7 | 8} Color
 *   A series color: 1 blue, 2 orange, 3 aqua, 4 yellow, 5 pink, 6 green, 7 violet, 8 red. Each color is checked
 *   against the next number, so that color-blind readers can tell neighbors apart.
 */

/** @type {SkillMap} */
const MAP = {
  title: '',
  lede: '',
  parts: [],
};
