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

  /* Every blank-line-separated block is one question — except a matching group
     ("Match the options below:" and a shared list), which becomes one question
     per statement, all sharing that list. That is how the hand-written banks
     already do it: one option array reused by a run of questions.

     A block that cannot be read is reported rather than dropped: a test quietly
     two questions short is worse than being told which paragraph to fix. */
  function parse(text) {
    var blocks = String(text == null ? '' : text).replace(/\r\n/g, '\n').split(/\n\s*\n/);
    var questions = [], problems = [], pool = null, poolBlock = null, poolUsed = false, awaitPool = false;
    function flushPool() {
      /* A list nothing below it ever answered is not a list — say so rather
         than swallowing the block. */
      if (poolBlock && !poolUsed) {
        problems.push({ block: poolBlock, why: 'these look like shared options, but no question under them answers by letter — write “= B” after each statement, or “Answer: B” under it', at: questions.length + 1 });
      }
      poolBlock = null; poolUsed = false; pool = null;
    }
    blocks.forEach(function (raw) {
      var block = raw.trim();
      if (!block) return;

      /* "1. Match the options below:" all by itself, with the list a blank line
         under it — and then the list, also alone. Neither is a question, so
         neither is an error; together they are the group's options. */
      if (/^(?:\d+\s*[).:\-]\s*)?[^\n]*$/.test(block) && block.indexOf('\n') < 0 && MATCH_RE.test(block)) {
        flushPool(); awaitPool = true; return;
      }
      if (awaitPool) {
        var bare = blockAsPool(block);
        if (bare) { awaitPool = false; pool = bare; poolBlock = block; poolUsed = false; return; }
        awaitPool = false;
      }

      var grp = parseGroupBlock(block);
      if (grp) {
        /* A list with its statements in the same block; or, when the paper puts
           a blank line after the list, a list on its own — held for the blocks
           that follow, which answer by letter alone. */
        if (grp.questions) { flushPool(); grp.questions.forEach(function (q) { questions.push(q); }); pool = grp.pool; poolUsed = true; return; }
        if (grp.why) { flushPool(); problems.push({ block: block, why: grp.why, at: questions.length + 1 }); return; }
        flushPool();
        pool = grp.pool; poolBlock = block; poolUsed = false;
        return;
      }
      var res = parseBlock(block, pool);
      if (res.q) { questions.push(res.q); if (res.usedPool) poolUsed = true; }
      else problems.push({ block: block, why: res.why, at: questions.length + 1 });
    });
    flushPool();
    return { questions: questions, problems: problems };
  }

  /* ---- matching groups --------------------------------------------------- */

  /* "Match the options below:" and the like. A stem ending in a colon is NOT
     enough — most questions end that way ("A bird's wing and an insect's wing
     are:"), and reading their options as a shared list would eat the question. */
  var MATCH_RE = /\bmatch(?:es|ing)?\b/i;
  /* "… = B", "… → B", "… (B)" — a statement naming its option. */
  var STMT_EQ_RE    = /^(.+?)\s*(?:=|→|->)\s*([A-Za-z])\s*$/;
  var STMT_PAREN_RE = /^(.+?)\s*\(\s*([A-Za-z])\s*\)\s*$/;
  var STAR_RE       = /[ \t][*✓]+[ \t]*$|^[*✓]\s*[A-Ha-h]\s*[).:\-]/;
  /* "Terms: Osmosis, Diffusion, Mitosis" — the whole list on one line. */
  var TERMS_RE      = /^terms?\s*[:\-]\s*(.+)$/i;

  /* A run of statements over one shared list of options. The list may be
     lettered ("A) Population") or bare ("Population"); a statement says which
     option is right with "= B", "(B)" or an "Answer: B" line under it.

     Read as a group only on an unmistakable signal — the lead-in says "match",
     or two or more statements name their option inline — and never when an
     option is starred, which makes it an ordinary question. Everything else
     falls through to parseBlock, which is what the other ~45 blocks of a paper
     are. */
  function parseGroupBlock(block) {
    var lines = block.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length < 3) return null;
    var isMatch = MATCH_RE.test(lines[0]);
    for (var s = 0; s < lines.length; s++) if (STAR_RE.test(lines[s])) return null;

    var pool = [], stmts = [], poolDone = false, inlineSeen = false, bad = false, termsSeen = false;
    for (var i = 1; i < lines.length && !bad; i++) {
      var line = lines[i];
      /* A "Terms:" line carries the whole list at once, comma separated. */
      var terms = line.match(TERMS_RE);
      if (terms && !poolDone) {
        terms[1].split(/[,;|]/).forEach(function (t) { if (t.trim()) pool.push(t.trim()); });
        /* The list is complete on that one line, so everything under it is a
           statement — including one whose answer is on the next line. */
        termsSeen = true; poolDone = true;
        continue;
      }
      var ans = line.match(ANS_RE);
      if (ans) {
        /* An "Answer:" line answers the line above it. Before any statement,
           that line was taken for an option — it was a statement all along. */
        var letter = ans[1].trim().match(/^([A-Za-z])\b/);
        if (!letter) { bad = true; break; }
        if (stmts.length && !stmts[stmts.length - 1].letter) stmts[stmts.length - 1].letter = letter[1];
        else if (!stmts.length && pool.length && isMatch) stmts.push({ text: stripOptLetter(pool.pop()), letter: letter[1] });
        else { bad = true; break; }
        poolDone = true;
        continue;
      }
      var m = line.match(STMT_EQ_RE) || line.match(STMT_PAREN_RE);
      if (m) { stmts.push({ text: m[1].replace(NUM_RE, '').trim(), letter: m[2] }); poolDone = true; inlineSeen = true; continue; }
      if (poolDone) { stmts.push({ text: line.replace(NUM_RE, '').trim(), letter: null }); continue; }
      pool.push(line);
    }
    if (bad || pool.length < 2) return null;
    /* A "Terms:" line is as plain a signal as the word "match". */
    if (!isMatch && !termsSeen && !(inlineSeen && stmts.length >= 2)) return null;
    /* Answer lines alone, with nothing said inline, need more than one
       statement to be a group rather than a mis-read ordinary question. */
    if (!inlineSeen && stmts.length === 1) return null;

    var opts = pool.map(stripOptLetter);
    /* Held for the blocks below it: a list with nothing to answer yet. */
    if (!stmts.length) return { pool: opts };

    var out = [], why = '';
    stmts.forEach(function (s) {
      if (why) return;
      if (!s.text) { why = 'a statement with no text — every line under the options should be a statement'; return; }
      if (!s.letter) { why = 'the statement “' + s.text.slice(0, 40) + '” has no answer — write “= B” after it, or “Answer: B” under it'; return; }
      var a = s.letter.toUpperCase().charCodeAt(0) - 65;
      if (a < 0 || a >= opts.length) {
        why = 'the statement “' + s.text.slice(0, 40) + '” answers ' + s.letter.toUpperCase() +
              ', but there ' + (opts.length === 1 ? 'is only 1 option' : 'are only ' + opts.length + ' options') + ' to choose from';
        return;
      }
      out.push({ q: s.text, opts: opts.slice(), a: a, ex: '' });
    });
    if (why) return { why: why, pool: opts };
    return { questions: out, pool: opts };
  }

  /* A block that is nothing but a list of options — what follows a lead-in of
     its own. Any answer, marker or star means it is a question, not a list. */
  function blockAsPool(block) {
    var lines = block.split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length < 2) return null;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (ANS_RE.test(l) || EXPL_RE.test(l) || STAR_RE.test(l)) return null;
      if (STMT_EQ_RE.test(l) || STMT_PAREN_RE.test(l)) return null;
    }
    return lines.map(stripOptLetter);
  }

  /* "A) Population" and "- Population" in a pool are just "Population". */
  function stripOptLetter(line) {
    var s = String(line == null ? '' : line).trim().replace(/^[(\[]\s*([A-Ha-h])\s*[)\]]/, '$1)');
    var m = s.match(LETTER_RE) || s.match(BULLET_RE);
    return (m ? (m[2] != null ? m[2] : m[1]) : s).trim();
  }

  function parseBlock(block, pool) {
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
      /* A question under a "Match the options below:" list, with the list a
         blank line above it: it answers by letter alone, so borrow that list. */
      var poolLetter = answerRaw && pool && pool.length > 1 && answerRaw.match(/^([A-Ha-h])\s*$/);
      if (poolLetter) {
        var pa = poolLetter[1].toUpperCase().charCodeAt(0) - 65;
        if (pa >= 0 && pa < pool.length) return { q: { q: q, opts: pool.slice(), a: pa, ex: ex }, usedPool: true };
        return { why: 'it answers ' + poolLetter[1].toUpperCase() + ', but the options above it only go up to ' + LETTERS[pool.length - 1] };
      }
      /* Fill in the blank: no options, a typed answer. Several spellings can
         be accepted, written "Answer: Osmosis | osmotic flow". */
      if (answerRaw) {
        var accept = answerRaw.split('|').map(function (x) { return x.trim(); }).filter(Boolean);
        if (!accept.length) return { why: 'the answer line is empty' };
        return { q: { q: q, type: 'fill', opts: [], a: null, ans: accept.join(' | '), ex: ex } };
      }
      return { why: 'no options — list them as A) … B) … or - …, and mark the right one with *, or give it a typed answer with "Answer: …"' };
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
    /* Fill in the blank: the typed answer, exactly as it was written. */
    if (q.type === 'fill') {
      lines.push('Answer: ' + oneLine(q.ans));
      if (q.ex) lines.push('Explanation: ' + oneLine(q.ex));
      return lines.join('\n');
    }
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
    var ans = raw.ans != null ? String(raw.ans) : '';
    return {
      id: raw.id || '',
      q: raw.q || raw.question || '',
      /* 'fill' = the student types the answer; anything else is a choice. */
      type: (raw.type === 'fill' || (!opts.length && ans)) ? 'fill' : 'mcq',
      opts: (Array.isArray(opts) ? opts : []).map(function (o) { return String(o); }),
      a: typeof raw.a === 'number' ? raw.a : (typeof raw.answer === 'number' ? raw.answer : 0),
      ans: ans,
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
      var row = { id: id, q: q.q, opts: q.opts || [], a: q.a, ex: q.ex || '' };
      if (q.type === 'fill') { row.type = 'fill'; row.ans = q.ans || ''; row.a = null; }
      return row;
    });
  }

  function idKey(s) { return String(s == null ? '' : s).toLowerCase().replace(/\s+/g, ' ').trim(); }

  /* ---- marking a typed answer ------------------------------------------- */

  /* Fill-in-the-blank is marked on the words, not the typing: case, stray
     spaces and a trailing full stop do not decide it. `ans` may list the
     spellings to accept, "Osmosis | osmotic flow".
     Collapse the spaces BEFORE stripping the punctuation — "osmosis. " ends in
     a space, so stripping first leaves the full stop and marks it wrong. */
  function tidy(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/\s+/g, ' ').trim()
      .replace(/[.,;:!?]+$/, '').trim();
  }
  function accepts(ans) {
    return String(ans == null ? '' : ans).split('|').map(tidy).filter(Boolean);
  }
  function marksAs(ans, typed) {
    var t = tidy(typed);
    return !!t && accepts(ans).indexOf(t) >= 0;
  }

  function slug(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  }

  var API = { parse: parse, toText: toText, withIds: withIds, slug: slug, normalise: normalise,
              marksAs: marksAs, accepts: accepts, LETTERS: LETTERS };
  if (typeof window !== 'undefined') window.GCQuestions = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  if (typeof globalThis !== 'undefined') globalThis.GCQuestions = API;
})();
