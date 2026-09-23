/* ============================================================================
   gc-questions.js — write a whole practice test as plain text
   ----------------------------------------------------------------------------
   Question banks used to be built by hand in SQL (supabase-seed-questions.sql
   and friends), which is why adding a test meant editing a file and running it
   in the Supabase SQL editor. This turns a pasted block of text — the shape a
   test already has in Word or a PDF — into the bank shape the portal stores,
   and back again, so Manage → Practice tests can both create and re-edit a
   test as text.

   Bank shape (public.question_banks.questions):
     [{ id, q, opts: [...], a: <index of the right option>, ex }]

   Text shape — a blank line between questions, the right option marked with
   a * (or named on an "Answer:" line):

     1. What is the powerhouse of the cell?
     A) Nucleus
     B) Mitochondrion *
     C) Ribosome
     Explanation: It makes the cell's ATP.

     2. Plants make their own food.
     Answer: True

   Dependency-free and side-effect free: in a browser it publishes
   window.GCQuestions, under Node it is loaded with vm (see tests/).

   API:  GCQuestions.parse(text)   -> { questions, problems }
         GCQuestions.toText(qs)    -> string
         GCQuestions.withIds(qs, old, keyPrefix) -> questions carrying ids
         GCQuestions.slug(title)   -> 'my-test-key'
   ========================================================================== */
