#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HELP = [
  'Usage: node scripts/build.mjs MAP_FILE [--out DIR] [--open] [--no-shots] [--browser PATH]',
  '',
  'Builds DIR/page.html from MAP_FILE (a copy of assets/map.js that you filled in).',
  'Checks the map, loads the page in headless Chrome or Edge, and writes one screenshot of each part',
  'to DIR/shots, plus one for each entry in a custom block\'s shots.',
  'Prints one JSON object: { page, errors, warnings, shots }.',
  '',
  'Options:',
  '  --out DIR       Where to write (default: the folder of MAP_FILE)',
  '  --open          Open the page in the default browser when there are no errors',
  '  --no-shots      Skip the browser check and the screenshots',
  '  --browser PATH  Chrome or Edge to use (default: found automatically)',
  '',
  'Exit codes: 0 no errors, 1 the map or the page has errors, 2 bad arguments.',
].join('\n');

const WHO = ['you', 'agent', 'script'];
const BLOCK_TYPES = ['cards', 'flow', 'grid', 'custom'];
const MARKS = ['full', 'part', 'ring', 'x', 'skip', 'text', ''];
const KINDS = ['limit', 'gap'];
const TALL = 1600;

function fail(code, message) {
  process.stderr.write(message + '\n');
  process.exit(code);
}

