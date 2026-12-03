#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = [
  'Usage: node scripts/build.mjs --skill SKILL_DIR [--open]',
  '       node scripts/build.mjs MAP_FILE [--out DIR] [--open] [--no-shots] [--browser PATH]',
  '',
  '--skill finds or makes the folder that holds the map and page of one skill, and prints { map, page, commit }.',
  'The folder is ~/.skill-trail/NAME-HASH. HASH comes from the contents of the files in SKILL_DIR, so a skill',
  'that changes gets a blank map in another folder. page is the finished page for the skill\'s files as they',
  'are now, or null. commit is the commit of the skill\'s repo when the folder was made, or null outside git.',
  '',
  'With MAP_FILE, builds DIR/page.html from the map. Checks the map, loads the page in headless Chrome',
  'or Edge, and writes one screenshot of each part to DIR/shots, plus one for each entry in a custom',
  'block\'s shots. Prints one JSON object: { page, errors, warnings, shots, sheet, changed }.',
  'shots is the folder of screenshots. sheet is one image of them all. changed names the screenshots',
  'that differ from the build before.',
  '',
  'Options:',
  '  --out DIR       Where to write (default: the folder of MAP_FILE)',
  '  --open          Open the page in the default browser when there are no errors. A build with --open and',
  '                  no errors marks the page as finished. With --skill, opens the finished page.',
  '  --no-shots      Skip the browser check and the screenshots',
  '  --browser PATH  Chrome or Edge to use (default: found automatically)',
  '',
  'Exit codes: 0 no errors, 1 the map or the page has errors, 2 bad arguments.',
].join('\n');

const LIMITS = { parts: 8, rows: 6, lines: 2, height: 1600 };
const MAP_FIELDS = ['title', 'lede', 'parts', 'ordered', 'firstNumber', 'files', 'filesTitle', 'css'];
const PART_FIELDS = ['name', 'who', 'kind', 'number', 'rows', 'blocks'];
const PART_KINDS = ['step', 'rule', 'run'];
const WHO = ['you', 'agent', 'script'];
const BLOCK_TYPES = ['cards', 'flow', 'grid', 'custom'];
const MARKS = ['full', 'part', 'ring', 'x', 'skip', 'text', ''];
const ROW_KINDS = ['limit', 'gap'];
const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets');

function fail(code, message) {
  process.stderr.write(message + '\n');
  process.exit(code);
}

