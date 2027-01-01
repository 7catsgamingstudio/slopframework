// Collects what a Node game server needs to run: games/<name>/server/main.js,
// every file it imports (directly or not) and the npm packages among them, at
// the same relative paths, in OUT/<name>/<hash of the contents>/. A change to a
// file the server does not import leaves the path as it was, so start.sh update
// does not restart the game.
//   node --experimental-vm-modules --no-warnings deploy/bundle-node.mjs <name> <out dir>
// Found are all static imports, and `import('...')` with a literal string. A file
// read at run time (fs) is not: import it instead (JSON: `with { type: 'json' }`).
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { SourceTextModule } from 'node:vm';

const [name, out] = process.argv.slice(2);
const root = process.cwd();
/** @type {Set<string>} absolute paths */
const files = new Set();
const fail = (msg) => { console.error(`bundle-node: ${msg}`); process.exit(1); };

/** What a module imports: the static part from Node's own parser. */
function imports(path) {
  const code = readFileSync(path, 'utf8');
  let found;
  try { found = [...new SourceTextModule(code, { identifier: path }).dependencySpecifiers]; } catch (e) { fail(`${relative(root, path)} is not an ES module: ${e.message}`); }
  // Without comments, where JSDoc types say import('...') too.
  const bare = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const m of bare.matchAll(/\bimport\s*\(\s*(['"])([^'"\n]+)\1/g)) found.push(m[2]);
  return found;
}

function addDir(dir, top = true) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (!(top && e.name === 'node_modules')) addDir(p, false); } else if (e.isFile()) files.add(p);
  }
}

/** A package and what it depends on. */
function addPackage(pkg, from, optional = false) {
  for (let d = dirname(from); ; d = dirname(d)) {
    const dir = join(d, 'node_modules', pkg);
    const meta = join(dir, 'package.json');
    if (existsSync(meta)) {
      if (files.has(meta)) return;
      addDir(dir);
      const m = JSON.parse(readFileSync(meta, 'utf8'));
      for (const dep of Object.keys(m.dependencies || {})) addPackage(dep, meta);
      for (const dep of Object.keys(m.optionalDependencies || {})) addPackage(dep, meta, true);
      return;
    }
    if (d === root || d === dirname(d)) { if (optional) return; fail(`${relative(root, from)} imports ${pkg}, which is not installed`); }
  }
}

function addFile(path, from) {
  if (files.has(path)) return;
  if (!existsSync(path) || !statSync(path).isFile()) fail(`${relative(root, from)} imports ${relative(root, path)}, which does not exist`);
  if (relative(root, path).startsWith('..')) fail(`${path} is outside the repository`);
  files.add(path);
  // The nearest package.json says whether it is a module.
  for (let d = dirname(path); ; d = dirname(d)) {
    if (existsSync(join(d, 'package.json'))) { files.add(join(d, 'package.json')); break; }
    if (d === root) break;
  }
  if (!/\.[cm]?js$/.test(path)) return;
  for (const spec of imports(path)) {
    if (spec.startsWith('.')) addFile(resolve(dirname(path), spec), path);
    else if (!spec.startsWith('node:') && !builtinModules.includes(spec)) addPackage(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'), path);
  }
}

const main = join(root, 'games', name, 'server', 'main.js');
addFile(main, main);
const list = [...files].map((f) => relative(root, f).split(sep).join('/')).sort();
const h = createHash('sha256');
for (const f of list) { const b = readFileSync(join(root, f)); h.update(`${f}\0${b.length}\0`).update(b); }
const dir = join(out, name, h.digest('hex').slice(0, 12));
for (const f of list) { mkdirSync(dirname(join(dir, f)), { recursive: true }); cpSync(realpathSync(join(root, f)), join(dir, f)); }
console.log(`bundled ${name} for Node: ${list.length} files in ${dir}`);
