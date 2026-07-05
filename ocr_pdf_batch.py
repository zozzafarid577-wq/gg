#!/usr/bin/env python3
"""
Batch-OCR a (possibly large) PDF page by page with PaddleOCR.

Renders each page with PyMuPDF at a chosen DPI, runs PaddleOCR, and writes
output incrementally so a long run is crash-resilient and resumable:
  <out>/<name>.txt         combined plain text with "Page N" markers
  <out>/<name>.pages/NNNN.json   one structured result per page (boxes+scores)

Resumable: on restart it skips pages whose per-page JSON already exists.

Usage:
  ./.venv/bin/python ocr_pdf_batch.py "textbook/ACT E-Book.pdf"
  ./.venv/bin/python ocr_pdf_batch.py file.pdf --dpi 200 --lang en --start 50 --end 60
"""
import argparse
import json
import sys
import tempfile
from pathlib import Path

import fitz  # PyMuPDF


def build_ocr(lang, orient=True):
    from paddleocr import PaddleOCR
    return PaddleOCR(
        lang=lang,
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=orient,
    )


def result_to_records(res):
    data = getattr(res, "json", None)
    if isinstance(data, dict):
        data = data.get("res", data)
    else:
        data = res if hasattr(res, "get") else {}
    texts = data.get("rec_texts") or []
    scores = data.get("rec_scores") or []
    polys = data.get("rec_polys") or data.get("dt_polys") or []
    out = []
    for i, t in enumerate(texts):
        box = polys[i] if i < len(polys) else None
        if hasattr(box, "tolist"):
            box = box.tolist()
        out.append({"text": t, "score": float(scores[i]) if i < len(scores) else None, "box": box})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("--out", default="ocr_output")
    ap.add_argument("--lang", default="en")
    ap.add_argument("--dpi", type=int, default=200)
    ap.add_argument("--min-score", type=float, default=0.5)
    ap.add_argument("--start", type=int, default=1, help="first page (1-based)")
    ap.add_argument("--end", type=int, default=0, help="last page (0 = all)")
    ap.add_argument("--no-orient", action="store_true", help="skip textline orientation model (faster)")
    ap.add_argument("--no-stitch", action="store_true", help="only write per-page JSON; skip combined .txt (for parallel workers)")
    args = ap.parse_args()

    pdf = Path(args.pdf)
    if not pdf.exists():
        sys.exit(f"No such file: {pdf}")

    out_dir = Path(args.out)
    pages_dir = out_dir / f"{pdf.stem}.pages"
    pages_dir.mkdir(parents=True, exist_ok=True)

    doc = fitz.open(str(pdf))
    n = doc.page_count
    end = args.end or n
    print(f"{pdf.name}: {n} pages; OCR pages {args.start}..{end} @ {args.dpi} dpi", flush=True)

    ocr = build_ocr(args.lang, orient=not args.no_orient)
    tmp = Path(tempfile.mkdtemp(prefix="ocr_pages_"))

    done = skipped = 0
    for i in range(args.start - 1, end):
        pageno = i + 1
        jpath = pages_dir / f"{pageno:04d}.json"
        if jpath.exists():
            skipped += 1
            continue
        pix = doc.load_page(i).get_pixmap(dpi=args.dpi)
        img = tmp / f"{pageno:04d}.png"
        pix.save(str(img))
        try:
            results = ocr.predict(input=str(img))
            recs = []
            for res in results:
                recs.extend(result_to_records(res))
        finally:
            img.unlink(missing_ok=True)
        kept = [r for r in recs if r["score"] is None or r["score"] >= args.min_score]
        jpath.write_text(json.dumps(
            {"page": pageno, "lines": kept}, ensure_ascii=False, indent=2))
        done += 1
        if pageno % 5 == 0 or pageno == end:
            print(f"  page {pageno}/{end}  ({len(kept)} lines)", flush=True)

    if args.no_stitch:
        print(f"\nDone (no stitch). OCR'd {done} new page(s), skipped {skipped}.", flush=True)
        return

    # Stitch every per-page json into one combined text file, in order.
    combined = out_dir / f"{pdf.stem}.txt"
    with combined.open("w") as f:
        for jp in sorted(pages_dir.glob("*.json")):
            d = json.loads(jp.read_text())
            f.write(f"\n===== Page {d['page']} =====\n")
            for ln in d["lines"]:
                f.write(ln["text"] + "\n")
    print(f"\nDone. OCR'd {done} new page(s), skipped {skipped} already-done.", flush=True)
    print(f"Combined text -> {combined}", flush=True)


if __name__ == "__main__":
    main()
