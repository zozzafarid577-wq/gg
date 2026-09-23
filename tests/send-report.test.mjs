/* The results email a student gets when they submit a mock.
   Run:  node --test "tests/*.test.mjs"

   Two audiences share this template: the public mock test (mock-test.html),
   which sends a per-chapter breakdown, and the portal's mock exams, which have
   no chapters and send the questions that were missed instead. Neither should
   be told they did well when they did not. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildHtml } = require('../api/send-report.js');

const base = { name: 'Salma', overall: 40, correct: 4, total: 10, weak: [], okay: [], missed: [] };

test('shows the score and who it is for', () => {
  const html = buildHtml(base);
  assert.match(html, /Hi Salma,/);
  assert.match(html, />40%</);
  assert.match(html, /4 out of 10 correct/);
});

test('lists the questions missed when there is no chapter breakdown', () => {
  const html = buildHtml({ ...base, missed: ['Water moves across a membrane', 'Cell division'] });
  assert.match(html, /Questions to go back over/);
  assert.match(html, /Water moves across a membrane/);
  assert.match(html, /Cell division/);
});

test('does not congratulate a low score that came with no breakdown', () => {
  // The bug this pins: an empty weak/okay list fell through to "Great work —
  // no weak areas stood out", which a portal mock would have sent on a 25%.
  const html = buildHtml({ ...base, overall: 25 });
  assert.doesNotMatch(html, /Great work/);
  assert.match(html, /which questions you missed/);
});

test('still congratulates a high score with nothing to flag', () => {
  const html = buildHtml({ ...base, overall: 92, correct: 9 });
  assert.match(html, /Great work/);
});

test('keeps the public mock test’s wording when no title is given', () => {
  const html = buildHtml({ ...base, weak: [{ name: 'Genetics', p: 40 }] });
  assert.match(html, /ACT BIOLOGY · MOCK TEST RESULTS/);
  assert.match(html, /gcourses\.site\/mock-test\.html/);
  assert.match(html, /Genetics/);
});

test('uses the test’s own name and link when given one', () => {
  const html = buildHtml({ ...base, title: 'Biology Mock 1',
    retakeUrl: 'https://gcourses.site/textbook/revision.html?t=bio-mock-1' });
  assert.match(html, /Biology Mock 1/);
  assert.match(html, /revision\.html\?t=bio-mock-1/);
  assert.doesNotMatch(html, /mock-test\.html/);
});

test('escapes what the student and the test are called', () => {
  const html = buildHtml({ ...base, name: '<script>x</script>', title: 'A & B', missed: ['1 < 2'] });
  assert.doesNotMatch(html, /<script>x<\/script>/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /A &amp; B/);
  assert.match(html, /1 &lt; 2/);
});
