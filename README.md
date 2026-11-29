# Open Riparian & Shoreline Compliance Engine

An open-source, in-browser pre-check for lakefront projects. It takes a parcel and a shoreline, offsets the waterline into regulatory buffers, and audits docks, decks, patios and walls against **pluggable JSON rule packs**. Each pack covers one county, utility, or Army Corps lake.

**Live demo:** https://arshiabajaj.github.io/open-riparian-engine/ · **Tests:** https://arshiabajaj.github.io/open-riparian-engine/test.html

> ⚠️ Research prototype. Not a survey, permit, or legal determination. Rules marked `"verified": false` have not been confirmed against the primary ordinance text.

## What it does
- **Geometry core (`riparian-core.js`)**: exact signed distance with pseudo-normals, a distance field, offset curves drawn as iso-contours (they cannot self-intersect), miter offsets with loop pruning, exact footprint-to-buffer distance, lon/lat ↔ feet projection, and multi-authority conflict resolution. It has no dependencies and runs in the browser and in Node.
- **Rule registry (`rules/`)**: 5 lake packs (Lanier, Allatoona, Hartwell, Norman, Travis). Every rule carries a citation and a `verified` flag.
- **App (`index.html`)**: switch rule packs, import GeoJSON parcels and shorelines, drag structures, read a live audit, and print a pre-permit site summary.
- **Tests (`test.html`, `scripts/test.mjs`)**: 8 edge-case tests, with expected values derived from closed-form geometry. CI runs them on every push and pull request.

## Repo layout
```
index.html            app (fetches rules/; falls back to bundle.js when opened as file://)
riparian-core.js      geometry + rule evaluator (UMD)
test.html             browser test runner
tests/core-tests.js   the 8 tests (shared by the browser and Node)
rules/index.json      registry manifest
rules/*.json          one rule pack per jurisdiction
samples/*.geojson     sample site (synthetic geometry)
bundle.js             AUTO-GENERATED offline copy of rules/ + samples/
scripts/build.mjs     rebuilds bundle.js     (node scripts/build.mjs)
scripts/test.mjs      validates packs + runs tests (node scripts/test.mjs)
.github/workflows/ci.yml
```

## Run locally
Open `index.html` directly, or serve the folder (needed to load the live `rules/` files):
```bash
python3 -m http.server 8000   # then visit http://localhost:8000
node scripts/test.mjs         # validate packs + run tests
```

## Importing a real site
Upload a GeoJSON FeatureCollection with:
- `properties.role: "parcel"`: a Polygon
- `properties.role: "shoreline"`: a LineString tracing the regulatory waterline (e.g. the 1,071-ft contour)
- optional `"opposite_shoreline"` (LineString) and `"opposite_land"` (Polygon), which enable the cove-width rules

Lon/lat (WGS84) is projected to local feet automatically. Projected coordinates are assumed to be feet unless `properties.units` is `"m"`.

## Known limitations (roadmap)
1. Terrain is a single uniform slope. Next: LiDAR elevation for true contours.
2. The USACE property lines in the packs are elevation placeholders. Next: import the surveyed government boundary as its own layer.
3. Overlapping structures double-count impervious area. Next: compute the union of footprints.
4. Buffer fills are rasterized at about 0.4–1 ft. Next: exact polygon buffers (Clipper2), checked against the iso-contours.

## License
MIT. See `LICENSE`. Rule data is a good-faith summary of public ordinances. Always cite and check the source.