function parseArgs(argv) {
  const args = { open: false, shots: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { process.stdout.write(HELP + '\n'); process.exit(0); }
    else if (a === '--open') args.open = true;
    else if (a === '--no-shots') args.shots = false;
    else if (a === '--out' || a === '--browser') {
      if (!argv[i + 1]) fail(2, 'Error: ' + a + ' needs a value.\n\n' + HELP);
      args[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) fail(2, 'Error: unknown option ' + a + '.\n\n' + HELP);
    else if (!args.map) args.map = a;
    else fail(2, 'Error: give one MAP_FILE. Received a second: ' + a + '\n\n' + HELP);
  }
  if (!args.map) fail(2, 'Error: MAP_FILE is missing.\n\n' + HELP);
  return args;
}

const words = (s) => String(s).replace(/[*\x60]/g, '').trim().split(/\s+/).filter(Boolean).length;
const isText = (v) => typeof v === 'string' && v.trim() !== '';

function validate(map) {
  const errors = [], warnings = [];
  const long = (where, text, max, cost) => { if (words(text) > max) warnings.push(where + ' has ' + words(text) + ' words. Past ' + max + ', ' + cost); };
  if (!map || typeof map !== 'object') return { errors: ['MAP must be an object.'], warnings };
  if (!isText(map.title)) errors.push('title must be a non-empty string.');
  if (!isText(map.lede)) errors.push('lede must be a non-empty string.');
  if (!Array.isArray(map.parts) || !map.parts.length) return { errors: errors.concat('parts must be a non-empty array.'), warnings };
  if (map.parts.length > 8) warnings.push(map.parts.length + ' parts. Past 8, the reader cannot take in the strip at a glance.');

  map.parts.forEach((p, i) => {
    const at = 'parts[' + i + ']';
    if (!isText(p.name)) errors.push(at + '.name must be a non-empty string.'); else long(at + '.name', p.name, 3, 'a name wraps in its box.');
    if (p.always != null && typeof p.always !== 'boolean') errors.push(at + '.always must be true or absent.');
    if (p.who != null && !WHO.includes(p.who)) errors.push(at + '.who must be one of: ' + WHO.join(', ') + '. Received: ' + JSON.stringify(p.who));
    if (!Array.isArray(p.rows)) errors.push(at + '.rows must be an array.');
    else {
      if (p.rows.length > 6) warnings.push(at + ' has ' + p.rows.length + ' rows. Past 6, a part reads as a wall of text.');
      p.rows.forEach((r, j) => {
        const ra = at + '.rows[' + j + ']';
        if (!Array.isArray(r) || !isText(r[0]) || !isText(r[1])) { errors.push(ra + ' must be [label, text] or [label, text, kind].'); return; }
        if (r[2] != null && !KINDS.includes(r[2])) errors.push(ra + '[2] must be one of: ' + KINDS.join(', ') + ', or absent. Received: ' + JSON.stringify(r[2]));
        long(ra + ' text', r[1], 14, 'a row is no longer one short line.');
      });
    }
    if (p.blocks != null && !Array.isArray(p.blocks)) errors.push(at + '.blocks must be an array.');
    (Array.isArray(p.blocks) ? p.blocks : []).forEach((b, j) => {
      const ba = at + '.blocks[' + j + ']';
      if (!b || !BLOCK_TYPES.includes(b.type)) { errors.push(ba + '.type must be one of: ' + BLOCK_TYPES.join(', ') + '. Received: ' + JSON.stringify(b && b.type)); return; }
      if (b.type === 'cards') {
        if (!Array.isArray(b.cards) || !b.cards.length) { errors.push(ba + '.cards must be a non-empty array.'); return; }
        b.cards.forEach((c, k) => {
          const ca = ba + '.cards[' + k + ']';
          if (!isText(c.title)) errors.push(ca + '.title must be a non-empty string.');
          if (c.lines != null && !(Array.isArray(c.lines) && c.lines.every((l) => Array.isArray(l) && isText(l[0])))) errors.push(ca + '.lines must be an array of [label], [label, value] or [label, value, "bad"].');
          if (c.chips != null && !(Array.isArray(c.chips) && c.chips.every(isText))) errors.push(ca + '.chips must be an array of strings.');
        });
      }
      if (b.type === 'flow') {
        if (!Array.isArray(b.chains) || !b.chains.length || !b.chains.every((c) => Array.isArray(c) && c.length && c.every(isText))) errors.push(ba + '.chains must be an array of arrays of strings.');
        else b.chains.forEach((c, k) => {
          if (c.length > 4) warnings.push(ba + '.chains[' + k + '] has ' + c.length + ' boxes. Past 4, the row wraps.');
        });
      }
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
            if (!MARKS.includes(kind)) errors.push(ga + '.cells[' + m + '] mark must be one of: ' + MARKS.map((x) => JSON.stringify(x)).join(', ') + '. Received: ' + JSON.stringify(kind));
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
  '  var out = { errors: [], heights: [], wide: [], shots: [], rows: 1 };',
  '  try {',
  '    if (!TRAIL.go) throw new Error("The page script did not start. " + TRAIL.errors.join(" "));',
  '    var tops = {};',
  '    Array.prototype.forEach.call(document.getElementById("strip").children, function (li) { tops[li.offsetTop] = 1; });',
  '    out.rows = Object.keys(tops).length;',
  '    for (var i = 0; i < TRAIL.count; i++) {',
  '      TRAIL.go(i);',
  '      out.heights.push(document.documentElement.scrollHeight);',
  '      if (document.documentElement.scrollWidth > window.innerWidth + 1) out.wide.push(i);',
  '    }',
  '    MAP.parts.forEach(function (p, i) {',
  '      (p.blocks || []).forEach(function (b, j) {',
  '        (b.shots || []).forEach(function (f, k) {',
  '          try { f(); TRAIL.go(i); } catch (e) { TRAIL.errors.push("parts[" + i + "].blocks[" + j + "].shots[" + k + "]: " + (e && e.message || e)); }',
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

function headless(browser, extra, url) {
  return spawnSync(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run'].concat(extra, [url]),
    { encoding: 'utf8', timeout: 90000, maxBuffer: 256 * 1024 * 1024 });
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const mapPath = path.resolve(args.map);
  if (!fs.existsSync(mapPath)) fail(2, 'Error: MAP_FILE not found: ' + mapPath);
  const outDir = path.resolve(args.out || path.dirname(mapPath));
  const result = { page: null, errors: [], warnings: [], shots: [] };
  const done = () => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); process.exit(result.errors.length ? 1 : 0); };

  const src = fs.readFileSync(mapPath, 'utf8');
  let map;
  try { map = vm.runInNewContext(src + '\n;MAP;', { console }, { filename: mapPath }); }
  catch (e) {
    result.errors.push('The map file did not run: ' + (e && e.message || e) + '. It must define "const MAP = {...}" and touch the page only inside a custom block\'s render().');
    done();
  }
  const checked = validate(map);
  result.errors = checked.errors; result.warnings = checked.warnings;
  if (result.errors.length) done();

  const template = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'page.html'), 'utf8');
  const body = src.replace(/^(?:\s*\/\/[^\n]*\n)+/, '').replace(/\/\*\*(?:(?!\*\/)[\s\S])*@typedef \{object\} SkillMap[\s\S]*?\*\/\s*/, '');
  const html = template.replace('/*__MAP__*/', () => body.replace(/<\/script/gi, '<\\/script'));
  fs.mkdirSync(outDir, { recursive: true });
  result.page = path.join(outDir, 'page.html');
  fs.writeFileSync(result.page, html);

  if (args.shots) {
    const browser = findBrowser(args.browser);
    if (!browser) result.warnings.push('No Chrome or Edge found' + (args.browser ? ' at ' + args.browser : '') + ', so the page was not loaded or checked. Give one with --browser PATH, or open the page and check each part yourself.');
    else {
      const probePath = path.join(outDir, 'check.html');
      fs.writeFileSync(probePath, html.replace('</body>', () => PROBE + '\n</body>'));
      const dump = headless(browser, ['--window-size=1100,900', '--dump-dom'], pathToFileURL(probePath).href);
      fs.rmSync(probePath, { force: true });
      const found = /<pre id="trail-check">([\s\S]*?)<\/pre>/.exec(dump.stdout || '');
      if (!found) result.errors.push('The browser did not load the page' + (dump.error ? ': ' + dump.error.message : '.'));
      else {
        const probe = JSON.parse(found[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
        result.errors.push(...probe.errors);
        if (probe.rows > 1) result.warnings.push('The strip of parts wraps to ' + probe.rows + ' rows at 1100px, so the order is harder to follow.');
        for (const i of probe.wide) result.warnings.push('parts[' + i + '] is wider than the page at 1100px, so the reader scrolls sideways.');
        const shotDir = path.join(outDir, 'shots');
        fs.rmSync(shotDir, { recursive: true, force: true });
        fs.mkdirSync(shotDir, { recursive: true });
        const snap = (name, height, hash) => {
          const file = path.join(shotDir, name + '.png');
          headless(browser, ['--window-size=1100,' + Math.max(600, Math.min(height + 20, 6000)), '--screenshot=' + file],
            pathToFileURL(result.page).href + '?theme=light#' + hash);
          if (fs.existsSync(file)) result.shots.push(file);
          else result.warnings.push('No screenshot for ' + name + '.');
        };
        probe.heights.forEach((height, i) => {
          if (height > TALL) result.warnings.push('parts[' + i + '] is ' + height + 'px tall. Past ' + TALL + 'px, the reader scrolls a long way to see it all.');
          snap('part-' + i, height, 'part=' + i);
        });
        for (const s of probe.shots) snap('part-' + s.part + '-shot-' + s.id, s.height, 'part=' + s.part + '&shot=' + s.id);
      }
    }
  }

  if (args.open && !result.errors.length) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', result.page]]
      : process.platform === 'darwin' ? ['open', [result.page]] : ['xdg-open', [result.page]];
    spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore' }).unref();
  }
  done();
}

main();
