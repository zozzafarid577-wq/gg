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

test('a typed answer makes a fill-in-the-blank question', () => {
  const { questions, problems } = Q.parse('Water crossing a membrane is ___.\nAnswer: Osmosis');
  assert.deepEqual(problems, []);
  assert.equal(questions[0].type, 'fill');
  assert.equal(questions[0].ans, 'Osmosis');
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

/* "Match the options below:" — one shared list, several statements. The papers
   these banks come from are full of them, and the hand-written banks already
   express them as a run of questions sharing one option array (O.ecoTerms). */

test('expands a matching group into one question per statement, sharing the list', () => {
  const { questions, problems } = Q.parse(
    '1. Match the options below:\n' +
    'A) Population\n' +
    'B) Community\n' +
    'C) Ecosystem\n' +
    '1. All the organisms of one species in one area = A\n' +
    '2. All the organisms living in one area = B');
  assert.deepEqual(problems, []);
  assert.equal(questions.length, 2);
  assert.equal(questions[0].q, 'All the organisms of one species in one area');
  assert.deepEqual(questions[0].opts, ['Population', 'Community', 'Ecosystem']);
  assert.equal(questions[0].a, 0);
  assert.equal(questions[1].a, 1);
  // Both questions carry the whole list, so each can be sat on its own.
  assert.deepEqual(questions[1].opts, questions[0].opts);
});

test('reads a matching list written without letters', () => {
  const { questions, problems } = Q.parse(
    'Match the options below:\n' +
    'Producer\n' +
    'Herbivore\n' +
    'Decomposer\n' +
    'Converts solar energy to chemical bonds = A\n' +
    'Fungi are an example (C)');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions.map(q => q.a), [0, 2]);
  assert.deepEqual(questions[0].opts, ['Producer', 'Herbivore', 'Decomposer']);
});

test('reads statements answered on an "Answer:" line under them', () => {
  const { questions, problems } = Q.parse(
    '37. Match the options below:\n' +
    'A) Mutualism\n' +
    'B) Parasitism\n' +
    'Both organisms benefit\n' +
    'Answer: A\n' +
    'One benefits, the other is harmed\n' +
    'Answer: B');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions.map(q => [q.q, q.a]), [
    ['Both organisms benefit', 0],
    ['One benefits, the other is harmed', 1],
  ]);
});

test('carries a shared list down to the blocks under it', () => {
  // The same group with a blank line after the list, which splits it into
  // separate blocks: the questions answer by letter with no options of their own.
  const { questions, problems } = Q.parse(
    'Match the options below:\n' +
    'A) Tundra\n' +
    'B) Taiga\n' +
    'C) Marine\n\n' +
    '1. Called the permafrost\nAnswer: A\n\n' +
    '2. The largest biome\nAnswer: C');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions.map(q => q.a), [0, 2]);
  assert.deepEqual(questions[1].opts, ['Tundra', 'Taiga', 'Marine']);
  assert.equal(questions[1].q, 'The largest biome');
});

test('reads a lead-in, its list, and its questions as three separate blocks', () => {
  // "Match the options below:" alone, the list alone, then the questions —
  // what you get when the paper has a blank line after each part.
  const { questions, problems } = Q.parse(
    '1. Match the options below:\n\n' +
    'A) Nitrogen-fixing bacteria\n' +
    'B) Denitrifying bacteria\n' +
    'C) Nitrifying bacteria\n\n' +
    'These live in the roots of legumes\nAnswer: A\n\n' +
    'Convert the ammonium ion into nitrates\nAnswer: C');
  assert.deepEqual(problems, []);
  assert.equal(questions.length, 2);
  assert.deepEqual(questions.map(q => q.a), [0, 2]);
  assert.deepEqual(questions[0].opts,
    ['Nitrogen-fixing bacteria', 'Denitrifying bacteria', 'Nitrifying bacteria']);
});

test('a lead-in followed by a real question does not eat the question', () => {
  const { questions, problems } = Q.parse(
    'Match the options below:\n\n' +
    'Which organelle makes ATP?\nA) Nucleus\nB) Mitochondrion *');
  assert.equal(questions.length, 1);
  assert.deepEqual(questions[0].opts, ['Nucleus', 'Mitochondrion']);
  assert.equal(questions[0].a, 1);
  assert.deepEqual(problems, []);
});

test('a normal starred MCQ after a group keeps its own options', () => {
  const { questions, problems } = Q.parse(
    'Match the options below:\nA) One\nB) Two\nFirst = A\n\n' +
    'Which organelle?\nA) Nucleus\nB) Ribosome *');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions[1].opts, ['Nucleus', 'Ribosome']);
  assert.equal(questions[1].a, 1);
});

test('a statement answering past the end of the list is reported', () => {
  const { questions, problems } = Q.parse(
    'Match the options below:\nA) One\nB) Two\nFirst = A\nSecond = E');
  assert.equal(questions.length, 0);
  assert.equal(problems.length, 1);
  assert.match(problems[0].why, /only 2 options/);
});

test('a statement with no answer is reported, naming it', () => {
  const { problems } = Q.parse(
    'Match the options below:\nA) One\nB) Two\nFirst = A\nSecond with no answer');
  assert.equal(problems.length, 1);
  assert.match(problems[0].why, /Second with no answer/);
});

