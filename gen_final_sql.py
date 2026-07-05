#!/usr/bin/env python3
"""Generate the final Supabase SQL: question banks + study course + revision course.
Merges the book-extracted banks (ocr_output/questions/*.json) with the 248-bank
banks (ocr_output/questions/from-248/*.json), skips the all-guessed book banks for
evolution & DNA (the 248 bank supplies verified ones where available), splits
reliable vs needs-review, and wires lessons + tests into both courses."""
import json, glob, os

QDIR = 'ocr_output/questions'
# book banks whose answers are pure guesses (no key in the book) — prefer 248 instead
GUESSED_BOOK = {'ch1-m1-evolution', 'ch2-m4-dna-protein-synthesis'}

# module_key -> interactive lesson page (study course)
LESSON_HTML = {
    'ch1-m1-evolution':'evolution.html','ch1-m2-animal-behavior':'animal-behavior.html','ch1-m3-ecology':'ecology.html',
    'ch2-m1-cell-structure':'cell-structure.html','ch2-m2-cell-transport':'cell-transport.html',
    'ch2-m3-cell-division':'cell-division.html','ch2-m4-dna-protein-synthesis':'dna-protein-synthesis.html',
    'ch3-m1-biochemistry-enzymes':'biochemistry.html','ch3-m2-photosynthesis-respiration':'photosynthesis-respiration.html',
    'ch4-m1-classical-genetics':'classical-genetics.html','ch4-m2-molecular-genetics':'molecular-genetics.html',
    'ch5-m1-plants':'plants.html','ch6-m1-taxonomy':'taxonomy.html',
    'ch7-m1-circulatory-respiratory':'circulatory-respiratory.html',
    'ch7-m2-digestive-immune-excretory':'digestive-immune-excretory.html',
    'ch7-m3-reproductive-endocrine-nervous':'reproductive-endocrine-nervous.html',
}
# revision.html ?t= alias for the three inline-verified Ch1 tests; others use module_key
TALIAS = {'ch1-m1-evolution':'evolution','ch1-m2-animal-behavior':'animal-behavior','ch1-m3-ecology':'ecology'}
TITLES = {
    'ch1-m1-evolution':'Evolution','ch1-m2-animal-behavior':'Animal Behavior','ch1-m3-ecology':'Ecology',
    'ch2-m1-cell-structure':'Cell Structure','ch2-m2-cell-transport':'Cell Transport','ch2-m3-cell-division':'Cell Division',
    'ch2-m4-dna-protein-synthesis':'DNA & Protein Synthesis','ch3-m1-biochemistry-enzymes':'Biochemistry & Enzymes',
    'ch3-m2-photosynthesis-respiration':'Photosynthesis & Respiration','ch4-m1-classical-genetics':'Classical Genetics',
    'ch4-m2-molecular-genetics':'Molecular Genetics','ch5-m1-plants':'Plants','ch6-m1-taxonomy':'Taxonomy',
    'ch7-m1-circulatory-respiratory':'Circulatory & Respiratory','ch7-m2-digestive-immune-excretory':'Digestive, Immune & Excretory',
    'ch7-m3-reproductive-endocrine-nervous':'Reproductive, Endocrine & Nervous',
}
CH_ORDER = ['ch1','ch2','ch3','ch4','ch5','ch6','ch7']
CH_TITLE = {'ch1':'Chapter 1 · Evolution, Behavior & Ecology','ch2':'Chapter 2 · Foundations of Life',
    'ch3':'Chapter 3 · Biochemistry & Energy','ch4':'Chapter 4 · Patterns of Inheritance',
    'ch5':'Chapter 5 · Plants','ch6':'Chapter 6 · Classification & Taxonomy','ch7':'Chapter 7 · Human Anatomy & Physiology'}

def norm(q):
    return {'id':q['id'],'q':q['q'],'opts':q.get('opts') or q.get('o') or [],
            'a':q['a'],'ex':q.get('ex',''),'needs_review':bool(q.get('needs_review'))}

# ---- merge banks per module_key ----
banks = {}   # module_key -> list of questions
def add(path, is248):
    for f in glob.glob(path):
        d = json.load(open(f)); mk = d['module_key']
        if not is248 and mk in GUESSED_BOOK:      # skip guessed book banks; 248 supplies verified
            continue
        banks.setdefault(mk, []).extend(norm(q) for q in d['questions'])
add(f'{QDIR}/*.json', False)
add(f'{QDIR}/from-248/*.json', True)

# split each bank: verified questions -> graded tests; needs_review (diagram-
# dependent / no key) -> a separate file for the teacher to fix, kept out of tests
reliable, review = {}, {}
for mk, qs in banks.items():
    ok=[q for q in qs if not q['needs_review']]
    rv=[q for q in qs if q['needs_review']]
    if ok: reliable[mk]=ok
    if rv: review[mk]=rv

