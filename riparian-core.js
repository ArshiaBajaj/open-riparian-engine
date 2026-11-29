/*!
 * riparian-core.js: Open Riparian & Shoreline Compliance Engine, geometry + rule core
 * Pure functions only: no DOM and no network. Runs in browsers (window.RiparianCore) and Node (require).
 * Units: feet. World coordinates are screen-like (x → east, y → south), so imported northings are negated.
 * License: MIT
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RiparianCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  const VERSION = "2.0.0";
  const EPS = 1e-9;

  /* ───────────────────────── 1. Curves ───────────────────────── */
  function catmullRom(ctrl, subdiv) {
    subdiv = subdiv || 10;
    const P = ctrl, out = [];
    if (P.length < 2) return P.slice();
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      for (let k = 0; k < subdiv; k++) {
        const t = k / subdiv, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
      }
    }
    out.push({ x: P[P.length - 1].x, y: P[P.length - 1].y });
    return out;
  }

  /* ─────────── 2. Shoreline: exact signed distance using angle-weighted pseudo-normals ───────────
     The sign test at a vertex uses the sum of the adjacent segment normals (the Bærentzen–Aanæs
     pseudo-normal). That keeps the inside/outside test correct at sharp concave or convex cove
     tips, where a naive "nearest segment" test returns the wrong side. */
  function makeShoreline(pts, landSign) {
    const clean = [];
    for (const p of pts) { const q = clean[clean.length - 1]; if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-7) clean.push({ x: p.x, y: p.y }); }
    const n = clean.length - 1;
    if (n < 1) throw new Error("shoreline needs at least 2 distinct points");
    const seg = new Float64Array(n * 5), nrm = new Float64Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = clean[i], b = clean[i + 1], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      seg.set([a.x, a.y, dx, dy, 1 / (dx * dx + dy * dy)], i * 5);
      nrm[i * 2] = -dy / L; nrm[i * 2 + 1] = dx / L;
    }
    const vn = new Float64Array((n + 1) * 2);
    for (let k = 0; k <= n; k++) {
      let x = 0, y = 0;
      if (k > 0) { x += nrm[(k - 1) * 2]; y += nrm[(k - 1) * 2 + 1]; }
      if (k < n) { x += nrm[k * 2]; y += nrm[k * 2 + 1]; }
      vn[k * 2] = x; vn[k * 2 + 1] = y;
    }
    return { pts: clean, n, seg, nrm, vn, landSign: landSign === -1 ? -1 : 1 };
  }
  /** nearest point on the shoreline: {d, x, y, i, t} */
  function nearest(sh, x, y) {
    const seg = sh.seg; let best = Infinity, bi = 0, bt = 0;
    for (let i = 0; i < sh.n; i++) {
      const o = i * 5, ax = seg[o], ay = seg[o + 1], dx = seg[o + 2], dy = seg[o + 3];
      let t = ((x - ax) * dx + (y - ay) * dy) * seg[o + 4];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + t * dx - x, ey = ay + t * dy - y, d = ex * ex + ey * ey;
      if (d < best) { best = d; bi = i; bt = t; }
    }
    const o = bi * 5;
    return { d: Math.sqrt(best), x: seg[o] + bt * seg[o + 2], y: seg[o + 1] + bt * seg[o + 3], i: bi, t: bt };
  }
  /** signed distance: + on land, − in water */
  function signedDistance(sh, x, y) {
    const q = nearest(sh, x, y);
    let s;
    if (q.t > 0 && q.t < 1) s = sh.nrm[q.i * 2] * (x - q.x) + sh.nrm[q.i * 2 + 1] * (y - q.y);
    else { const k = q.t <= 0 ? q.i : q.i + 1; s = sh.vn[k * 2] * (x - q.x) + sh.vn[k * 2 + 1] * (y - q.y); }
    return (s >= 0 ? 1 : -1) * sh.landSign * q.d;
  }
  /** choose landSign so that a known land point (e.g. the parcel centroid) is positive */
  function orientShoreline(sh, landPoint) {
    sh.landSign = 1;
    if (signedDistance(sh, landPoint.x, landPoint.y) < 0) sh.landSign = -1;
    return sh;
  }

  /* ───────────────────────── 3. Distance field ───────────────────────── */
  function buildField(sh, bbox, G) {
    const nx = Math.max(2, Math.ceil((bbox.x1 - bbox.x0) / G) + 1), ny = Math.max(2, Math.ceil((bbox.y1 - bbox.y0) / G) + 1);
    const F = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) F[j * nx + i] = signedDistance(sh, bbox.x0 + i * G, bbox.y0 + j * G);
    return { F, nx, ny, G, x0: bbox.x0, y0: bbox.y0 };
  }
  function fieldAt(f, x, y) {
    const fx = Math.min(Math.max((x - f.x0) / f.G, 0), f.nx - 1.0001), fy = Math.min(Math.max((y - f.y0) / f.G, 0), f.ny - 1.0001);
    const i = fx | 0, j = fy | 0, tx = fx - i, ty = fy - j, F = f.F, nx = f.nx;
    const a = F[j * nx + i], b = F[j * nx + i + 1], c = F[(j + 1) * nx + i], d = F[(j + 1) * nx + i + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  /* ─────────── 4. Offset curves ───────────
     (a) isoLines: marching squares on the distance field. An iso-line of a true distance
         function cannot cross itself, so every offset is free of self-intersections by construction.
     (b) miterOffset + pruneOffset: the classical vector offset, kept for comparison and testing. */
  function isoLines(f, v) {
    const F = f.F, nx = f.nx, ny = f.ny, G = f.G, segs = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = F[j * nx + i], b = F[j * nx + i + 1], c = F[(j + 1) * nx + i + 1], d = F[(j + 1) * nx + i];
      const code = (a > v ? 8 : 0) | (b > v ? 4 : 0) | (c > v ? 2 : 0) | (d > v ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const x = f.x0 + i * G, y = f.y0 + j * G, L = (p, q) => (v - p) / ((q - p) || EPS);
      const T = [x + G * L(a, b), y], R = [x + G, y + G * L(b, c)], B = [x + G * L(d, c), y + G], Lf = [x, y + G * L(a, d)];
      switch (code) {
        case 1: case 14: segs.push([Lf, B]); break;
        case 2: case 13: segs.push([B, R]); break;
        case 3: case 12: segs.push([Lf, R]); break;
        case 4: case 11: segs.push([T, R]); break;
        case 5: segs.push([Lf, T], [B, R]); break;
        case 6: case 9: segs.push([T, B]); break;
        case 7: case 8: segs.push([Lf, T]); break;
        case 10: segs.push([T, R], [Lf, B]); break;
      }
    }
    return chainSegments(segs);
  }
  function chainSegments(segs) {
    const k = p => Math.round(p[0] * 256) + "," + Math.round(p[1] * 256), map = new Map();
    segs.forEach((s, idx) => { for (const e of [0, 1]) { const kk = k(s[e]); if (!map.has(kk)) map.set(kk, []); map.get(kk).push(idx); } });
    const used = new Uint8Array(segs.length), lines = [];
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue; used[i] = 1;
      const fwd = [segs[i][1]], back = [];
      for (const dir of [1, -1]) {
        let end = dir === 1 ? segs[i][1] : segs[i][0];
        for (;;) {
          const cand = (map.get(k(end)) || []).find(j => !used[j]);
          if (cand === undefined) break;
          used[cand] = 1;
          const s = segs[cand], nxt = k(s[0]) === k(end) ? s[1] : s[0];
          (dir === 1 ? fwd : back).push(nxt); end = nxt;
        }
      }
      lines.push(back.reverse().concat([segs[i][0]], fwd));
    }
    return lines;
  }
  /** true miter offset toward the land side: each offset edge sits exactly d from its source edge */
  function miterOffset(sh, d, miterLimit) {
    miterLimit = miterLimit || 6;
    const P = sh.pts, n = sh.n, s = sh.landSign, out = [];
    for (let k = 0; k <= n; k++) {
      const n0 = k > 0 ? [sh.nrm[(k - 1) * 2], sh.nrm[(k - 1) * 2 + 1]] : null, n1 = k < n ? [sh.nrm[k * 2], sh.nrm[k * 2 + 1]] : null;
      let mx, my;
      if (n0 && n1) {
        const bx = n0[0] + n1[0], by = n0[1] + n1[1], bl = Math.hypot(bx, by);
        if (bl < 1e-6) { mx = n1[0]; my = n1[1]; }
        else { const ux = bx / bl, uy = by / bl, cos = ux * n1[0] + uy * n1[1], sc = Math.min(1 / Math.max(cos, 1e-6), miterLimit); mx = ux * sc; my = uy * sc; }
      } else { const m = n0 || n1; mx = m[0]; my = m[1]; }
      out.push({ x: P[k].x + s * d * mx, y: P[k].y + s * d * my });
    }
    return out;
  }
  function segIntersect(p, q, r, t) {
    const d = (q.x - p.x) * (t.y - r.y) - (q.y - p.y) * (t.x - r.x);
    if (Math.abs(d) < 1e-12) return null;
    const u = ((r.x - p.x) * (t.y - r.y) - (r.y - p.y) * (t.x - r.x)) / d, v = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
    if (u > 1e-9 && u < 1 - 1e-9 && v > 1e-9 && v < 1 - 1e-9) return { x: p.x + u * (q.x - p.x), y: p.y + u * (q.y - p.y) };
    return null;
  }
  function countSelfIntersections(pl) {
    let c = 0;
    for (let i = 0; i < pl.length - 1; i++) for (let j = i + 2; j < pl.length - 1; j++) if (segIntersect(pl[i], pl[i + 1], pl[j], pl[j + 1])) c++;
    return c;
  }
  /** Removes the swallowtail loops that form at sharp concave coves, then drops any vertex that
      falls inside the true buffer (|sd| < d). Repeats until stable. */
  function pruneOffset(sh, pl, d, tol) {
    tol = tol == null ? 1e-6 * Math.max(1, d) : tol;
    let cur = pl.slice();
    for (let pass = 0; pass < 25; pass++) {
      let changed = false;
      outer: for (let i = 0; i < cur.length - 1; i++) {
        for (let j = cur.length - 2; j >= i + 2; j--) {
          const X = segIntersect(cur[i], cur[i + 1], cur[j], cur[j + 1]);
          if (X) { cur = cur.slice(0, i + 1).concat([X], cur.slice(j + 1)); changed = true; break outer; }
        }
      }
      if (changed) continue;
      const keep = cur.filter(p => Math.abs(signedDistance(sh, p.x, p.y)) >= d - tol);
      if (keep.length !== cur.length) { cur = keep; changed = true; }
      if (!changed) break;
    }
    return cur;
  }

  /* ───────────────────────── 5. Polygons & buffer intersection ───────────────────────── */
  function pointInPolygon(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  }
  function polygonArea(poly) { let s = 0; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j].x * poly[i].y - poly[i].x * poly[j].y); return Math.abs(s) / 2; }
  function polygonCentroid(poly) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const f = poly[j].x * poly[i].y - poly[i].x * poly[j].y; a += f; cx += (poly[j].x + poly[i].x) * f; cy += (poly[j].y + poly[i].y) * f; }
    if (Math.abs(a) < EPS) return { x: poly.reduce((s, p) => s + p.x, 0) / poly.length, y: poly.reduce((s, p) => s + p.y, 0) / poly.length };
    return { x: cx / (3 * a), y: cy / (3 * a) };
  }
  function bboxOf(pts) { const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }; for (const p of pts) { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); } return b; }
  function pointSegDist(p, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
    let t = L2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
  }
  function segSegDist(a, b, c, d) {
    if (segIntersect(a, b, c, d)) return 0;
    return Math.min(pointSegDist(a, c, d), pointSegDist(b, c, d), pointSegDist(c, a, b), pointSegDist(d, a, b));
  }
  function distanceToPolyline(pl, p) { let m = Infinity; for (let i = 0; i < pl.length - 1; i++) m = Math.min(m, pointSegDist(p, pl[i], pl[i + 1])); return m; }
  /** exact minimum distance between a polygon (e.g. a structure footprint) and a polyline (the shoreline) */
  function polygonPolylineDistance(poly, pl) {
    for (const p of pl) if (pointInPolygon(poly, p.x, p.y)) return 0;
    let m = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) for (let k = 0; k < pl.length - 1; k++) m = Math.min(m, segSegDist(poly[j], poly[i], pl[k], pl[k + 1]));
    return m;
  }
  /** exact test: does the footprint enter the d-ft buffer of the shoreline? */
  function polygonIntersectsBuffer(poly, pl, d) { return polygonPolylineDistance(poly, pl) < d; }

  /* structures are oriented rectangles {x,y,w,h,rot(deg)} */
  function rectCorners(st) {
    const c = Math.cos(st.rot * Math.PI / 180), s = Math.sin(st.rot * Math.PI / 180), hw = st.w / 2, hh = st.h / 2;
    return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([u, v]) => ({ x: st.x + u * c - v * s, y: st.y + u * s + v * c }));
  }
  function rectSamples(st, maxSamples) {
    maxSamples = maxSamples || 3000;
    const step = Math.max(0.25, Math.sqrt(st.w * st.h / maxSamples));
    const nu = Math.max(1, Math.round(st.w / step)), nv = Math.max(1, Math.round(st.h / step)), du = st.w / nu, dv = st.h / nv;
    const c = Math.cos(st.rot * Math.PI / 180), s = Math.sin(st.rot * Math.PI / 180), X = new Float64Array(nu * nv), Y = new Float64Array(nu * nv);
    let k = 0;
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const u = -st.w / 2 + (i + 0.5) * du, v = -st.h / 2 + (j + 0.5) * dv;
      X[k] = st.x + u * c - v * s; Y[k] = st.y + u * s + v * c; k++;
    }
    return { X, Y, cell: du * dv, n: k };
  }

  /* lateral "projected side lot line" geometry, for dock side-clearance rules */
  /* The projected side lot lines start at the parcel corners where the lot boundary leaves the
     shoreline (the ends of the run of vertices sitting on the water), then continue straight into the lake. */
  function sideLinesFromParcel(parcel, sdFn) {
    if (!parcel || parcel.length < 3) return [];
    const n = parcel.length, sd = parcel.map(p => Math.abs(sdFn(p.x, p.y)));
    const b = bboxOf(parcel), diam = Math.hypot(b.x1 - b.x0, b.y1 - b.y0), tol = Math.max(1.5, 0.01 * diam);
    const on = sd.map(v => v < tol), ends = [];
    for (let k = 0; k < n; k++) {
      const pv = (k - 1 + n) % n, nx = (k + 1) % n;
      if (on[k] && (!on[pv] || !on[nx])) ends.push({ k, inland: !on[pv] ? pv : nx });
    }
    let picks;
    if (ends.length >= 2) {
      let best = null;
      for (let i = 0; i < ends.length; i++) for (let j = i + 1; j < ends.length; j++) {
        const d = Math.hypot(parcel[ends[i].k].x - parcel[ends[j].k].x, parcel[ends[i].k].y - parcel[ends[j].k].y);
        if (!best || d > best.d) best = { d, a: ends[i], b: ends[j] };
      }
      picks = [best.a, best.b];
    } else {                                   // parcel does not touch the water: use the two nearest corners
      const order = sd.map((v, i) => i).sort((a, c) => sd[a] - sd[c]), A = order[0];
      const B = order.find(i => Math.hypot(parcel[i].x - parcel[A].x, parcel[i].y - parcel[A].y) > 0.3 * diam);
      picks = [A, B].filter(k => k != null).map(k => {
        const pv = parcel[(k - 1 + n) % n], nx = parcel[(k + 1) % n];
        return { k, inland: sdFn(pv.x, pv.y) > sdFn(nx.x, nx.y) ? (k - 1 + n) % n : (k + 1) % n };
      });
    }
    return picks.map(({ k, inland }) => {
      const dx = parcel[k].x - parcel[inland].x, dy = parcel[k].y - parcel[inland].y, L = Math.hypot(dx, dy) || 1;
      return { p: { x: parcel[k].x, y: parcel[k].y }, dir: { x: dx / L, y: dy / L } };
    });
  }
  function pointLineDist(p, line) { return Math.abs((p.x - line.p.x) * line.dir.y - (p.y - line.p.y) * line.dir.x); }

  /* ───────────────────────── 6. Projection (GeoJSON lon/lat → local feet) ───────────────────────── */
  const M2FT = 1 / 0.3048;
  function metersPerDegree(latDeg) {
    const φ = latDeg * Math.PI / 180;
    return { lat: 111132.954 - 559.822 * Math.cos(2 * φ) + 1.175 * Math.cos(4 * φ), lon: 111412.84 * Math.cos(φ) - 93.5 * Math.cos(3 * φ) };
  }
  function projectLonLat(lon, lat, origin) { const m = metersPerDegree(origin.lat); return { x: (lon - origin.lon) * m.lon * M2FT, y: -(lat - origin.lat) * m.lat * M2FT }; }
  function unprojectLonLat(x, y, origin) { const m = metersPerDegree(origin.lat); return [origin.lon + x / (m.lon * M2FT), origin.lat - y / (m.lat * M2FT)]; }

  /* ───────────────────────── 7. Rule packs ───────────────────────── */
  const EFFECTS = ["prohibit", "requirePermit", "requireWithin", "maxArea", "maxImperviousPct", "maxImperviousSqFt",
    "maxFootprint", "maxDimension", "minDimension", "maxReach", "maxCoveFraction", "minSideLineClearance", "advisory"];
  const ZONE_EFFECTS = ["prohibit", "requirePermit", "requireWithin", "maxArea"];
  const DEFAULT_SEVERITY = { prohibit: "violation", requirePermit: "permit", requireWithin: "violation", maxArea: "violation", maxImperviousPct: "violation",
    maxImperviousSqFt: "permit", maxFootprint: "violation", maxDimension: "violation", minDimension: "violation", maxReach: "violation",
    maxCoveFraction: "violation", minSideLineClearance: "violation", advisory: "info" };
  const STRUCT_TYPES = {
    house:          { label: "House",                  short: "HOUSE", impervious: true,  disturbance: true,  w: 46, h: 36, color: "#8d8173" },
    deck:           { label: "Deck",                   short: "DECK",  impervious: true,  disturbance: true,  w: 20, h: 14, color: "#a8743f" },
    patio:          { label: "Patio",                  short: "PATIO", impervious: true,  disturbance: true,  w: 18, h: 16, color: "#9aa1a8" },
    retaining_wall: { label: "Retaining wall",         short: "WALL",  impervious: true,  disturbance: true,  w: 34, h: 2.5, color: "#59687a" },
    dock_gangway:   { label: "Dock gangway / walkway", short: "GANG",  impervious: false, disturbance: true,  w: 4,  h: 56, color: "#7b5a3a", waterFacility: true },
    dock_float:     { label: "Floating dock",          short: "DOCK",  impervious: false, disturbance: false, w: 22, h: 24, color: "#6a4a2d", waterFacility: true },
    riprap:         { label: "Riprap stabilization",   short: "RIPRAP", impervious: false, disturbance: true, w: 40, h: 6, color: "#7d7f7d" },
    underbrush:     { label: "Underbrushing area",     short: "BRUSH", impervious: false, disturbance: true,  w: 30, h: 30, color: "#7cb342" }
  };

  function resolveSpec(s, ctx) {
    if (typeof s === "number" && isFinite(s)) return s;
    if (!s || typeof s !== "object") throw new Error("distance spec must be a number or an object");
    if ("contour" in s) {
      if (!(ctx.slope > 0)) throw new Error("contour spec needs slope > 0");
      return (s.contour - ctx.waterElev) / (ctx.slope / 100);
    }
    if ("base" in s) {
      let v = s.base + Math.max(0, ctx.slope - (s.slopeOver || 0)) * (s.perPct || 0);
      if (s.max != null) v = Math.min(v, s.max);
      return v;
    }
    if ("maxOf" in s) return Math.max(...s.maxOf.map(x => resolveSpec(x, ctx)));
    if ("minOf" in s) return Math.min(...s.minOf.map(x => resolveSpec(x, ctx)));
    if ("plus" in s) return s.plus.reduce((t, x) => t + resolveSpec(x, ctx), 0);
    throw new Error("unknown distance spec " + JSON.stringify(s));
  }
  function specLabel(s) {
    if (typeof s === "number") return s <= -9000 ? "−∞" : s + " ft";
    if ("contour" in s) return s.contour + "-ft contour";
    if ("base" in s) return s.base + " ft +" + (s.perPct || 0) + " ft per % slope over " + (s.slopeOver || 0) + "%" + (s.max != null ? " (max " + s.max + ")" : "");
    if ("maxOf" in s) return "max(" + s.maxOf.map(specLabel).join(", ") + ")";
    if ("minOf" in s) return "min(" + s.minOf.map(specLabel).join(", ") + ")";
    if ("plus" in s) return s.plus.map(specLabel).join(" + ");
    return "?";
  }

  function validatePack(p, knownTypes) {
    knownTypes = knownTypes || STRUCT_TYPES;
    const errors = [], warnings = [], req = (c, m) => { if (!c) errors.push(m); };
    req(p && typeof p === "object" && !Array.isArray(p), "pack must be a JSON object");
    if (errors.length) return { ok: false, errors, warnings };
    req(typeof p.schemaVersion === "string", "schemaVersion (string) is required");
    req(typeof p.id === "string" && /^[a-z0-9][a-z0-9-]*$/.test(p.id), "id must be lowercase kebab-case");
    req(typeof p.name === "string", "name (string) is required");
    req(p.waterSurface && typeof p.waterSurface.elevation === "number", "waterSurface.elevation (number) is required");
    req(Array.isArray(p.zones) && p.zones.length > 0, "zones[] must be a non-empty array");
    req(Array.isArray(p.rules), "rules[] must be an array");
    if (!(p.waterSurface && typeof p.waterSurface.elevation === "number") || !Array.isArray(p.zones) || !Array.isArray(p.rules)) return { ok: false, errors, warnings };
    const ctx = { slope: 12, waterElev: p.waterSurface.elevation }, zids = new Set();
    const jids = new Set((p.jurisdictions || []).map(j => j.id));
    p.zones.forEach((z, i) => {
      const at = "zones[" + i + "]" + (z && z.id ? " (" + z.id + ")" : "");
      if (!z || typeof z.id !== "string") return errors.push(at + ": id (string) required");
      if (zids.has(z.id)) errors.push(at + ": duplicate zone id"); zids.add(z.id);
      for (const k of ["inner", "outer"]) { try { resolveSpec(z[k], ctx); } catch (e) { errors.push(at + "." + k + ": " + e.message); } }
      try { if (resolveSpec(z.inner, ctx) >= resolveSpec(z.outer, ctx)) warnings.push(at + ": inner ≥ outer at 12% slope (empty zone)"); } catch (e) { /* reported above */ }
      if (z.authority && jids.size && !jids.has(z.authority)) warnings.push(at + ": authority '" + z.authority + "' not in jurisdictions[]");
      if (z.color && !/^#[0-9a-fA-F]{6}$/.test(z.color)) warnings.push(at + ": color should be #RRGGBB");
    });
    if (p.parcel && p.parcel.privateBoundary != null) { try { resolveSpec(p.parcel.privateBoundary, ctx); } catch (e) { errors.push("parcel.privateBoundary: " + e.message); } }
    const rids = new Set();
    p.rules.forEach((r, i) => {
      const at = "rules[" + i + "]" + (r && r.id ? " (" + r.id + ")" : "");
      if (!r || typeof r.id !== "string") return errors.push(at + ": id (string) required");
      if (rids.has(r.id)) errors.push(at + ": duplicate rule id"); rids.add(r.id);
      if (!EFFECTS.includes(r.effect)) return errors.push(at + ": effect must be one of " + EFFECTS.join(", "));
      const zs = [].concat(r.zone || []);
      if (ZONE_EFFECTS.includes(r.effect) && !zs.length) errors.push(at + ": zone (id or [ids]) required for " + r.effect);
      zs.forEach(z => { if (!zids.has(z)) errors.push(at + ": unknown zone '" + z + "'"); });
      if (!["advisory", "maxImperviousPct", "maxImperviousSqFt"].includes(r.effect)) {
        if (!r.appliesTo || typeof r.appliesTo !== "object") errors.push(at + ": appliesTo {types|impervious|disturbance|all} required");
      }
      if (r.appliesTo && r.appliesTo.types) r.appliesTo.types.forEach(t => { if (!knownTypes[t]) errors.push(at + ": unknown structure type '" + t + "'"); });
      (r.except || []).forEach(t => { if (!knownTypes[t]) errors.push(at + ": unknown type in except '" + t + "'"); });
      if (!["prohibit", "requirePermit", "requireWithin", "advisory"].includes(r.effect) && typeof r.value !== "number") errors.push(at + ": numeric value required for " + r.effect);
      if (r.severity && !["violation", "permit", "info"].includes(r.severity)) errors.push(at + ": severity must be violation|permit|info");
      if (r.verified != null && typeof r.verified !== "boolean") errors.push(at + ": verified must be boolean");
      if (!r.citation) warnings.push(at + ": no citation. Every rule must trace to a source.");
    });
    Object.keys(p.structureTypes || {}).forEach(t => { if (!knownTypes[t]) warnings.push("structureTypes." + t + ": unknown type (ignored)"); });
    return { ok: errors.length === 0, errors, warnings };
  }

  /* ─────────── 8. Evaluator ───────────
     site = { sd(x,y)→ft, shore (makeShoreline), parcel [{x,y}], sideLines, opposite [{x,y}] | null,
              coveWidthFt, slope, structures [{id,type,x,y,w,h,rot}] }                              */
  function evaluate(pack, site, opts) {
    opts = opts || {};
    const types = Object.assign({}, STRUCT_TYPES);
    for (const k of Object.keys(pack.structureTypes || {})) if (types[k]) types[k] = Object.assign({}, types[k], pack.structureTypes[k]);
    const ctx = { slope: site.slope, waterElev: pack.waterSurface.elevation };
    const zones = pack.zones.map(z => Object.assign({}, z, { a: resolveSpec(z.inner, ctx), b: resolveSpec(z.outer, ctx) }));
    const zById = Object.fromEntries(zones.map(z => [z.id, z]));
    const dParcel = resolveSpec(pack.parcel && pack.parcel.privateBoundary != null ? pack.parcel.privateBoundary : 0, ctx);
    const inParcel = (x, y, d) => (!site.parcel || pointInPolygon(site.parcel, x, y)) && d >= dParcel;

    // sample every structure once
    const S = site.structures.map(st => {
      const smp = rectSamples(st, opts.maxSamples), sd = new Float64Array(smp.n), inP = new Uint8Array(smp.n);
      let minSd = Infinity, maxWater = 0;
      for (let k = 0; k < smp.n; k++) { const d = site.sd(smp.X[k], smp.Y[k]); sd[k] = d; inP[k] = inParcel(smp.X[k], smp.Y[k], d) ? 1 : 0; if (d < minSd) minSd = d; if (-d > maxWater) maxWater = -d; }
      // exact geometry for the numbers people act on: clearance from the shoreline and reach into the water
      if (site.shore) {
        const corners = rectCorners(st);
        if (minSd > 0) minSd = polygonPolylineDistance(corners, site.shore.pts);
        for (const c of corners) maxWater = Math.max(maxWater, -signedDistance(site.shore, c.x, c.y));
      }
      return { st, t: types[st.type] || {}, smp, sd, inP, minSd, reach: maxWater, area: st.w * st.h };
    });
    const inZones = (d, zs) => { for (const z of zs) if (d >= z.a && d < z.b) return true; return false; };
    const overlap = (o, zs) => { let n = 0; for (let k = 0; k < o.sd.length; k++) if (inZones(o.sd[k], zs)) n++; return n * o.smp.cell; };
    const applies = (r, o) => {
      if ((r.except || []).includes(o.st.type)) return false;
      const a = r.appliesTo || {};
      if (a.all) return true;
      if (a.types && !a.types.includes(o.st.type)) return false;
      if (a.impervious != null && !!o.t.impervious !== a.impervious) return false;
      if (a.disturbance != null && !!o.t.disturbance !== a.disturbance) return false;
      return !!(a.types || a.impervious != null || a.disturbance != null);
    };
    const whenOk = w => !w || ((w.slopeGt == null || ctx.slope > w.slopeGt) && (w.slopeGte == null || ctx.slope >= w.slopeGte) &&
      (w.slopeLt == null || ctx.slope < w.slopeLt) && (w.slopeLte == null || ctx.slope <= w.slopeLte));

    // metrics
    let parcelArea = 0;
    if (site.parcel) {
      const b = bboxOf(site.parcel), step = Math.max(1, Math.sqrt((b.x1 - b.x0) * (b.y1 - b.y0) / 40000));
      for (let x = b.x0 + step / 2; x < b.x1; x += step) for (let y = b.y0 + step / 2; y < b.y1; y += step) if (inParcel(x, y, site.sd(x, y))) parcelArea += step * step;
    }
    let impArea = 0, impTotal = 0; const impByZone = {}; zones.forEach(z => impByZone[z.id] = 0);
    for (const o of S) if (o.t.impervious) for (let k = 0; k < o.sd.length; k++) {
      impTotal += o.smp.cell; if (o.inP[k]) impArea += o.smp.cell;
      for (const z of zones) if (o.sd[k] >= z.a && o.sd[k] < z.b) impByZone[z.id] += o.smp.cell;
    }
    const impPct = parcelArea > 0 ? 100 * impArea / parcelArea : (impArea > 0 ? Infinity : 0);
    const metrics = { parcelArea, impArea, impTotal, impPct, impByZone };
    const extras = { cove: null };

    const F = [];
    const push = (r, o, extra) => F.push(Object.assign({ key: r.id + "|" + (o ? o.st.id : "site"), ruleId: r.id, rule: r, st: o ? o.st : null,
      sev: r.severity || DEFAULT_SEVERITY[r.effect], unverified: r.verified === false }, extra));
    for (const r of pack.rules) {
      if (r.enabled === false || !whenOk(r.when)) continue;
      const zs = [].concat(r.zone || []).map(id => zById[id]).filter(Boolean);
      const matched = S.filter(o => (r.appliesTo ? applies(r, o) : false));
      switch (r.effect) {
        case "prohibit": case "requirePermit":
          for (const o of matched) {
            const area = overlap(o, zs);
            if (area > (opts.tol || 0.5)) {
              const land = zs.filter(z => z.a <= 0 && z.b > 0 && z.b < 9000), need = land.length ? Math.max(...land.map(z => z.b)) : null;
              push(r, o, { area, requiredClearance: need, shortfall: need != null ? Math.max(0, need - o.minSd) : null, zoneLabels: zs.map(z => z.label || z.id) });
            }
          }
          break;
        case "requireWithin":
          for (const o of matched) { const out = o.sd.length * o.smp.cell - overlap(o, zs); if (out > (opts.tol || 0.5)) push(r, o, { area: out, outside: true, zoneLabels: zs.map(z => z.label || z.id) }); }
          break;
        case "maxArea": {
          const tot = matched.reduce((s, o) => s + overlap(o, zs), 0);
          if (tot > r.value) push(r, null, { area: tot, detail: fmt(tot) + " sq ft > " + r.value + " sq ft" });
          break;
        }
        case "maxFootprint":
          if (r.aggregate) {
            const tot = matched.reduce((s, o) => s + (zs.length ? overlap(o, zs) : o.area), 0);
            if (tot > r.value) push(r, null, { area: tot, detail: "combined " + fmt(tot) + " sq ft > " + r.value + " sq ft" });
          } else for (const o of matched) if (o.area > r.value) push(r, o, { detail: fmt(o.area) + " sq ft > " + r.value + " sq ft" });
          break;
        case "maxDimension":
          for (const o of matched) { const m = Math.max(o.st.w, o.st.h); if (m > r.value + 1e-9) push(r, o, { detail: "longest side " + fmt(m) + " ft > " + r.value + " ft" }); }
          break;
        case "minDimension":
          for (const o of matched) { const m = Math.min(o.st.w, o.st.h); if (m < r.value - 1e-9) push(r, o, { detail: "narrowest side " + fmt(m) + " ft < " + r.value + " ft" }); }
          break;
        case "maxReach": {
          const reach = matched.reduce((m, o) => Math.max(m, o.reach), 0);
          if (reach > r.value) push(r, null, { detail: "facility extends " + fmt(reach) + " ft past the shoreline > " + r.value + " ft" });
          break;
        }
        case "maxCoveFraction": {
          if (!matched.length) break;
          const reach = matched.reduce((m, o) => Math.max(m, o.reach), 0);
          let land = null, best = Infinity;
          for (const o of matched) for (let k = 0; k < o.sd.length; k++) { const a = Math.abs(o.sd[k]); if (a < best) { best = a; land = { x: o.smp.X[k], y: o.smp.Y[k] }; } }
          let width = null, from = null, to = null;
          if (land && site.shore) { const q = nearest(site.shore, land.x, land.y); from = { x: q.x, y: q.y }; }
          if (from && site.opposite && site.opposite.length > 1) {
            let m = Infinity;
            for (let i = 0; i < site.opposite.length - 1; i++) {
              const a = site.opposite[i], b = site.opposite[i + 1], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy || 1;
              let t = ((from.x - a.x) * dx + (from.y - a.y) * dy) / L2; t = Math.max(0, Math.min(1, t));
              const px = a.x + t * dx, py = a.y + t * dy, d = Math.hypot(px - from.x, py - from.y);
              if (d < m) { m = d; to = { x: px, y: py }; }
            }
            width = m;
          } else if (site.coveWidthFt > 0) width = site.coveWidthFt;
          extras.cove = { from, to, width, reach, limit: width != null ? width * r.value : null, ruleId: r.id };
          if (width == null) push(r, null, { sev: "info", detail: "Cove width unknown. Import an opposite shoreline or enter a cove width to run this check." });
          else if (reach > width * r.value) push(r, null, { detail: "reach " + fmt(reach) + " ft > " + (r.value * 100).toFixed(0) + "% of " + fmt(width) + " ft cove width (" + fmt(width * r.value) + " ft)" });
          break;
        }
        case "minSideLineClearance":
          if (!site.sideLines || !site.sideLines.length) break;
          for (const o of matched) {
            let m = Infinity;
            for (const c of rectCorners(o.st)) for (const L of site.sideLines) m = Math.min(m, pointLineDist(c, L));
            if (m < r.value) push(r, o, { detail: "nearest projected side lot line " + fmt(m) + " ft < " + r.value + " ft" });
          }
          break;
        case "maxImperviousPct":
          metrics.impLimit = r.value; metrics.impLimitRule = r.id;
          if (impPct > r.value) push(r, null, { detail: fmtPct(impPct) + " > " + r.value + "%" });
          break;
        case "maxImperviousSqFt":
          if (impArea > r.value) push(r, null, { detail: fmt(impArea) + " sq ft impervious > " + fmt(r.value) + " sq ft trigger" });
          break;
        case "advisory": {
          let detail = "";
          if (r.metric === "imperviousPct") { detail = "Parcel is at " + fmtPct(impPct) + " (shown for context, not a parcel limit)"; if (metrics.impRef == null) metrics.impRef = r.value; }
          push(r, null, { detail });
          break;
        }
      }
    }
    const order = { violation: 0, permit: 1, info: 2 };
    F.sort((a, b) => order[a.sev] - order[b.sev] || (b.shortfall || 0) - (a.shortfall || 0));
    const perStructure = S.map(o => {
      const mine = F.filter(f => f.st === o.st);
      return Object.assign({ st: o.st, minSd: o.minSd, reach: o.reach, findings: mine,
        zoneAreas: Object.fromEntries(zones.map(z => [z.id, overlap(o, [z])])),
        status: mine.some(f => f.sev === "violation") ? "violation" : mine.some(f => f.sev === "permit") ? "permit" : "ok" },
        { governing: governingConstraint(mine) });
    });
    return { zones, dParcel, metrics, findings: F, perStructure, types, cove: extras.cove };
  }

  /** conflict resolution: mostRestrictive. Among the setback violations for one structure, the rule that
      needs the largest clearance governs; fixing it fixes every weaker overlapping rule. */
  function governingConstraint(findings) {
    const v = findings.filter(f => f.sev === "violation" && f.shortfall != null);
    if (!v.length) return null;
    return v.reduce((m, f) => (f.requiredClearance > m.requiredClearance || (f.requiredClearance === m.requiredClearance && f.shortfall > m.shortfall)) ? f : m);
  }
  /** effective band of several overlapping zones (e.g. 25/50/75 ft from three authorities) */
  function effectiveBand(zones) {
    const s = zones.slice().sort((a, b) => a.a - b.a), out = [];
    for (const z of s) { const last = out[out.length - 1]; if (last && z.a <= last.b) last.b = Math.max(last.b, z.b); else out.push({ a: z.a, b: z.b }); }
    return out;
  }

  const fmt = v => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : (Math.round(v * 10) / 10).toString());
  const fmtPct = v => isFinite(v) ? v.toFixed(1) + "%" : "∞%";

  return {
    VERSION, STRUCT_TYPES, EFFECTS,
    catmullRom, makeShoreline, orientShoreline, nearest, signedDistance,
    buildField, fieldAt, isoLines, chainSegments,
    miterOffset, pruneOffset, countSelfIntersections, segIntersect,
    pointInPolygon, polygonArea, polygonCentroid, bboxOf, pointSegDist, segSegDist, distanceToPolyline,
    polygonPolylineDistance, polygonIntersectsBuffer, rectCorners, rectSamples,
    sideLinesFromParcel, pointLineDist, projectLonLat, unprojectLonLat, metersPerDegree,
    resolveSpec, specLabel, validatePack, evaluate, governingConstraint, effectiveBand, fmt, fmtPct
  };
});
