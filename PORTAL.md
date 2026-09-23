# Gcourses Portal

An internal learning portal (à la a clean AI-learning portal) with **two
sides — admin and student** — for the July 17 revision launch and beyond.

- **Page:** [`portal.html`](portal.html) — gated by the existing magic-link login.
- **Students** browse modules → lessons (recordings, PDFs, notes, links) with
  per-lesson "mark complete" progress tracking.
- **Admins** get an inline editor (the **Admin** button) to add / edit /
  reorder / delete modules and lessons and **Save** them for everyone.

## How content works

Each **module** holds **lessons**. A lesson is one of:

| Type        | What to add                                                        |
|-------------|--------------------------------------------------------------------|
| ▶ Recording | A YouTube, Vimeo, Loom, Google Drive, or direct `.mp4` link        |
| PDF         | A Drive/Dropbox/direct PDF link **or** a direct upload (≤ 4 MB)     |
| Notes/text  | Rich text — supports `**bold**`, `*italics*`, `` `code` `` & links |
| Link        | Any external resource (opens in a new tab)                         |
| (any)       | Recordings & PDFs can also carry notes shown beneath them          |

Pasting links works out of the box. Direct file upload is optional (see below).

## Backend

> **Note:** the portal runs entirely on **Supabase** — the older Vercel-KV +
> magic-link description that used to be here was out of date. `portal.html`
> talks to Supabase directly (no `/api/*` calls). See **`PORTAL_SETUP.md`** for
> the full, current setup and the SQL run order.

- **Auth:** Supabase email/password + Google OAuth (`sb.auth.*`).
- **Admin:** determined by `profiles.is_admin` (seeded for the admin emails in
  `supabase-schema.sql`).
- **Data:** `courses` (+ `enrollments`) hold the curriculum; `question_banks`,
  `annotations`, `test_results`, and `lesson_progress` (see
  `supabase-portal-v2.sql`) hold tests, teacher drawings, scores, and progress.
- **File uploads:** optional Supabase Storage bucket `portal-files`.

The files under `api/` and the magic-link `login.html` are **legacy** and no
longer used by the portal; they can be removed once you confirm no other page
depends on them.

## Practice tests (bulk questions)

**Manage → Practice tests** (admin) creates and edits the multiple-choice tests
students sit at `/textbook/revision.html?t=<key>`. One test = one row of
`question_banks`; they used to be written by hand in SQL
(`supabase-seed-questions.sql`), which is what this screen replaces.

Questions are written as **plain text**, one blank line between them:

```
1. What is the powerhouse of the cell?
A) Nucleus
B) Mitochondrion *
C) Ribosome
Explanation: It makes the cell's ATP.

Plants make their own food.
Answer: True
```

- The right option is marked with `*` (or named on an `Answer: B` line); options
  can be `A)` … or `-` …. A statement with only `Answer: True` becomes a
  True/False question. `Explanation:` is optional and shown after marking.
A question with `Answer:` and **no options** is a **fill in the blank**: the
student types it, and it is marked on the words — case, spacing and a trailing
full stop don't count against them. Accept more than one spelling with
`Answer: Osmosis | osmotic flow`.

**Matching questions** — one list, several statements — are written as they are
on the paper. The list is a `Terms:` line, or options on their own lines under a
line that says *match*; each statement says which one it takes with `= B` after
it, or `Answer: B` under it:

```
Match each statement to the correct process
Terms: Osmosis, Diffusion, Mitosis
1. Water moves across a membrane = A
2. Cell division = C
```

Each statement becomes its own question carrying the whole list, which is how
the hand-written banks already did it (one option array shared by a run of
questions). The list may be a `Terms:` line, lettered lines or plain lines, and
the lead-in, the list and the statements may each sit in their own block with
blank lines between — every layout reads the same.

- Anything that can't be read is **listed as you type and blocks saving**, so a
  test is never quietly saved two questions short. A typed (non-multiple-choice)
  answer is refused: the test page marks a chosen option, so there is nothing to
  mark.
- **Editing shows the test back as the same text** — fix twenty questions in one
  paste. Question ids follow the question text, so teacher annotations
  (`annotations.question_id`) stay attached even when the paper is reordered.
- To put a test in a course: add a **Practice test** lesson (Quick add) and pick
  it from the dropdown, or copy the student link from the Practice tests screen.

### How it is sat

Each test carries two settings (needs **`supabase-practice-tests-v4.sql`**; until
it is run, tests still save but stay practice/untimed and the screen says so):

| Setting | Effect for the student |
|---------|------------------------|
| **Practice** | Every question on one page, answered in any order. |
| **Mock exam** | Opens on a **Start mock** card — title, how many questions, how long, what to expect — and nothing runs until it is pressed. Then one question at a time, laid out like the public `mock-test.html`: progress bar, **⚑ Flag** to come back to a question, **⊞ All questions** to jump (answered / unanswered / current / flagged), Back, and Next that reads *Skip* when nothing is chosen and *See results* on the last one. The scratch layer does **not** open with the paper — it is offered as **✎ Scratch pad** and mounts only if the student asks. |
| **Time limit** | The clock counts **down**, goes red for the last minute, and **hands the test in by itself at zero**. |
| *(no limit)* | The clock counts up, as it always did. |

Submitting (or running out of time) shows the whole paper with the right answers,
explanations and the score, whichever mode it was sat in. Explain mode
(`?explain=1`, admin) is never paged and never on the clock.

**Submitting a mock emails the student their report** — score, how many right,
and the questions to go back over — through `/api/send-report` (Brevo), which
also bcc's `OWNER_EMAIL`, so the teacher gets a copy. It needs `BREVO_API_KEY`
and a verified `SENDER_EMAIL` in Vercel; without them the result card says the
email did not go out and why, and the score is still saved. Practice tests do
not send anything.

**Every sitting is recorded** in `test_results` — the student's own history and
the only thing Manage → Student progress reads. The result card says whether it
saved: *Saved to your progress ✓*, or the reason it did not, with a **Try again**
button. Someone who opens a test without being signed in is told their score is
not being recorded rather than being left to assume it was.

The conversion both ways lives in **`gc-questions.js`** (dependency-free,
browser + Node). Its tests: `node --test "tests/*.test.mjs"`.

## Gamification

The student course view is gamified to make working through modules more
motivating. Everything is **client-side** and stored per-device in
`localStorage` (key `gc_portal_game`) — no backend or PII involved.

- **XP & Levels** — every completed lesson is worth 100 XP. Levels (Seedling →
  Sprout → … → Legend) come from a rising XP curve, shown with a level badge
  and an XP progress bar in the course sidebar.
- **Daily streak** — a 🔥 counter that grows when you complete a lesson on
  consecutive days and resets if you skip a day.
- **Achievement badges** — eight unlockable badges (first lesson, 5 lessons,
  finish a module, finish a course, 3- and 7-day streaks, 5 lessons in a day,
  reach Level 5). Earned badges light up in the sidebar.
- **Per-module progress rings** — each module shows a ring with how many of its
  lessons are done, turning into a green ✓ when the module is fully complete.
- **Celebrations** — leveling up, finishing a module or course, and unlocking a
  badge each trigger a confetti burst and a celebratory pop-up.

## Notes

- Student progress is stored per-device in `localStorage` (no PII server-side).
- Large recordings should always be links (YouTube/Drive) — the 4 MB upload cap
  is a serverless limit, not a portal one.