def dollar(js): return '$json$'+js+'$json$'
def emit_banks(d, path, header):
    lines=['-- '+header,'-- Run after supabase-portal-v2.sql.\n']
    for mk in sorted(d):
        qs=d[mk]; js=json.dumps(qs,ensure_ascii=False)
        title=(TITLES.get(mk,mk)+' — Practice Questions').replace("'","''")
        lines+=[f"insert into public.question_banks (module_key,title,questions) values",
                f"('{mk}','{title}', {dollar(js)}::jsonb)",
                "on conflict (module_key) do update set questions=excluded.questions,title=excluded.title,updated_at=now();\n"]
    open(path,'w').write("\n".join(lines))
emit_banks(reliable,'supabase-seed-questions.sql','FINAL verified question banks (book keys + 248-bank keys)')
emit_banks(review,'supabase-seed-questions-REVIEW.sql','NEEDS TEACHER REVIEW — no verified answer key; verify before assigning')

has_test = set(reliable)   # a module gets a student test only if it has verified questions

# ---- study course wiring ----
seed = json.load(open('portal-seed.json'))
def L(lid,ttl,url,desc):return {"id":lid,"type":"interactive","title":ttl,"description":desc,"url":url,"text":""}
for m in seed['modules']:
    mid=m['id']; mk=next((k for k in LESSON_HTML if k.startswith(mid+'-')),None)
    lessons=m.get('lessons',[])
    if mk and mk in LESSON_HTML and not any(l.get('type')=='interactive' for l in lessons):
        lessons.insert(0,L(mid+'-lesson',TITLES.get(mk,mid)+' — Lesson','/textbook/'+LESSON_HTML[mk],'Interactive lesson · sections + glossary'))
    if mk and mk in has_test and not any('revision.html' in (l.get('url') or '') for l in lessons):
        t=TALIAS.get(mk,mk); note='Timed · auto-graded · shuffled'
        pos=1 if lessons and lessons[0].get('type')=='interactive' else 0
        lessons.insert(pos,L(mid+'-test','Practice Test (timed)','/textbook/revision.html?t='+t,note))
    m['lessons']=lessons
study_js=json.dumps({"modules":seed['modules']},ensure_ascii=False)
study_title=seed['title']
open('supabase-study-course-lessons.sql','w').write(
f"""-- Study course: interactive lessons + timed tests wired into every module.
update public.courses set data = {dollar(study_js)}::jsonb, updated_at = now() where title = '{study_title}';
""")

# ---- revision course (all tests grouped by chapter) ----
def M(mid,title,lesson):return {"id":mid,"title":title,"lessons":[lesson]}
chapters=[]
for ch in CH_ORDER:
    mods=[]
    for mk in [k for k in sorted(has_test) if k.startswith(ch+'-')]:
        t=TALIAS.get(mk,mk); n=len(reliable[mk])
        desc=f'{n} questions · timed · shuffled'
        mods.append(M('rev-'+mk,TITLES.get(mk,mk)+' — Test',
            L('rev-'+mk+'-t',TITLES.get(mk,mk)+' Revision Test','/textbook/revision.html?t='+t,desc)))
    if mods: chapters.append({"id":"rev-"+ch,"title":CH_TITLE[ch],"_open":ch=='ch1',"modules":mods})
rev_js=json.dumps({"chapters":chapters},ensure_ascii=False); rev_title="ACT/EST Biology — Revision (Tests)"
open('supabase-revision-course-v2.sql','w').write(
f"""-- Revision (Tests) course: every module test, grouped by chapter.
update public.courses set data = {dollar(rev_js)}::jsonb, updated_at = now() where title = '{rev_title}';
insert into public.courses (title,intro,data,sort)
  select '{rev_title}','Timed, auto-graded practice tests — questions and options shuffle every attempt.', {dollar(rev_js)}::jsonb, 1
  where not exists (select 1 from public.courses where title = '{rev_title}');
""")

# ---- report ----
tot=sum(len(v) for v in banks.values())
print(f"banks: {len(banks)} modules, {tot} questions total")
print(f"  reliable (graded): {len(reliable)} modules, {sum(len(v) for v in reliable.values())} Qs")
print(f"  review-only:       {len(review)} modules -> {sorted(review)}")
print(f"study course: {sum(1 for m in seed['modules'])} modules updated")
print(f"revision course: {len(chapters)} chapters, {sum(len(c['modules']) for c in chapters)} tests")
for ch in chapters:
    print('   ',ch['title'],'->',[mm['id'].replace('rev-','') for mm in ch['modules']])
