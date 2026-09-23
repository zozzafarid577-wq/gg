/* Static checks over the pages that carry inline JavaScript.

   Run:  node --test tests/

   The portal is one 2,500-line page with its script inline, so a stray bracket
   is not caught by anything until the page is opened — and portal.html reports
   a load error as a blank "the portal hit an error" screen. These parse every
   inline script and check that the local files the pages pull in exist. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

const ROOT = join(import.meta.dirname, '..');
const PAGES = ['portal.html', 'mock-test.html', 'login.html', 'textbook/revision.html'];

function inlineScripts(html) {
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(m => !/\bsrc\s*=/i.test(m[1]))
    .map(m => m[2]);
}
function localScriptSrcs(html) {
  return [...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*"([^"]+)"/gi)]
    .map(m => m[1])
    .filter(src => src.startsWith('/'));
}

for (const page of PAGES) {
  const path = join(ROOT, page);
  if (!existsSync(path)) continue;
  const html = readFileSync(path, 'utf8');

  test(`${page} — inline JavaScript parses`, () => {
    const scripts = inlineScripts(html);
    assert.ok(scripts.length > 0, 'expected at least one inline script');
    for (const code of scripts) new vm.Script(code, { filename: page });   // throws on a syntax error
  });

  test(`${page} — the local scripts it loads exist`, () => {
    for (const src of localScriptSrcs(html)) {
      const target = join(ROOT, src.replace(/^\//, '').split('?')[0]);
      assert.ok(existsSync(target), `${page} loads ${src}, which is not in the repo`);
    }
  });
}

test('portal.html loads gc-questions.js before its own script runs', () => {
  // The Practice tests screen calls GCQuestions at render time, and the page's
  // own error handler turns a missing global into a blank error screen.
  const html = readFileSync(join(ROOT, 'portal.html'), 'utf8');
  const tag = html.indexOf('src="/gc-questions.js"');
  assert.ok(tag > 0, 'gc-questions.js is not loaded by portal.html');
  assert.ok(tag < html.indexOf('GCQuestions.'), 'it must be loaded before the code that uses it');
});
