# Gcourses Portal — Setup & What's New

This portal is **Supabase-backed** (email/password + Google auth). Students are
enrolled by email and only see courses they're enrolled in; admins manage
everything. This guide lists the one-time SQL to run and what each new feature does.

## Run the SQL, in this order

Open **Supabase → SQL Editor → New query**, paste each file's contents, **Run**.
All scripts are idempotent (safe to re-run).

1. **`supabase-schema.sql`** — base tables: `profiles`, `courses`, `enrollments`,
   the `is_admin()` helper + RLS. *(If you set the portal up before, this is already done.)*
2. **`supabase-portal-v2.sql`** — source-of-truth tables:
   - `question_banks` — all test questions live in the DB
   - `annotations` — teacher freehand drawings per question
   - `test_results` — every student's test scores (admins see them all)
   - `lesson_progress` — durable per-student lesson completion
3. **`supabase-seed-questions.sql`** — loads **all 16 module question banks
   (567 verified questions)** for Chapters 1–7. Answers come from the book's own
   answer keys plus the answer-keyed "248 questions" bank.
4. **`supabase-basics-course.sql`** — builds the **Full Course**: 17 modules
   (Chapters 1–7), each laid out as *Notes → Real Test PDF → Walkthrough Video*.
   Idempotent and order-independent (creates the course row if missing, then fills it).
5. **`supabase-revision-course-v2.sql`** — builds the **Revision** course:
   one auto-graded test per topic (16 topics via `question_banks` + `revision.html`),
   then **Real Test 1–9** (upload each exam PDF via admin ▸ upload).
6. **`supabase-cleanup-courses.sql`** — removes any leftover/duplicate courses,
   keeping only the two above (**Full Course** + **Revision**). Run this last.
7. *(optional)* **`supabase-seed-questions-REVIEW.sql`** — 20 diagram-dependent
   questions whose options are meaningless without the missing figure (e.g.
   "label part 1/2/3"). Kept out of the graded tests. Only load these if you
   re-attach the figures / rewrite the options.

You also need (one time): **Authentication → Providers → Email → turn OFF
"Confirm email"**, and (optional, for file uploads) a public Storage bucket
named `portal-files`.

## What's new

### Tests shuffle every attempt
`revision.html` and `mock-test.html` now shuffle **question order** and **answer
options** on every attempt, so the correct answer is never always the same letter.
`revision.html` loads its questions from `question_banks` (falling back to the
built-in verified sets if the DB has none).

### Teacher annotation ("Explain mode")
As an admin, open any test with `?explain=1` (e.g.
`/textbook/revision.html?t=ch2-m1-cell-structure&explain=1`). A drawing toolbar
appears — pick a colour, turn on **Draw**, mark up any question to explain the
answer, then **Save**. Drawings store in `annotations`. Students see them in the
**"See teacher explanations"** review after they submit a test (never during it,
so answers aren't leaked). In Explain mode questions are shown in fixed order so
your marks stay aligned.

### Scores & progress are saved
Every submitted test writes to `test_results`; every completed lesson writes to
`lesson_progress`. Admins see it all under **Manage → Results** (per student:
lessons done, attempts, average %, best score per test).

### Course & student management
**Manage → Courses** (create / edit / reorder / delete) and **Manage → Students**
(enroll by email, see everyone, remove) were already implemented and are unchanged.

## Content status (source: the OCR'd textbook)

| Chapter | Lessons | Tests |
|---|---|---|
| Ch 1 Evolution / Animal Behavior / Ecology | ✓ | ✓ (3 tests) |
| Ch 2 Cell Structure / Transport / Division / DNA | ✓ | ✓ (4 tests) |
| Ch 3 Biochemistry & Enzymes / Photosynthesis & Respiration | ✓ | ✓ (2 tests) |
| Ch 4 Classical + Molecular Genetics (+ Pedigrees practice) | ✓ | ✓ (2 tests) |
| Ch 5 Plants | ✓ | ✓ (1 test) |
| Ch 6 Taxonomy | ✓ | ✓ (1 test) |
| Ch 7 Circulatory/Respiratory · Digestive/Immune/Excretory · Reproductive/Endocrine/Nervous | ✓ | ✓ (3 tests) |
| Ch 8 Mastery review | (uses the 68-question mock exam) | mock-test.html |

**All 8 chapters now have interactive lessons; 16 timed tests (567 questions)
cover Chapters 1–7.** Lesson content came from the 24 module PDFs in
`drive-download-20260704T235518Z-3-001`; test questions from the book's
Test-Your-Knowledge banks + the answer-keyed "248 questions" bank.

## Data & source files (local, not deployed)
- `ocr_output/ACT E-Book_textlayer.txt` — full 282-page book text
- `ocr_output/modules/*.txt` — book split per module
- `ocr_output/questions/*.json` — extracted question banks (source of the seed SQL)
- `ocr_output/figure_labels.txt` — text found inside diagram images
