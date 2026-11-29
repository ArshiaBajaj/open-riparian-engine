# Contributing a rule pack

Anyone can add a county, city, utility, or Army Corps lake. A rule pack is one JSON file plus one manifest entry. You never touch the geometry code.

## 1. Before you start
- Find the **primary source**: the ordinance section, Shoreline Management Plan, or utility guidelines. Summaries from realtors or blogs can point you to a source but can't be the citation.
- Check `rules/index.json` to make sure the lake isn't already covered. If it is, improve that pack.

## 2. Create `rules/<state>-<county>-<lake>.json`
Copy the pack that is closest to yours (e.g. `ga-forsyth-lanier.json`) and edit it. The required fields:

| Field | Meaning |
|---|---|
| `schemaVersion` | `"0.2"` |
| `id` | lowercase kebab-case, the same as the filename (`nc-wake-falls`) |
| `name`, `state`, `waterbody`, `lastReviewed` | display + audit info (`lastReviewed` = YYYY-MM-DD) |
| `waterSurface.elevation` | the regulatory waterline (full pool / full pond / conservation pool), ft |
| `jurisdictions[]` | `{ id, name }` for each authority |
| `parcel.privateBoundary` | where private land starts: `0` (the waterline) or a distance spec. Add `"placeholder": true` if you're estimating it |
| `zones[]` | `{ id, label, authority, inner, outer, color }`: bands measured from the waterline. Negative = water |
| `rules[]` | see below |
| `sources[]` | `{ title, url }` for every document you used |
| `verificationNotes[]` | anything you could not confirm |

**Distance specs** (for `inner`, `outer`, `privateBoundary`):
`50` (feet) · `{"contour": 1085}` (an elevation, converted using the site slope) · `{"base": 35, "slopeOver": 15, "perPct": 2, "max": 100}` (widens on steep ground) · `{"maxOf": [...]}` · `{"minOf": [...]}` · `{"plus": [...]}`

**Rule effects:**
`prohibit` · `requirePermit` · `requireWithin` (zone-based, need `zone` + `appliesTo`) ·
`maxArea` · `maxFootprint` · `maxDimension` · `minDimension` · `maxReach` · `maxCoveFraction` · `minSideLineClearance` (need `value` + `appliesTo`) ·
`maxImperviousPct` · `maxImperviousSqFt` (parcel-wide, need `value`) · `advisory` (informational).

`appliesTo` picks structures: `{"types": ["deck","patio"]}`, `{"impervious": true}`, `{"disturbance": true}`, or `{"all": true}`. Use `except` to exclude types, and `when: {"slopeGt": 25}` (or `slopeGte`, `slopeLt`, `slopeLte`) for slope conditions.

Structure types: `house, deck, patio, retaining_wall, dock_gangway, dock_float, riprap, underbrush`.

## 3. The honesty rules (PRs are rejected without these)
1. **Every rule has a `citation`** naming the ordinance section or document.
2. **Set `"verified": false`** on any rule or zone you could not confirm in the primary text. Unverified rules still run, but they are labeled UNVERIFIED in the app and on printed reports.
3. **Never present a waterline elevation as a property line.** If you don't have the surveyed government boundary, mark it as a placeholder.

## 4. Register it and test
1. Add an entry to `rules/index.json`. The `rules` and `verifiedRules` counts must match your file.
2. Run:
   ```bash
   node scripts/test.mjs      # validates every pack + runs the 8 geometry tests
   node scripts/build.mjs     # regenerates bundle.js (offline copy)
   ```
3. Open `index.html`, pick your pack, load the sample cove, and confirm the findings make sense.

## 5. Open the pull request
Title: `rules: add <Lake> / <County>, <ST>`. In the description, list:
- the sources you used (with links)
- which rules are `verified: false` and why
- one screenshot of the app with your pack applied

CI (`.github/workflows/ci.yml`) runs the validator, the tests, and a stale-bundle check. All three must pass.

## Updating an existing pack
Change the rule, update `lastReviewed`, add the new source, and explain what changed in the PR. If an agency changed its rules, link the notice.

## Code contributions
Geometry changes go in `riparian-core.js` and must come with a test in `tests/core-tests.js` whose expected value is derived analytically, not copied from a previous run.
