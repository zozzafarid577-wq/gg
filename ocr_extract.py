#!/usr/bin/env python3
"""
Reusable OCR pipeline for the gogo project.

Point it at any image (PNG/JPG/...) or PDF and it writes, per input, next to
the output dir:
  <name>.txt   -> plain recognized text, one line per detected text line
  <name>.json  -> full structured result (boxes, scores, per-page for PDFs)

Usage:
  ./.venv/bin/python ocr_extract.py "ACT E-Book (1) (1).pdf"
  ./.venv/bin/python ocr_extract.py *.png --out ocr_output --lang en
  ./.venv/bin/python ocr_extract.py page.jpg --min-score 0.6

Runs fully offline on CPU (Apple Silicon). First run downloads the OCR models
(~a few hundred MB) into the Paddle model cache; subsequent runs are local.
"""
import argparse
import json
import sys
from pathlib import Path


def build_ocr(lang: str):
    from paddleocr import PaddleOCR

    # PaddleOCR 3.x API. Disable the heavy doc-orientation / unwarping stages by
    # default for speed; they mostly matter for skewed full-page scans.
    return PaddleOCR(
        lang=lang,
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=True,
    )


def result_to_records(res) -> list:
    """Normalize one PaddleOCR result object into a list of
    {text, score, box} records, tolerant of minor API shape differences."""
    data = getattr(res, "json", None)
    if isinstance(data, dict):
        data = data.get("res", data)
    elif hasattr(res, "get"):
        data = res
    else:
        data = {}

    texts = data.get("rec_texts") or data.get("rec_text") or []
    scores = data.get("rec_scores") or []
    polys = data.get("rec_polys") or data.get("dt_polys") or data.get("dt_boxes") or []

    records = []
    for i, text in enumerate(texts):
        score = float(scores[i]) if i < len(scores) else None
        box = polys[i] if i < len(polys) else None
        if hasattr(box, "tolist"):
            box = box.tolist()
        records.append({"text": text, "score": score, "box": box})
    return records


def ocr_file(ocr, path: Path, out_dir: Path, min_score: float) -> int:
    print(f"\n=== OCR: {path.name} ===", flush=True)
    results = ocr.predict(input=str(path))

    pages = []
    for page_idx, res in enumerate(results):
        records = result_to_records(res)
        kept = [r for r in records if r["score"] is None or r["score"] >= min_score]
        pages.append({"page": page_idx + 1, "lines": kept})
        print(f"  page {page_idx + 1}: {len(kept)} lines", flush=True)

    stem = path.stem
    (out_dir / f"{stem}.json").write_text(
        json.dumps({"source": path.name, "pages": pages}, ensure_ascii=False, indent=2)
    )

    txt_lines = []
    for pg in pages:
        if len(pages) > 1:
            txt_lines.append(f"\n----- Page {pg['page']} -----")
        txt_lines.extend(r["text"] for r in pg["lines"])
    (out_dir / f"{stem}.txt").write_text("\n".join(txt_lines) + "\n")

    total = sum(len(pg["lines"]) for pg in pages)
    print(f"  -> {out_dir / (stem + '.txt')}  ({total} lines total)", flush=True)
    return total


def main():
    ap = argparse.ArgumentParser(description="OCR images or PDFs with PaddleOCR.")
    ap.add_argument("inputs", nargs="+", help="Image or PDF file paths")
    ap.add_argument("--out", default="ocr_output", help="Output directory (default: ocr_output)")
    ap.add_argument("--lang", default="en", help="OCR language (default: en)")
    ap.add_argument("--min-score", type=float, default=0.5, help="Drop lines below this confidence")
    args = ap.parse_args()

    paths = [Path(p) for p in args.inputs]
    missing = [p for p in paths if not p.exists()]
    if missing:
        print("Missing files: " + ", ".join(str(m) for m in missing), file=sys.stderr)
        sys.exit(1)

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    print("Loading PaddleOCR models (first run downloads them)...", flush=True)
    ocr = build_ocr(args.lang)

    grand = 0
    for p in paths:
        grand += ocr_file(ocr, p, out_dir, args.min_score)
    print(f"\nDone. {len(paths)} file(s), {grand} lines -> {out_dir}/", flush=True)


if __name__ == "__main__":
    main()
