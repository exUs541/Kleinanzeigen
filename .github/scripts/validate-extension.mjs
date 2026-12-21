#!/usr/bin/env node
/**
 * Quick static checks for a Manifest V3 extension. Needs nothing but Node 18+.
 *
 *   node .github/scripts/validate-extension.mjs
 *
 * Fails (exit code 1) when
 *   - manifest.json is not valid JSON, is not Manifest V3, or lacks name, version or description,
 *   - the version is not 1 to 4 dot-separated numbers (the format both stores accept),
 *   - a localized manifest string points at a message that does not exist,
 *   - a JSON file shipped with the extension does not parse,
 *   - a JavaScript file has a syntax error,
 *   - an HTML page loads a script or stylesheet from the network (remote code is not allowed
 *     in Manifest V3 and is rejected by both stores).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = process.cwd();
const IN_CI = process.env.GITHUB_ACTIONS === 'true';
const SKIP_DIRS = new Set(['.git', '.github', 'node_modules', 'store-assets', 'docs', 'tests', 'backup']);

let failed = false;
const fail = (msg) => {
  failed = true;
  console.error(IN_CI ? `::error::${msg}` : `ERROR: ${msg}`);
};

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else {
      out.push(path.relative(ROOT, path.join(dir, entry.name)).split(path.sep).join('/'));
    }
  }
  return out;
}

// ---- manifest ---------------------------------------------------------------
let manifest;
try {
  manifest = readJson('manifest.json');
} catch (e) {
  fail(`manifest.json is not valid JSON: ${e.message}`);
  process.exit(1);
}
if (manifest.manifest_version !== 3) fail('manifest_version must be 3.');
for (const key of ['name', 'version', 'description']) {
  if (!manifest[key]) fail(`manifest.json has no "${key}".`);
}
if (manifest.version && !/^\d+(\.\d+){0,3}$/.test(manifest.version)) {
  fail(`Version "${manifest.version}" must be 1 to 4 dot-separated numbers, for example 1.2.3.`);
}

const files = walk(ROOT);

// ---- localized strings ------------------------------------------------------
if (manifest.default_locale) {
  const messages = path.join('_locales', manifest.default_locale, 'messages.json');
  if (!fs.existsSync(messages)) {
    fail(`default_locale is "${manifest.default_locale}" but ${messages} does not exist.`);
  } else {
    const defined = Object.keys(readJson(messages));
    for (const m of JSON.stringify(manifest).matchAll(/__MSG_(\w+)__/g)) {
      if (!defined.includes(m[1])) fail(`manifest.json uses __MSG_${m[1]}__, which is missing in ${messages}.`);
    }
  }
}

// ---- JSON, JavaScript, HTML -------------------------------------------------
for (const file of files) {
  const ext = path.extname(file).toLowerCase();
  const text = () => fs.readFileSync(file, 'utf8');
  if (ext === '.json') {
    try { readJson(file); } catch (e) { fail(`${file} is not valid JSON: ${e.message}`); }
  } else if (ext === '.js' || ext === '.mjs') {
    const check = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (check.status !== 0) fail(`Syntax error in ${file}:\n${check.stderr.trim()}`);
  } else if (ext === '.html') {
    for (const m of text().matchAll(/<(?:script|link)\b[^>]*\b(?:src|href)\s*=\s*["'](?:https?:)?\/\/[^"']+["']/gi)) {
      if (/<link\b[^>]*rel\s*=\s*["'](?:canonical|license|help|author)["']/i.test(m[0])) continue;
      fail(`${file} loads a resource from the network (${m[0].trim()}). Bundle it with the extension.`);
    }
  }
}

if (failed) process.exit(1);
console.log(`OK: ${manifest.name} ${manifest.version} - manifest, JSON, JavaScript and HTML checks passed (${files.length} files).`);
