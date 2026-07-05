#!/usr/bin/env python3
"""
OCR the in-figure text (diagram labels) of a PDF's embedded raster images.

Complements text-layer extraction: the text layer already has all body text, but
labels baked INTO diagram bitmaps are invisible to it. This finds every unique
embedded image, skips chrome (logos/headers that repeat across many pages) and
tiny icons, OCRs the rest, and keeps only images that contain real text.

Resumable: one JSON per unique image; re-running skips finished ones.

Output:
  ocr_output/figures/<hash>.json     per-image {dim, pages, lines[]}
  ocr_output/figure_labels.txt       readable digest, figures grouped by page

Usage:
  ./.venv/bin/python ocr_figures.py "textbook/ACT E-Book.pdf"
"""
import argparse, hashlib, json, sys, tempfile
from collections import defaultdict
from pathlib import Path
import fitz


def build_ocr(lang):
    from paddleocr import PaddleOCR
    return PaddleOCR(
        lang=lang, use_doc_orientation_classify=False, use_doc_unwarping=False,
        use_textline_orientation=False,
        text_detection_model_name="PP-OCRv5_mobile_det",
        text_recognition_model_name="PP-OCRv5_mobile_rec",
    )


def records(res):
    d = getattr(res, "json", None)
    d = d.get("res", d) if isinstance(d, dict) else {}
    ts, ss = d.get("rec_texts") or [], d.get("rec_scores") or []
    return [{"text": t, "score": float(ss[i]) if i < len(ss) else None}
            for i, t in enumerate(ts)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("pdf")
    ap.add_argument("--out", default="ocr_output")
    ap.add_argument("--lang", default="en")
    ap.add_argument("--min-w", type=int, default=200)
    ap.add_argument("--min-h", type=int, default=140)
    ap.add_argument("--chrome-pages", type=int, default=20,
                    help="skip images that appear on >= this many pages (logos/headers)")
    ap.add_argument("--min-score", type=float, default=0.5)
    args = ap.parse_args()

    pdf = Path(args.pdf)
    if not pdf.exists():
        sys.exit(f"No such file: {pdf}")
    doc = fitz.open(str(pdf))

    # Map unique image content -> {pages, a representative xref, dim}
    uniq = defaultdict(lambda: {"pages": set(), "xref": None, "dim": None})
    for i in range(doc.page_count):
        for img in doc.load_page(i).get_images(full=True):
            xref = img[0]
            try:
                info = doc.extract_image(xref)
            except Exception:
                continue
            h = hashlib.md5(info["image"]).hexdigest()
            u = uniq[h]
            u["pages"].add(i + 1)
            u["dim"] = (info["width"], info["height"])
            if u["xref"] is None:
                u["xref"] = xref

    cands = []
    for h, u in uniq.items():
        w, ht = u["dim"]
        if w < args.min_w or ht < args.min_h:
            continue
        if len(u["pages"]) >= args.chrome_pages:
            continue  # chrome
        cands.append((h, u))
    cands.sort(key=lambda hu: min(hu[1]["pages"]))
    print(f"{pdf.name}: {len(uniq)} unique images; {len(cands)} candidates to OCR "
          f"(skipped chrome/small)", flush=True)

    fig_dir = Path(args.out) / "figures"
    fig_dir.mkdir(parents=True, exist_ok=True)
    ocr = build_ocr(args.lang)
    tmp = Path(tempfile.mkdtemp(prefix="fig_"))

    done = skipped = withtext = 0
    for idx, (h, u) in enumerate(cands, 1):
        jp = fig_dir / f"{h}.json"
        if jp.exists():
            skipped += 1
            continue
        try:
            pix = fitz.Pixmap(doc, u["xref"])
            if pix.n >= 5:  # CMYK/alpha -> RGB
                pix = fitz.Pixmap(fitz.csRGB, pix)
            png = tmp / f"{h}.png"
            pix.save(str(png))
            recs = []
            for res in ocr.predict(input=str(png)):
                recs.extend(records(res))
            png.unlink(missing_ok=True)
        except Exception as e:
            recs = [{"text": f"[error: {e}]", "score": None}]
        kept = [r for r in recs if (r["score"] or 0) >= args.min_score
                and len(r["text"].strip()) >= 3]
        jp.write_text(json.dumps(
            {"hash": h, "dim": u["dim"], "pages": sorted(u["pages"]), "lines": kept},
            ensure_ascii=False, indent=2))
        done += 1
        if kept:
            withtext += 1
        if idx % 10 == 0 or idx == len(cands):
            print(f"  {idx}/{len(cands)}  (with-text so far: {withtext})", flush=True)

    # Digest of figures that contain text, ordered by first page they appear on.
    entries = []
    for jp in fig_dir.glob("*.json"):
        d = json.loads(jp.read_text())
        if d["lines"]:
            entries.append(d)
    entries.sort(key=lambda d: (d["pages"][0], -d["dim"][0]))
    digest = Path(args.out) / "figure_labels.txt"
    with digest.open("w") as f:
        f.write(f"In-figure text from {pdf.name}\n")
        f.write(f"{len(entries)} figures with text (of {len(cands)} diagrams OCR'd)\n")
        for d in entries:
            pg = d["pages"]
            loc = f"p{pg[0]}" if len(pg) == 1 else f"pp{pg[0]}-{pg[-1]} ({len(pg)}x)"
            f.write(f"\n--- {loc}  [{d['dim'][0]}x{d['dim'][1]}] ---\n")
            for ln in d["lines"]:
                f.write(f"  {ln['text']}\n")
    print(f"\nDone. OCR'd {done} new, skipped {skipped}. "
          f"Figures with text: {len(entries)}. Digest -> {digest}", flush=True)


if __name__ == "__main__":
    main()
