/* Tests for gc-questions.js — the plain-text ⇄ question-bank conversion behind
   Manage → Practice tests.

   Run:  node --test tests/
   (Node's own test runner — this repo has no npm dependencies.)

   Two things here are worth pinning down. A test is sat from the bank, so a
   wrong `a` index marks the wrong option right for every student; and a bank
   re-saved from text has to keep the ids the teacher's annotations hang off. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// gc-questions.js is a plain browser <script>. It hands itself to module.exports
// when there is one, so it loads here without a bundler — and in this realm, so
// the arrays it returns compare with deepEqual.
const src = readFileSync(join(import.meta.dirname, '..', 'gc-questions.js'), 'utf8');
const mod = { exports: {} };
new Function('module', src)(mod);
const Q = mod.exports;

test('publishes its API', () => {
  assert.equal(typeof Q.parse, 'function');
  assert.equal(typeof Q.toText, 'function');
  assert.equal(typeof Q.withIds, 'function');
});

test('reads a starred MCQ', () => {
  const { questions, problems } = Q.parse(
    'What is the powerhouse of the cell?\nA) Nucleus\nB) Mitochondrion *\nC) Ribosome');
  assert.deepEqual(problems, []);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].q, 'What is the powerhouse of the cell?');
  assert.deepEqual(questions[0].opts, ['Nucleus', 'Mitochondrion', 'Ribosome']);
  assert.equal(questions[0].a, 1);
});

test('reads an "Answer: B" MCQ, and bullets as options', () => {
  const { questions } = Q.parse('Pick the organelle\n- Nucleus\n- Mitochondrion\nAnswer: B');
  assert.equal(questions[0].a, 1);
});

test('reads options whose letter is bracketed, as papers out of a PDF are', () => {
  const { questions, problems } = Q.parse('Pick one\n(A) Nucleus\n(B) Mitochondrion *\n(C) Ribosome');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions[0].opts, ['Nucleus', 'Mitochondrion', 'Ribosome']);
  assert.equal(questions[0].a, 1);
  assert.equal(Q.parse('Pick one\n[A] a\n[B] b\nAnswer: B').questions[0].a, 1);
});

test('a question that merely starts with a letter is not read as an option', () => {
  // "A) …" is an option; "A bird's wing …" is a question.
  const { questions } = Q.parse("A bird's wing and an insect's wing are:\nA) Homologous\nB) Analogous *");
  assert.equal(questions[0].q, "A bird's wing and an insect's wing are:");
  assert.equal(questions[0].opts.length, 2);
});

test('reads an answer named in full rather than by letter', () => {
  const { questions } = Q.parse('Pick one\nA) Nucleus\nB) Ribosome\nAnswer: Ribosome');
  assert.equal(questions[0].a, 1);
});

test('drops the leading question number without touching the text', () => {
  const { questions } = Q.parse('12. Which is it?\nA) a *\nB) b');
  assert.equal(questions[0].q, 'Which is it?');
});

test('keeps an explanation', () => {
  const { questions } = Q.parse('Q?\nA) a *\nB) b\nExplanation: Because a.');
  assert.equal(questions[0].ex, 'Because a.');
});

test('reads True/False with no options listed', () => {
  const { questions } = Q.parse('Plants make their own food.\nAnswer: True');
  assert.deepEqual(questions[0].opts, ['True', 'False']);
  assert.equal(questions[0].a, 0);
  const f = Q.parse('The sun is a planet.\nAnswer: False').questions[0];
  assert.equal(f.a, 1);
});

test('splits a paper on blank lines', () => {
  const { questions, problems } = Q.parse(
    'One?\nA) a *\nB) b\n\nTwo?\nA) a\nB) b *\n\nThree.\nAnswer: True');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions.map(q => q.a), [0, 1, 0]);
});

test('reports a block with no marked answer instead of guessing one', () => {
  const { questions, problems } = Q.parse('Good?\nA) a *\nB) b\n\nBad?\nA) a\nB) b');
  assert.equal(questions.length, 1);
  assert.equal(problems.length, 1);
  assert.match(problems[0].why, /not marked/);
  assert.match(problems[0].block, /Bad\?/);
});

test('reports a typed answer, which the test page cannot mark', () => {
  const { questions, problems } = Q.parse('Water crossing a membrane is ___.\nAnswer: Osmosis');
  assert.equal(questions.length, 0);
  assert.match(problems[0].why, /options/);
});

test('reports a block that is only options, with no question', () => {
  const { problems } = Q.parse('A) a *\nB) b');
  assert.equal(problems.length, 1);
  assert.match(problems[0].why, /no question text/);
});

test('an out-of-range answer letter is reported, not clamped', () => {
  // "Answer: E" with three options used to silently become option A.
  const { questions, problems } = Q.parse('Q?\nA) a\nB) b\nC) c\nAnswer: E');
  assert.equal(questions.length, 0);
  assert.equal(problems.length, 1);
});

test('round trips a bank through text unchanged', () => {
  const bank = [
    { id: 'x-1', q: 'One?', opts: ['a', 'b', 'c'], a: 2, ex: 'Third.' },
    { id: 'x-2', q: 'Two.', opts: ['True', 'False'], a: 1, ex: '' },
    { id: 'x-3', q: 'Three?', opts: ['p', 'q'], a: 0, ex: '' },
  ];
  const { questions, problems } = Q.parse(Q.toText(bank));
  assert.deepEqual(problems, []);
  assert.deepEqual(
    questions.map(q => ({ q: q.q, opts: q.opts, a: q.a, ex: q.ex })),
    bank.map(({ id, ...rest }) => rest));
});

test('round trips a question typed over several lines onto one line', () => {
  // A stored newline inside a question would split it into two blocks, the
  // second with no answer — so the text has to flatten it.
  const bank = [{ id: 'x-1', q: 'Line one\nline two', opts: ['a', 'b'], a: 0, ex: '' }];
  const { questions } = Q.parse(Q.toText(bank));
  assert.equal(questions.length, 1);
  assert.equal(questions[0].q, 'Line one line two');
});

test('toText tolerates a bank written with o/question/explanation keys', () => {
  const text = Q.toText([{ question: 'Q?', o: ['a', 'b'], answer: 1, explanation: 'b it is' }]);
  const { questions } = Q.parse(text);
  assert.equal(questions[0].a, 1);
  assert.equal(questions[0].ex, 'b it is');
});

test('withIds keeps the id of a question that is still there', () => {
  const old = [
    { id: 'u248-37', q: 'One?', opts: ['a', 'b'], a: 0 },
    { id: 'u248-38', q: 'Two?', opts: ['a', 'b'], a: 0 },
  ];
  const parsed = Q.parse('Two?\nA) a *\nB) b\n\nOne?\nA) a *\nB) b').questions;
  const out = Q.withIds(parsed, old, 'ch1-m1-evolution');
  // Reordering the paper must not move the ids the annotations hang off.
  assert.deepEqual(out.map(q => q.id), ['u248-38', 'u248-37']);
});

test('withIds mints a fresh id for a new question and never reuses one', () => {
  const old = [{ id: 'ev-7', q: 'Kept?', opts: ['a', 'b'], a: 0 }];
  const parsed = Q.parse('Kept?\nA) a *\nB) b\n\nBrand new?\nA) a *\nB) b').questions;
  const out = Q.withIds(parsed, old, 'evolution');
  assert.equal(out[0].id, 'ev-7');
  assert.notEqual(out[1].id, 'ev-7');
  assert.equal(new Set(out.map(q => q.id)).size, 2);
});

test('withIds gives two questions with the same text different ids', () => {
  const parsed = Q.parse('Same?\nA) a *\nB) b\n\nSame?\nA) a *\nB) b').questions;
  const out = Q.withIds(parsed, [{ id: 'k-1', q: 'Same?', opts: ['a', 'b'], a: 0 }], 'k');
  assert.equal(new Set(out.map(q => q.id)).size, 2);
});

test('slug makes a key a URL can carry', () => {
  assert.equal(Q.slug('Chapter 1 · Evolution — Practice!'), 'chapter-1-evolution-practice');
});