(function () {
  'use strict';

  var LETTERS = [];
  for (var i = 0; i < 26; i++) LETTERS.push(String.fromCharCode(65 + i));

  var ANS_RE    = /^(?:answer|correct answer|correct|ans)\s*[:.\-)]?\s*(.+)$/i;
  var EXPL_RE   = /^(?:explanation|explain|why|because)\s*[:.\-]\s*(.+)$/i;
  var LETTER_RE = /^([A-Ha-h])\s*[).:\-]\s+(.*)$/;   /* A) text · B. text · C: text */
  var BULLET_RE = /^[-–—•·]\s+(.*)$/;                /* - text · • text */
  var NUM_RE    = /^\s*\d+\s*[).:\-]\s*/;            /* leading "1." on a question */

  function oneLine(s) { return String(s == null ? '' : s).replace(/\s*\n+\s*/g, ' ').trim(); }

  /* ---- text -> questions ------------------------------------------------ */

  /* Every blank-line-separated block is one question. A block that cannot be
     read is reported rather than dropped: a test quietly two questions short
     is worse than being told which paragraph to fix. */
  function parse(text) {
    var blocks = String(text == null ? '' : text).replace(/\r\n/g, '\n').split(/\n\s*\n/);
    var questions = [], problems = [];
    blocks.forEach(function (raw) {
      var block = raw.trim();
      if (!block) return;
      var res = parseBlock(block);
      if (res.q) questions.push(res.q);
      else problems.push({ block: block, why: res.why, at: questions.length + 1 });
    });
    return { questions: questions, problems: problems };
  }

  function parseBlock(block) {
    var lines = block.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var qLines = [], opts = [], answerRaw = null, ex = '', starIndex = -1;

    lines.forEach(function (line) {
      /* A * or ✓ at either end of an option marks it as the right one. */
      var work = line, marked = false;
      var trail = work.match(/[ \t]*[*✓]+[ \t]*$/);
      if (trail && trail.index > 0) { work = work.slice(0, trail.index).replace(/\s+$/, ''); marked = true; }
      if (/^[*✓]\s*[A-Ha-h]\s*[).:\-]/.test(work)) { work = work.replace(/^[*✓]\s*/, ''); marked = true; }

      /* Papers copied out of a PDF often bracket the letter: "(A) Nucleus"
         or "[A] Nucleus". Same option, so read it as "A) Nucleus". */
      work = work.replace(/^[(\[]\s*([A-Ha-h])\s*[)\]]/, '$1)');
      var letter = work.match(LETTER_RE);
      var bullet = letter ? null : work.match(BULLET_RE);
      var body   = letter ? letter[2].trim() : (bullet ? bullet[1].trim() : null);

      if (body) {
        if (marked) starIndex = opts.length;
        opts.push(body);
        return;
      }
      var ans = line.match(ANS_RE);
      if (ans) { answerRaw = ans[1].trim(); return; }
      var expl = line.match(EXPL_RE);
      if (expl) { ex = expl[1].trim(); return; }
      /* Anything before the first option is part of the question itself. */
      if (!opts.length) qLines.push(line);
    });

    var q = qLines.join(' ').replace(NUM_RE, '').trim();
    if (!q) return { why: 'no question text — the first line should be the question' };

    /* No options but "Answer: True/False" is a True/False question. Anything
       else without options cannot be sat here: the test page marks a chosen
       option, so a typed answer has nothing to mark. */
    if (opts.length < 2) {
      if (answerRaw && /^(true|false)$/i.test(answerRaw)) {
        return { q: { q: q, opts: ['True', 'False'], a: /^t/i.test(answerRaw) ? 0 : 1, ex: ex } };
      }
      return { why: answerRaw
        ? 'only a typed answer — give it options (A, B, C…) or make it True/False'
        : 'no options — list them as A) … B) … or - …, and mark the right one with *' };
    }

    var a = -1;
    if (starIndex >= 0) a = starIndex;
    else if (answerRaw) {
      var byLetter = answerRaw.match(/^([A-Ha-h])\b/);
      if (byLetter) a = byLetter[1].toUpperCase().charCodeAt(0) - 65;
      else {
        for (var j = 0; j < opts.length; j++) {
          if (opts[j].toLowerCase() === answerRaw.toLowerCase()) { a = j; break; }
        }
      }
    }
    if (a < 0 || a >= opts.length) {
      return { why: 'the right answer is not marked — put * after it, or add "Answer: B"' };
    }
    return { q: { q: q, opts: opts, a: a, ex: ex } };
  }

  /* ---- questions -> text ----------------------------------------------- */

  function toText(qs) {
    return (qs || []).map(function (raw, i) { return toBlock(raw, i + 1); }).join('\n\n');
  }

  function toBlock(raw, n) {
    var q = normalise(raw);
    var lines = [n + '. ' + oneLine(q.q)];
    /* True/False reads better as the answer line it was written as. */
    if (q.opts.length === 2 && /^true$/i.test(q.opts[0]) && /^false$/i.test(q.opts[1])) {
      lines.push('Answer: ' + (q.a === 0 ? 'True' : 'False'));
    } else {
      q.opts.forEach(function (o, oi) {
        lines.push((LETTERS[oi] || '?') + ') ' + oneLine(o) + (oi === q.a ? ' *' : ''));
      });
    }
    if (q.ex) lines.push('Explanation: ' + oneLine(q.ex));
    return lines.join('\n');
  }

  /* Banks written by hand or by the old SQL use q/opts/a/ex; tolerate the
     o/question/answer spellings that have shown up in pasted JSON too. */
  function normalise(raw) {
    raw = raw || {};
    var opts = raw.opts || raw.o || raw.options || [];
    return {
      id: raw.id || '',
      q: raw.q || raw.question || '',
      opts: (Array.isArray(opts) ? opts : []).map(function (o) { return String(o); }),
      a: typeof raw.a === 'number' ? raw.a : (typeof raw.answer === 'number' ? raw.answer : 0),
      ex: raw.ex || raw.explanation || ''
    };
  }

  /* ---- ids -------------------------------------------------------------- */

  /* Teacher annotations hang off a question's id (annotations.question_id), so
     a re-saved bank has to keep the ids of the questions it still contains.
     Matching on the question's own text, not its position, means adding or
     removing a question in the middle does not move everyone's drawings. */
  function withIds(parsed, oldQs, keyPrefix) {
    var byText = {}, used = {}, maxN = 0;
    var prefix = slug(keyPrefix || 'q') || 'q';
    (oldQs || []).forEach(function (raw) {
      var o = normalise(raw);
      if (!o.id) return;
      var k = idKey(o.q);
      if (!byText[k]) byText[k] = o.id;
      var m = String(o.id).match(/(\d+)$/);
      if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
    });
    return (parsed || []).map(function (q) {
      var k = idKey(q.q), id = byText[k];
      if (id && !used[id]) { used[id] = true; }
      else { id = prefix + '-' + (++maxN); while (used[id]) id = prefix + '-' + (++maxN); used[id] = true; }
      return { id: id, q: q.q, opts: q.opts, a: q.a, ex: q.ex || '' };
    });
  }

  function idKey(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }

  function slug(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }

  var API = { parse: parse, toText: toText, withIds: withIds, slug: slug, normalise: normalise, LETTERS: LETTERS };
  if (typeof window !== 'undefined') window.GCQuestions = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof globalThis !== 'undefined') globalThis.GCQuestions = API;
})();