// Git Bash gives /c/Users/... where Node expects C:/Users/...
const native = (p) => (process.platform === 'win32' ? p.replace(/^\/([a-zA-Z])\//, '$1:/') : p);

function parseArgs(argv) {
  const args = { open: false, shots: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { process.stdout.write(HELP + '\n'); process.exit(0); }
    else if (a === '--open') args.open = true;
    else if (a === '--no-shots') args.shots = false;
    else if (a === '--out' || a === '--browser' || a === '--skill') {
      if (!argv[i + 1]) fail(2, 'Error: ' + a + ' needs a value.\n\n' + HELP);
      args[a.slice(2)] = native(argv[++i]);
    } else if (a.startsWith('--')) fail(2, 'Error: unknown option ' + a + '.\n\n' + HELP);
    else if (!args.map) args.map = native(a);
    else fail(2, 'Error: give one MAP_FILE. Received a second: ' + a + '\n\n' + HELP);
  }
  if (!args.skill === !args.map) fail(2, 'Error: give --skill SKILL_DIR or a MAP_FILE, not both.\n\n' + HELP);
  return args;
}

// The files of a skill, as one hash. Names that start with a dot, and folders that tools fill, are not the skill.
function skillHash(dir) {
  const hash = crypto.createHash('sha1');
  const walk = (rel) => {
    for (const name of fs.readdirSync(path.join(dir, rel)).sort()) {
      if (name.startsWith('.') || name === 'node_modules' || name === '__pycache__') continue;
      const at = rel ? rel + '/' + name : name;
      const stat = fs.statSync(path.join(dir, at), { throwIfNoEntry: false });
      if (stat && stat.isDirectory()) walk(at);
      else if (stat && stat.isFile()) hash.update(at + '\0').update(fs.readFileSync(path.join(dir, at))).update('\0');
    }
  };
  walk('');
  return hash.digest('hex').slice(0, 12);
}

function skillCommit(dir) {
  const git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  const head = git('rev-parse', '--short', 'HEAD');
  if (head.status !== 0) return null;
  return head.stdout.trim() + (git('status', '--porcelain', '--', '.').stdout.trim() ? ', plus changes that are not committed' : '');
}

const readTrail = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

function openPage(page) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', page]]
    : process.platform === 'darwin' ? ['open', [page]] : ['xdg-open', [page]];
  spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore' }).unref();
}

function forSkill(args) {
  let skill = path.resolve(args.skill);
  if (fs.statSync(skill, { throwIfNoEntry: false })?.isFile()) skill = path.dirname(skill);
  if (!fs.existsSync(path.join(skill, 'SKILL.md'))) fail(2, 'Error: no SKILL.md in ' + skill + '. Give the folder that holds the skill\'s SKILL.md.');
  const dir = path.join(os.homedir(), '.skill-trail', path.basename(skill).replace(/[^\w.-]+/g, '-') + '-' + skillHash(skill));
  const map = path.join(dir, 'map.js'), trailFile = path.join(dir, 'trail.json'), pageFile = path.join(dir, 'page.html');
  fs.mkdirSync(dir, { recursive: true });
  let trail = readTrail(trailFile);
  if (!trail) {
    trail = { skill, commit: skillCommit(skill), finished: false };
    fs.writeFileSync(trailFile, JSON.stringify(trail, null, 2) + '\n');
  }
  if (!fs.existsSync(map)) writeBlankMap(map);
  const page = trail.finished && fs.existsSync(pageFile) ? pageFile : null;
  if (page && args.open) openPage(page);
  process.stdout.write(JSON.stringify({ map, page, commit: trail.commit }, null, 2) + '\n');
}

function writeBlankMap(map) {
  const header = [
    '// The build warns past ' + LIMITS.parts + ' parts, ' + LIMITS.rows + ' rows in a part, ' + LIMITS.lines + ' lines in a row, one line in a flow row,',
    '// and ' + LIMITS.height + 'px of part height. A warning names what the reader loses. A row that drops a condition makes the',
    '// page wrong, so a detail that does not fit a row goes in a note or a block.',
  ].join('\n');
  fs.writeFileSync(map, header + '\n' + fs.readFileSync(path.join(ASSETS, 'map.js'), 'utf8'));
}

const isText = (v) => typeof v === 'string' && v.trim() !== '';
const oneOf = (list) => list.map((x) => JSON.stringify(x)).join(', ');

function validate(map) {
  const errors = [], warnings = [];
  const unknown = (where, obj, fields) => {
    for (const key of Object.keys(obj)) if (!fields.includes(key)) errors.push(where + ' has an unknown field: ' + key + '. Its fields: ' + fields.join(', ') + '.');
  };
  if (!map || typeof map !== 'object') return { errors: ['MAP must be an object.'], warnings };
  unknown('MAP', map, MAP_FIELDS);
  if (!isText(map.title)) errors.push('title must be a non-empty string.');
  if (!isText(map.lede)) errors.push('lede must be a non-empty string.');
  if (!Array.isArray(map.parts) || !map.parts.length) return { errors: errors.concat('parts must be a non-empty array.'), warnings };
  if (map.parts.length > LIMITS.parts) warnings.push(map.parts.length + ' parts. Past ' + LIMITS.parts + ', the reader cannot take in the strip at a glance.');

  const isStep = (p) => p && (p.kind == null || p.kind === 'step');
  map.parts.forEach((p, i) => {
    const at = 'parts[' + i + ']';
    if (!p || typeof p !== 'object') { errors.push(at + ' must be an object.'); return; }
    unknown(at, p, PART_FIELDS);
    if (!isText(p.name)) errors.push(at + '.name must be a non-empty string.');
    if (p.kind != null && !PART_KINDS.includes(p.kind)) errors.push(at + '.kind must be one of: ' + oneOf(PART_KINDS) + '. Received: ' + JSON.stringify(p.kind));
    if (p.number != null && typeof p.number !== 'string' && typeof p.number !== 'number') errors.push(at + '.number must be a string or a number.');
    if (map.ordered !== false && !isStep(p) && map.parts.slice(0, i).some(isStep) && map.parts.slice(i + 1).some(isStep)) warnings.push(at + ' is not a step and sits between two steps, so the strip loses the arrow between them.');
    if (p.who != null && !WHO.includes(p.who)) errors.push(at + '.who must be one of: ' + oneOf(WHO) + '. Received: ' + JSON.stringify(p.who));
    if (!Array.isArray(p.rows)) errors.push(at + '.rows must be an array.');
    else {
      if (p.rows.length > LIMITS.rows) warnings.push(at + ' has ' + p.rows.length + ' rows. Past ' + LIMITS.rows + ', a part reads as a wall of text.');
      if (p.rows.length < 3 && !(Array.isArray(p.blocks) && p.blocks.length)) warnings.push(at + ' has ' + p.rows.length + ' rows and no block, so the reader clicks for little.');
      p.rows.forEach((r, j) => {
        const ra = at + '.rows[' + j + ']';
        if (!Array.isArray(r) || !isText(r[0]) || !isText(r[1])) { errors.push(ra + ' must be [label, text] or [label, text, kind].'); return; }
        if (r[2] != null && !ROW_KINDS.includes(r[2])) errors.push(ra + '[2] must be one of: ' + oneOf(ROW_KINDS) + ', or absent. Received: ' + JSON.stringify(r[2]));
      });
    }
    if (p.blocks != null && !Array.isArray(p.blocks)) errors.push(at + '.blocks must be an array.');
    (Array.isArray(p.blocks) ? p.blocks : []).forEach((b, j) => {
      const ba = at + '.blocks[' + j + ']';
      if (!b || !BLOCK_TYPES.includes(b.type)) { errors.push(ba + '.type must be one of: ' + oneOf(BLOCK_TYPES) + '. Received: ' + JSON.stringify(b && b.type)); return; }
      if (b.type === 'cards') {
        if (!Array.isArray(b.cards) || !b.cards.length) { errors.push(ba + '.cards must be a non-empty array.'); return; }
        b.cards.forEach((c, k) => {
          const ca = ba + '.cards[' + k + ']';
          if (!isText(c.title)) errors.push(ca + '.title must be a non-empty string.');
          if (c.lines != null && !(Array.isArray(c.lines) && c.lines.every((l) => Array.isArray(l) && isText(l[0])))) errors.push(ca + '.lines must be an array of [label], [label, value] or [label, value, "bad"].');
          if (c.chips != null && !(Array.isArray(c.chips) && c.chips.every(isText))) errors.push(ca + '.chips must be an array of strings.');
        });
      }
      if (b.type === 'flow' && !(Array.isArray(b.chains) && b.chains.length && b.chains.every((c) => Array.isArray(c) && c.length && c.every(isText)))) errors.push(ba + '.chains must be an array of arrays of strings.');
      if (b.type === 'grid') {
        if (!Array.isArray(b.cols) || !b.cols.length) { errors.push(ba + '.cols must be a non-empty array.'); return; }
        if (!Array.isArray(b.rows) || !b.rows.length) { errors.push(ba + '.rows must be a non-empty array.'); return; }
        b.rows.forEach((r, k) => {
          const ga = ba + '.rows[' + k + ']';
          if (!isText(r.name)) errors.push(ga + '.name must be a non-empty string.');
          if (!Array.isArray(r.cells) || r.cells.length !== b.cols.length) { errors.push(ga + '.cells must have one entry for each of the ' + b.cols.length + ' cols.'); return; }
          r.cells.forEach((c, m) => {
            const kind = Array.isArray(c) ? c[0] : c;
            if (kind === 'text' && !(Array.isArray(c) && isText(c[1]))) errors.push(ga + '.cells[' + m + '] must be ["text", value].');
            if (!MARKS.includes(kind)) errors.push(ga + '.cells[' + m + '] mark must be one of: ' + oneOf(MARKS) + '. Received: ' + JSON.stringify(kind));
          });
        });
      }
      if (b.type === 'custom' && typeof b.render !== 'function') errors.push(ba + '.render must be a function (box, h) => {}.');
      if (b.type === 'custom' && b.shots != null && !(Array.isArray(b.shots) && b.shots.every((f) => typeof f === 'function'))) errors.push(ba + '.shots must be an array of functions.');
    });
  });

  if (map.files != null && !Array.isArray(map.files)) errors.push('files must be an array.');
  (Array.isArray(map.files) ? map.files : []).forEach((f, i) => {
    if (!isText(f.name)) errors.push('files[' + i + '].name must be a non-empty string.');
    if (!Number.isInteger(f.part) || f.part < 0 || f.part >= map.parts.length) errors.push('files[' + i + '].part must be the index (from 0) of the part that first writes the file. Received: ' + JSON.stringify(f.part));
  });
  return { errors, warnings };
}

function findBrowser(given) {
  if (given) return fs.existsSync(given) ? given : null;
  const env = process.env, list = [];
  if (process.platform === 'win32') {
    for (const root of [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA]) {
      if (!root) continue;
      list.push(path.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
    }
  } else if (process.platform === 'darwin') {
    list.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium');
  } else {
    for (const dir of (env.PATH || '').split(path.delimiter)) {
      for (const name of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge']) list.push(path.join(dir, name));
    }
  }
  return list.find((p) => fs.existsSync(p)) || null;
}

const PROBE = [
  '<script>(function () {',
  '  var out = { errors: [], heights: [], wide: [], long: [], flows: [], shots: [], rows: 1 };',
  '  try {',
  '    if (!TRAIL.go) throw new Error("The page script did not start. " + TRAIL.errors.join(" "));',
  '    var tops = {};',
  '    Array.prototype.forEach.call(document.getElementById("strip").children, function (li) { tops[li.offsetTop] = 1; });',
  '    out.rows = Object.keys(tops).length;',
  '    for (var i = 0; i < TRAIL.count; i++) {',
  '      TRAIL.go(i);',
  '      out.heights.push(document.documentElement.scrollHeight);',
  '      if (document.documentElement.scrollWidth > window.innerWidth + 1) out.wide.push(i);',
  '      Array.prototype.forEach.call(document.querySelectorAll("#detail dl > dd"), function (dd, j) {',
  '        var cs = getComputedStyle(dd);',
  '        var lines = Math.round((dd.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight));',
  '        if (lines > ' + LIMITS.lines + ') out.long.push([i, j, lines]);',
  '      });',
  '      Array.prototype.forEach.call(document.querySelectorAll("#detail .block"), function (block, j) {',
  '        Array.prototype.forEach.call(block.querySelectorAll(".chain"), function (chain, k) {',
  '          if (chain.offsetHeight > chain.firstElementChild.offsetHeight * 1.5) out.flows.push([i, j, k]);',
  '        });',
  '      });',
  '    }',
  '    MAP.parts.forEach(function (p, i) {',
  '      (p.blocks || []).forEach(function (b, j) {',
  '        (b.shots || []).forEach(function (f, k) {',
  '          TRAIL.shoot(i, j, k);',
  '          out.shots.push({ part: i, id: j + "." + k, height: document.documentElement.scrollHeight });',
  '        });',
  '      });',
  '    });',
  '    out.errors = TRAIL.errors.slice();',
  '  } catch (e) { out.errors.push(String(e && e.message || e)); }',
  '  var pre = document.createElement("pre"); pre.id = "trail-check"; pre.textContent = JSON.stringify(out);',
  '  document.body.append(pre);',
  '})();</' + 'script>',
].join('\n');

const sha = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
const pngSize = (file) => { const b = fs.readFileSync(file); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };

// One page of every screenshot, three across, for a look at all parts at once.
function sheetHtml(shotDir, names) {
  const W = 520, tiles = names.map((name) => { const s = pngSize(path.join(shotDir, name)); return { name, h: Math.round(s.h * W / s.w) }; });
  let height = 16;
  for (let i = 0; i < tiles.length; i += 3) height += Math.max(...tiles.slice(i, i + 3).map((t) => t.h)) + 46;
  const html = '<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:16px;background:#fff;font:14px system-ui,sans-serif;display:grid;grid-template-columns:repeat(3,' + W + 'px);gap:16px;align-items:start}'
    + 'figure{margin:0}figcaption{font-weight:700;padding:0 0 6px}img{width:' + W + 'px;border:1px solid #c3c2b7;display:block}</style>'
    + tiles.map((t) => '<figure><figcaption>' + t.name.replace('.png', '') + '</figcaption><img src="' + t.name + '"></figure>').join('');
  return { html, width: 3 * W + 4 * 16, height };
}

function build(args) {
  const mapPath = path.resolve(args.map);
  if (!fs.existsSync(mapPath)) fail(2, 'Error: MAP_FILE not found: ' + mapPath);
  const outDir = path.resolve(args.out || path.dirname(mapPath));
  const result = { page: null, errors: [], warnings: [], shots: null, sheet: null, changed: [] };
  const done = () => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); process.exit(result.errors.length ? 1 : 0); };

  const src = fs.readFileSync(mapPath, 'utf8');
  let map;
  try { map = vm.runInNewContext(src + '\n;MAP;', { console }, { filename: mapPath }); }
  catch (e) {
    const line = new RegExp(mapPath.replace(/[.*+?^$()[\]{}|\\]/g, '\\$&') + ':(\\d+)').exec(String(e && e.stack));
    result.errors.push('The map file did not run' + (line ? ' (line ' + line[1] + ')' : '') + ': ' + (e && e.message || e) + '. It must define "const MAP = {...}" and touch the page only inside a custom block\'s render().');
    done();
  }
  const checked = validate(map);
  result.errors = checked.errors; result.warnings = checked.warnings;
  if (result.errors.length) done();

  const template = fs.readFileSync(path.join(ASSETS, 'page.html'), 'utf8');
  const body = src.replace(/^(?:\s*\/\/[^\n]*\n)+/, '').replace(/\/\*\*(?:(?!\*\/)[\s\S])*@typedef \{object\} SkillMap[\s\S]*?\*\/\s*/, '');
  const html = template.replace('/*__MAP__*/', () => body.replace(/<\/script/gi, '<\\/script'));
  fs.mkdirSync(outDir, { recursive: true });
  result.page = path.join(outDir, 'page.html');
  fs.writeFileSync(result.page, html);

  const browser = args.shots ? findBrowser(args.browser) : null;
  if (args.shots && !browser) result.warnings.push('No Chrome or Edge found' + (args.browser ? ' at ' + args.browser : '') + ', so the page was not loaded or checked. Give one with --browser PATH, or open the page and check each part yourself.');
  if (browser) {
    const profile = path.join(outDir, '.browser');
    const headless = (extra, url) => spawnSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--user-data-dir=' + profile].concat(extra, [url]),
      { encoding: 'utf8', timeout: 90000, maxBuffer: 256 * 1024 * 1024 });
    const probePath = path.join(outDir, 'check.html');
    fs.writeFileSync(probePath, html.replace('</body>', () => PROBE + '\n</body>'));
    const dump = headless(['--window-size=1100,900', '--dump-dom'], pathToFileURL(probePath).href);
    fs.rmSync(probePath, { force: true });
    const found = /<pre id="trail-check">([\s\S]*?)<\/pre>/.exec(dump.stdout || '');
    if (!found) result.errors.push('The browser did not load the page' + (dump.error ? ': ' + dump.error.message : '.'));
    else {
      const probe = JSON.parse(found[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
      result.errors.push(...probe.errors);
      if (probe.rows > 1) result.warnings.push('The strip of parts wraps to ' + probe.rows + ' rows at 1100px, so the order is harder to follow.');
      for (const i of probe.wide) result.warnings.push('parts[' + i + '] is wider than the page at 1100px, so the reader scrolls sideways.');
      for (const [i, j, lines] of probe.long) result.warnings.push('parts[' + i + '].rows[' + j + '] wraps to ' + lines + ' lines. Past ' + LIMITS.lines + ', a row is no longer a short line.');
      for (const [i, j, k] of probe.flows) result.warnings.push('parts[' + i + '].blocks[' + j + '].chains[' + k + '] wraps, so its last arrow hangs at the end of a line.');

      const shotDir = path.join(outDir, 'shots'), before = {};
      if (fs.existsSync(shotDir)) for (const name of fs.readdirSync(shotDir)) before[name] = sha(path.join(shotDir, name));
      fs.rmSync(shotDir, { recursive: true, force: true });
      fs.mkdirSync(shotDir, { recursive: true });
      result.shots = shotDir;
      const made = [];
      const snap = (name, height, hash) => {
        const file = path.join(shotDir, name + '.png');
        headless(['--window-size=1100,' + Math.max(600, Math.min(height + 20, 6000)), '--screenshot=' + file], pathToFileURL(result.page).href + '?theme=light#' + hash);
        if (!fs.existsSync(file)) { result.warnings.push('No screenshot for ' + name + '.'); return; }
        made.push(name + '.png');
        if (before[name + '.png'] !== sha(file)) result.changed.push(name + '.png');
      };
      probe.heights.forEach((height, i) => {
        if (height > LIMITS.height) result.warnings.push('parts[' + i + '] is ' + height + 'px tall. Past ' + LIMITS.height + 'px, the reader scrolls a long way to see it all.');
        snap('part-' + i, height, 'part=' + i);
      });
      for (const s of probe.shots) snap('part-' + s.part + '-shot-' + s.id, s.height, 'part=' + s.part + '&shot=' + s.id);
      if (made.length) {
        const sheet = sheetHtml(shotDir, made), sheetPage = path.join(shotDir, 'sheet.html'), sheetFile = path.join(shotDir, 'sheet.png');
        fs.writeFileSync(sheetPage, sheet.html);
        headless(['--window-size=' + sheet.width + ',' + sheet.height, '--screenshot=' + sheetFile], pathToFileURL(sheetPage).href);
        fs.rmSync(sheetPage, { force: true });
        if (fs.existsSync(sheetFile)) result.sheet = sheetFile;
      }
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }

  // --skill offers a page only when its last build was the one that the person saw.
  const finished = args.open && !result.errors.length;
  const trailFile = path.join(outDir, 'trail.json'), trail = readTrail(trailFile);
  if (trail) fs.writeFileSync(trailFile, JSON.stringify({ ...trail, finished }, null, 2) + '\n');
  if (finished) openPage(result.page);
  done();
}

const args = parseArgs(process.argv.slice(2));
if (args.skill) forSkill(args); else build(args);
