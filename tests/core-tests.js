/* Shared test definitions. test.html runs them in the browser; scripts/test.mjs runs them in Node CI.
   Each test returns { pass, detail }. Every expected value is derived analytically, not from a previous run. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RiparianTests = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const close = (a, b, tol) => Math.abs(a - b) <= tol;
  const densify = (pts, step) => {
    const out = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
      for (let k = 1; k <= n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n });
    }
    return out;
  };

  return function defineTests(C, data) {
    const straight = () => C.orientShoreline(C.makeShoreline([{ x: -300, y: 0 }, { x: 300, y: 0 }]), { x: 0, y: -10 }); // land = north (y<0)
    return [
      {
        name: "1. Signed distance is exact on a straight shoreline (and the distance field interpolates it exactly)",
        run() {
          const sh = straight(); let maxErr = 0, fieldErr = 0;
          const f = C.buildField(sh, { x0: -100, y0: -100, x1: 100, y1: 100 }, 2);
          for (let x = -90; x <= 90; x += 7.3) for (let y = -90; y <= 90; y += 6.1) {
            maxErr = Math.max(maxErr, Math.abs(C.signedDistance(sh, x, y) - (-y)));
            fieldErr = Math.max(fieldErr, Math.abs(C.fieldAt(f, x, y) - (-y)));
          }
          return { pass: maxErr < 1e-9 && fieldErr < 1e-4, detail: `max |sd − analytic| = ${maxErr.toExponential(2)} ft; field bilinear error = ${fieldErr.toExponential(2)} ft` };
        }
      },
      {
        name: "2. Land/water sign stays correct at a sharp V-shaped cove tip (pseudo-normal test)",
        run() {
          // V opening north; land is INSIDE the V (y < −|x|). Near the tip, nearest-segment tests can return the wrong side.
          const sh = C.orientShoreline(C.makeShoreline([{ x: -120, y: -120 }, { x: 0, y: 0 }, { x: 120, y: -120 }]), { x: 0, y: -60 });
          let wrong = 0, naiveWrong = 0, n = 0;
          for (let x = -60; x <= 60; x += 1.7) for (let y = -60; y <= 60; y += 1.9) {
            const truthLand = y < -Math.abs(x); if (Math.abs(y + Math.abs(x)) < 1e-6) continue;
            const sd = C.signedDistance(sh, x, y); if ((sd > 0) !== truthLand) wrong++;
            const q = C.nearest(sh, x, y), nx = sh.nrm[q.i * 2], ny = sh.nrm[q.i * 2 + 1];      // naive: nearest segment's own normal
            if (((nx * (x - q.x) + ny * (y - q.y)) * sh.landSign > 0) !== truthLand) naiveWrong++;
            n++;
          }
          return { pass: wrong === 0 && naiveWrong > 0, detail: `${n} probe points: pseudo-normal misclassified ${wrong}; naive nearest-segment rule misclassified ${naiveWrong} (shows the bug this guards against)` };
        }
      },
      {
        name: "3. Collapsing offset at a narrow land spit: the miter offset self-intersects, the pruned offset does not",
        run() {
          // tapered land spit (30 ft → 12 ft wide) poking 150 ft into the water; a 40-ft inland offset must collapse across its base.
          const pts = densify([{ x: -200, y: -30 }, { x: -15, y: 0 }, { x: -6, y: 150 }, { x: 6, y: 150 }, { x: 15, y: 0 }, { x: 200, y: -20 }], 5);
          const sh = C.orientShoreline(C.makeShoreline(pts), { x: 0, y: -80 }), d = 40;
          const raw = C.miterOffset(sh, d), before = C.countSelfIntersections(raw);
          const pruned = C.pruneOffset(sh, raw, d), after = C.countSelfIntersections(pruned);
          const minD = Math.min(...pruned.map(p => Math.abs(C.signedDistance(sh, p.x, p.y))));
          const spitGone = pruned.every(p => p.y < 0);   // the offset no longer enters the spit
          return { pass: before > 0 && after === 0 && minD >= d - 1e-4 && spitGone,
            detail: `raw offset: ${before} self-intersections → pruned: ${after}; min vertex distance ${minD.toFixed(4)} ft (needs ≥ ${d}); ${raw.length}→${pruned.length} vertices` };
        }
      },
      {
        name: "4. Iso-contour offsets match the true distance and never self-intersect (wavy cove shoreline)",
        run() {
          const ctrl = []; for (let x = -60; x <= 320; x += 20) ctrl.push({ x, y: 240 - 40 * Math.exp(-(((x - 170) / 28) ** 2)) + 10 * Math.sin(x / 29) });
          const sh = C.orientShoreline(C.makeShoreline(C.catmullRom(ctrl, 10)), { x: 130, y: 20 });
          const f = C.buildField(sh, { x0: 0, y0: 0, x1: 260, y1: 320 }, 2);
          let maxErr = 0, inter = 0, verts = 0;
          for (const v of [25, 50, 75, 116.67]) for (const L of C.isoLines(f, v)) {
            const pl = L.map(p => ({ x: p[0], y: p[1] })); inter += C.countSelfIntersections(pl);
            for (const p of pl) { maxErr = Math.max(maxErr, Math.abs(C.signedDistance(sh, p.x, p.y) - v)); verts++; }
          }
          return { pass: maxErr < 0.5 && inter === 0 && verts > 200, detail: `${verts} offset vertices at 25/50/75/116.67 ft; max |true distance − target| = ${maxErr.toFixed(3)} ft (grid 2 ft); self-intersections = ${inter}` };
        }
      },
      {
        name: "5. Footprint ↔ buffer intersection: exact distance, a boundary case, rotation, and overlap area",
        run() {
          const sh = straight(), pl = sh.pts;
          const rect = C.rectCorners({ x: 0, y: -80, w: 20, h: 10, rot: 0 });             // near edge at y = −75
          const d0 = C.polygonPolylineDistance(rect, pl);
          const edgeOk = !C.polygonIntersectsBuffer(rect, pl, 75) && C.polygonIntersectsBuffer(rect, pl, 75.01);
          const rot = C.rectCorners({ x: 0, y: -80, w: 20, h: 10, rot: 30 });
          const dRot = C.polygonPolylineDistance(rot, pl), expectRot = 80 - (10 * Math.sin(Math.PI / 6) + 5 * Math.cos(Math.PI / 6));
          const st = { x: 0, y: -50, w: 40, h: 40, rot: 0 }, s = C.rectSamples(st, 4000);  // spans 30–70 ft; analytic area in [0,50) = 40 × 20
          let area = 0; for (let k = 0; k < s.n; k++) { const d = C.signedDistance(sh, s.X[k], s.Y[k]); if (d >= 0 && d < 50) area += s.cell; }
          const bound = st.w * Math.sqrt(s.cell);                                                  // one sample row: the discretization bound
          const pass = close(d0, 75, 1e-9) && edgeOk && close(dRot, expectRot, 1e-9) && Math.abs(area - 800) <= bound;
          return { pass, detail: `distance ${d0} (expect 75); 75-ft buffer: outside ✓ / 75.01-ft: inside ✓ = ${edgeOk}; rotated 30°: ${dRot.toFixed(6)} (expect ${expectRot.toFixed(6)}); sampled overlap ${area.toFixed(1)} sq ft vs exact 800 (error ${Math.abs(area - 800).toFixed(1)} ≤ one-row bound ${bound.toFixed(1)})` };
        }
      },
      {
        name: "6. Elevation datums, slope-scaled buffers, and lon/lat ↔ feet round trip",
        run() {
          const c = (s, slope, w) => C.resolveSpec(s, { slope, waterElev: w });
          const a = c({ contour: 1085 }, 12, 1071), b = c({ base: 35, slopeOver: 15, perPct: 2, max: 100 }, 30, 0),
            b2 = c({ base: 35, slopeOver: 15, perPct: 2, max: 100 }, 60, 0), b3 = c({ base: 35, slopeOver: 15, perPct: 2 }, 10, 0),
            p = c({ plus: [{ contour: 691 }, 500] }, 10, 681), m = c({ maxOf: [25, 50, { contour: 1075 }] }, 10, 1071);
          const o = { lon: -84.096, lat: 34.221 }, q = C.projectLonLat(-84.095, 34.222, o), back = C.unprojectLonLat(q.x, q.y, o);
          const rt = Math.max(Math.abs(back[0] + 84.095), Math.abs(back[1] - 34.222)) * 364000;
          const ftPerMilliDegLat = -C.projectLonLat(o.lon, o.lat + 0.001, o).y;
          const pass = close(a, 14 / 0.12, 1e-9) && b === 65 && b2 === 100 && b3 === 35 && p === 600 && m === 50 && rt < 1e-6 && ftPerMilliDegLat > 362 && ftPerMilliDegLat < 366;
          return { pass, detail: `1085 contour @12% = ${a.toFixed(3)} ft; slope buffer 30%→${b}, 60%→${b2} (cap), 10%→${b3}; 691+500 = ${p}; maxOf = ${m}; 0.001° lat = ${ftPerMilliDegLat.toFixed(2)} ft; round-trip error ${rt.toExponential(1)} ft` };
        }
      },
      {
        name: "7. Overlapping rules from 3 authorities: the most restrictive governs, and fixing it fixes the rest",
        run() {
          const pack = data.packs["ga-forsyth-lanier"]; if (!pack) return { pass: false, detail: "Lanier pack not loaded" };
          const sh = straight(), parcel = [{ x: -150, y: -400 }, { x: 150, y: -400 }, { x: 150, y: 0 }, { x: -150, y: 0 }];
          const site = { sd: (x, y) => C.signedDistance(sh, x, y), shore: sh, parcel, sideLines: [], slope: 12,
            structures: [{ id: "h", type: "house", x: 0, y: -48, w: 46, h: 36, rot: 0 }] };          // nearest wall 30 ft from water
          const r1 = C.evaluate(pack, site), ps = r1.perStructure[0];
          const ids = ps.findings.filter(f => f.sev === "violation").map(f => f.ruleId).sort().join(",");
          const g = ps.governing, need = 14 / 0.12;
          const band = C.effectiveBand([{ a: 0, b: 25 }, { a: 0, b: 50 }, { a: 0, b: 75 }]);
          site.structures[0].y -= g.shortfall + 0.01;                                                   // move by the governing shortfall only
          const r2 = C.evaluate(pack, site), left = r2.findings.filter(f => f.st && f.sev === "violation").length;
          const pass = ids === "FC-50,FC-75,USACE-01" && g.ruleId === "USACE-01" && close(g.shortfall, need - 30, 1e-6) && band.length === 1 && band[0].b === 75 && left === 0;
          return { pass, detail: `violations {${ids}}; governing ${g.ruleId}, shortfall ${g.shortfall.toFixed(2)} ft (expect ${(need - 30).toFixed(2)}); merged band 0–${band[0].b} ft; after moving by the shortfall: ${left} violations left` };
        }
      },
      {
        name: "8. Every shipped rule pack validates and matches rules/index.json (and a broken pack is rejected)",
        run() {
          const man = data.manifest, msgs = []; let ok = !!man && man.packs.length >= 5;
          for (const e of (man ? man.packs : [])) {
            const p = data.packs[e.id];
            if (!p) { ok = false; msgs.push(e.id + ": missing"); continue; }
            const v = C.validatePack(p);
            const verified = p.rules.filter(r => r.verified !== false).length;
            if (!v.ok || p.id !== e.id || p.rules.length !== e.rules || verified !== e.verifiedRules) { ok = false; msgs.push(e.id + ": " + (v.errors[0] || "manifest count mismatch")); }
            else msgs.push(`${e.id} ✓ (${p.rules.length} rules, ${verified} verified)`);
          }
          const bad = C.validatePack({ schemaVersion: "0.2", id: "Bad Id", name: "x", waterSurface: { elevation: 1 }, zones: [{ id: "z", inner: 0, outer: "fifty" }], rules: [{ id: "r", effect: "ban", zone: "nope" }] });
          ok = ok && !bad.ok && bad.errors.length >= 3;
          msgs.push(`negative control rejected with ${bad.errors.length} errors`);
          return { pass: ok, detail: msgs.join(" · ") };
        }
      }
    ];
  };
});
