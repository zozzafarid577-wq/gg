# Course Module PDFs

Drop the module PDF files in **this folder** (`modules/`). Once they're here and pushed,
they serve directly from the site at `https://<site>/modules/<filename>` — replacing the
old Google Drive download links on `pricing.html`.

## Expected filenames

Name the files **exactly** as below so the pricing-page links match. Lowercase, hyphens, no spaces.

| Pricing-page card | Put a file named |
|-------------------|------------------|
| Evolution I — Full Module | `evolution-1-full-module.pdf` |
| Evolution I — Test Your Knowledge | `evolution-1-test.pdf` |
| Animal Behavior II — Full Module | `animal-behavior-2-full-module.pdf` |
| Animal Behavior — Test Your Knowledge | `animal-behavior-test.pdf` |
| Ecology III — Full Module *(currently locked)* | `ecology-3-full-module.pdf` |
| Ecology — Test Your Knowledge *(currently locked)* | `ecology-3-test.pdf` |

If you'd rather use different names, just tell me the names you used and I'll match the links to them.

## After you add files

Tell me, and I'll switch the `href`s in `pricing.html` from Google Drive to `modules/<filename>`,
then commit and push.