test('a shared list nothing answers is reported, not swallowed', () => {
  const { questions, problems } = Q.parse(
    'Match the options below:\nA) One\nB) Two\n\nSomething else?\nA) a *\nB) b');
  assert.equal(questions.length, 1);          // the normal MCQ still parses
  assert.equal(problems.length, 1);
  assert.match(problems[0].why, /shared options/);
});

test('an ordinary question is not mistaken for a matching group', () => {
  // Starts with a word LEADIN_RE looks for, and ends with a colon.
  const { questions, problems } = Q.parse(
    'Choose the structure that does the following:\nA) Nucleus\nB) Ribosome *\nC) Golgi');
  assert.deepEqual(problems, []);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].a, 1);
});

test('a group and its questions round trip as ordinary questions', () => {
  const first = Q.parse('Match the options below:\nA) One\nB) Two\nFirst = A\nSecond = B').questions;
  const again = Q.parse(Q.toText(first)).questions;
  assert.deepEqual(again.map(q => ({ q: q.q, opts: q.opts, a: q.a })),
                   first.map(q => ({ q: q.q, opts: q.opts, a: q.a })));
});

test('reads a paper written in the Terms: format, as pasted', () => {
  const { questions, problems } = Q.parse(
    'Plants make their own food.\n' +
    'Answer: True\n\n' +
    'The movement of water across a membrane is called ___.\n' +
    'Answer: Osmosis\n\n' +
    'Match each statement to the correct process\n' +
    'Terms: Osmosis, Diffusion, Mitosis\n' +
    '1. Water moves across a membrane = A\n' +
    '2. Cell division = C');
  assert.deepEqual(problems, []);
  assert.equal(questions.length, 4);

  assert.deepEqual(questions[0].opts, ['True', 'False']);
  assert.equal(questions[0].a, 0);

  assert.equal(questions[1].type, 'fill');
  assert.equal(questions[1].ans, 'Osmosis');
  assert.deepEqual(questions[1].opts, []);

  assert.equal(questions[2].q, 'Water moves across a membrane');
  assert.deepEqual(questions[2].opts, ['Osmosis', 'Diffusion', 'Mitosis']);
  assert.equal(questions[2].a, 0);
  assert.equal(questions[3].q, 'Cell division');
  assert.equal(questions[3].a, 2);
});

test('a Terms: group can answer on the line below each statement', () => {
  const { questions, problems } = Q.parse(
    'Match each statement to the correct process\n' +
    'Terms: Osmosis, Diffusion, Mitosis\n' +
    'Water moves across a membrane\n' +
    'Answer: A\n' +
    'Cell division\n' +
    'Answer: C');
  assert.deepEqual(problems, []);
  assert.deepEqual(questions.map(q => [q.q, q.a]), [
    ['Water moves across a membrane', 0],
    ['Cell division', 2],
  ]);
});

test('fill in the blank can accept more than one spelling', () => {
  const [q] = Q.parse('Water crossing a membrane is ___.\nAnswer: Osmosis | osmotic flow').questions;
  assert.equal(q.type, 'fill');
  assert.equal(q.ans, 'Osmosis | osmotic flow');
});

test('fill in the blank round trips, and keeps its type through withIds', () => {
  const parsed = Q.parse('Two is ___.\nAnswer: two\nExplanation: it is.').questions;
  const saved = Q.withIds(parsed, [], 'numbers');
  assert.equal(saved[0].type, 'fill');
  assert.equal(saved[0].ans, 'two');
  assert.equal(saved[0].a, null);
  const again = Q.parse(Q.toText(saved)).questions;
  assert.equal(again[0].type, 'fill');
  assert.equal(again[0].ans, 'two');
  assert.equal(again[0].q, 'Two is ___.');
  assert.equal(again[0].ex, 'it is.');
});

test('marks a typed answer on the words, not the typing', () => {
  // The bug this pins: stripping the full stop before collapsing the spaces
  // left "osmosis." for "  osmosis. " — a right answer marked wrong.
  for (const typed of ['Osmosis', 'osmosis', '  osmosis. ', 'OSMOSIS!', ' osmosis  ']) {
    assert.equal(Q.marksAs('Osmosis', typed), true, `should accept ${JSON.stringify(typed)}`);
  }
  assert.equal(Q.marksAs('Osmosis', 'diffusion'), false);
  assert.equal(Q.marksAs('Osmosis', ''), false);
  assert.equal(Q.marksAs('Osmosis', '   '), false);
});

test('marks any of the spellings a fill question accepts', () => {
  assert.equal(Q.marksAs('Osmosis | osmotic flow', 'Osmotic Flow'), true);
  assert.equal(Q.marksAs('Osmosis | osmotic flow', 'osmosis'), true);
  assert.equal(Q.marksAs('Osmosis | osmotic flow', 'flow'), false);
  assert.deepEqual(Q.accepts('Osmosis | osmotic flow'), ['osmosis', 'osmotic flow']);
});

test('a question with no options and no answer at all is still reported', () => {
  const { questions, problems } = Q.parse('Just a sentence with nothing under it');
  assert.equal(questions.length, 0);
  assert.equal(problems.length, 1);
});

test('slug makes a key a URL can carry', () => {
  assert.equal(Q.slug('Chapter 1 · Evolution — Practice!'), 'chapter-1-evolution-practice');
});
