# Crop Safe Area

Check a batch of proposed image crops before releasing creative assets. For each
output aspect ratio, see which crops preserve the required content and which
eligible crop retains the most important optional details. Works offline on a
JSON manifest of source-relative rectangles, so brand or product assets never
need to leave the editor or CI runner.

## Try it

Requires Node.js 20 or newer. No dependencies to install.

```sh
node audit.mjs examples/product-launch.json
node audit.mjs --strict examples/product-launch.json
node --test
```

The product-launch example picks the art-directed square over the centered square
because it keeps the weighted brand stamp. The vertical target has no eligible
crop: its near-center crop clips required content and its product-first crop
cuts too much of the headline. The strict command exits 1, so this file can
demonstrate how a release gate catches an issue.

## Add your own manifest

- `source`: original canvas `width` and `height` in pixels.
- `regions`: export or record rectangular bounds for faces, copy, marks, or other
  meaningful artwork. Each entry has a unique `id`, `rect`, and Boolean
  `required`. Required regions accept integer `minCoveragePct` (1–100, default
  100). Optional regions accept integer `weight` (1–1000, default 1).
- `targets`: one entry per placement, with unique `id`, integer `aspect` pair
  such as `[9,16]`, and a `candidates` array. Each candidate has a distinct
  `id` within the placement, plus a `rect`.
- Every `rect` is `{x, y, width, height}`. Use integer pixels with origin at
  the top-left and no scaling relative to the source. IDs use letters, digits,
  hyphens, and underscores. Dimensions are limited to 1,000,000 pixels per axis;
  manifests are capped at 100,000 crop–region comparisons.

The report flags out-of-bounds, wrong-aspect, or insufficient required coverage
and gives every candidate's percentage retained per region. The best candidate
must satisfy all required checks. Rank eligible candidates by weighted optional
coverage, measuring each region in hundredths of a percent rounded down, then
choose the lexicographically smallest ID on a tie. Required region thresholds
use exact integer area comparison, so a value just below the threshold never
passes on rounding. An absent optional score is reported as `null`.

Pass `-` to read stdin. The CLI prints JSON to stdout. Exit 0 means the report
was generated, exit 1 (only in strict mode) means at least one target has no
eligible crop, and exit 2 means usage, input, or schema error.

This is a geometry preflight. It does not render crops, infer bounding boxes,
predict text reflow, or simulate platform overlays; record required visible
content in the manifest before checking your candidates.

MIT license.
