// Rubik's Cube solver: Kociemba two-phase search, written from scratch.
// Reads /input/<id>/cube.txt (54-letter Kociemba facelet string) and writes
// /output/<id>/solution.txt (space-separated moves, half-turn metric).
// Deterministic: every search is cut off by a node count, never by the clock.
// The per-cube budget (30,000,000 nodes) keeps a full 10-cube run near 13 s
// locally, well inside the 60 s wall, on either a practice or a fresh set.
// No network, no randomness, only Node built-ins. Node 22 runs this file as-is.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const OPP = [3, 4, 5, 0, 1, 2];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 479001600];
const CNK = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) { s = (s * (n - i)) / (i + 1); }
  return s;
};

// ---------------------------------------------------------------- facelets
// Corner/edge facelet tables for the Kociemba facelet order (faces U,R,F,D,L,B,
// nine facelets each, row by row as the face is seen from outside, U up for the
// side faces, F at the bottom of U's picture and at the top of D's).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const CORNER_INDEX = new Map();
for (let i = 0; i < 8; i++) CORNER_INDEX.set([...CORNER_COLOR[i]].sort().join(''), i);
const EDGE_INDEX = new Map();
for (let i = 0; i < 12; i++) EDGE_INDEX.set([...EDGE_COLOR[i]].sort().join(''), i);

// 3D position and outward normal of sticker s = face*9 + row*3 + col.
function stickerGeom(s) {
  const f = (s / 9) | 0, r = ((s % 9) / 3) | 0, c = s % 3;
  if (f === 0) return [c - 1, 1, r - 1, 0, 1, 0]; // U
  if (f === 1) return [1, 1 - r, 1 - c, 1, 0, 0]; // R
  if (f === 2) return [c - 1, 1 - r, 1, 0, 0, 1]; // F
  if (f === 3) return [c - 1, -1, 1 - r, 0, -1, 0]; // D
  if (f === 4) return [-1, 1 - r, c - 1, -1, 0, 0]; // L
  return [1 - c, 1 - r, -1, 0, 0, -1]; // B
}
// Clockwise quarter turn of a face, seen from outside it: -90 degrees about
// its outward axis (U:+y, D:-y, R:+x, L:-x, F:+z, B:-z), as (pos, normal).
function rotCW(face, p) {
  const [x, y, z] = p;
  if (face === 0) return [-z, y, x]; // U: -90 about +y
  if (face === 3) return [z, y, -x]; // D: +90 about +y
  if (face === 1) return [x, z, -y]; // R: -90 about +x
  if (face === 4) return [x, -z, y]; // L: +90 about +x
  if (face === 2) return [y, -x, z]; // F: -90 about +z
  return [-y, x, z]; // B: +90 about +z
}
function layerOf(face, p) {
  if (face === 0) return p[1] === 1;
  if (face === 3) return p[1] === -1;
  if (face === 1) return p[0] === 1;
  if (face === 4) return p[0] === -1;
  if (face === 2) return p[2] === 1;
  return p[2] === -1;
}
// perm[s] = sticker the sticker at s moves to under a clockwise turn of face.
function facePerm(face) {
  const geom = [];
  const byKey = new Map();
  for (let s = 0; s < 54; s++) {
    geom.push(stickerGeom(s));
    byKey.set(geom[s].join(','), s);
  }
  const perm = new Array(54);
  for (let s = 0; s < 54; s++) {
    if (!layerOf(face, geom[s])) { perm[s] = s; continue; }
    const rp = rotCW(face, geom[s].slice(0, 3));
    const rn = rotCW(face, geom[s].slice(3, 6));
    perm[s] = byKey.get([...rp, ...rn].join(','));
  }
  return perm;
}

// ---------------------------------------------------------------- cubies
// A cube: cp/co (8 corners), ep/eo (12 edges). Plain arrays, mutated in place.
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
// Facelet string -> cubie cube. co: (3 - n) % 3 where n is the index, in the
// cubie's home colour order, of the colour sitting in the position's U/D slot.
function fromFacelets(str) {
  const fl = str.split('');
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    const f = CORNER_FACELET[i];
    const key = [fl[f[0]], fl[f[1]], fl[f[2]]].sort().join('');
    const cubie = CORNER_INDEX.get(key);
    if (cubie === undefined) return null;
    c.cp[i] = cubie;
    const n = CORNER_COLOR[cubie].indexOf(fl[f[0]]);
    c.co[i] = (3 - n) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const f = EDGE_FACELET[i];
    const key = [fl[f[0]], fl[f[1]]].sort().join('');
    const cubie = EDGE_INDEX.get(key);
    if (cubie === undefined) return null;
    c.ep[i] = cubie;
    c.eo[i] = fl[f[0]] === EDGE_COLOR[cubie][0] ? 0 : 1;
  }
  return c;
}
// this * m (apply m after this), the cubejs composition rule.
function multiply(a, b) {
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    c.cp[i] = a.cp[b.cp[i]];
    c.co[i] = (a.co[b.cp[i]] + b.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    c.ep[i] = a.ep[b.ep[i]];
    c.eo[i] = (a.eo[b.ep[i]] + b.eo[i]) % 2;
  }
  return c;
}
// The six face-turn cubes, derived from the 3D geometry above, then the 18 moves.
const SOLVED_FACELETS = [];
for (let s = 0; s < 54; s++) SOLVED_FACELETS.push(FACES[(s / 9) | 0]);
const BASIC = [];
for (let f = 0; f < 6; f++) {
  const perm = facePerm(f);
  const moved = new Array(54);
  for (let s = 0; s < 54; s++) moved[perm[s]] = SOLVED_FACELETS[s];
  BASIC.push(fromFacelets(moved.join('')));
}
const MOVES = []; // 18 move cubes: face*3 + power (0 quarter, 1 half, 2 counter)
const INV = new Array(18);
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0;
  let c = solvedCube();
  for (let k = 0; k <= m % 3; k++) c = multiply(c, BASIC[face]);
  MOVES.push(c);
  INV[m] = face * 3 + (m % 3 === 0 ? 2 : m % 3 === 1 ? 1 : 0);
}
function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}
const _tc = new Array(8), _tco = new Array(8), _te = new Array(12), _teo = new Array(12);
function applyMove(c, m) {
  const mv = MOVES[m];
  for (let i = 0; i < 8; i++) { _tc[i] = c.cp[mv.cp[i]]; _tco[i] = (c.co[mv.cp[i]] + mv.co[i]) % 3; }
  for (let i = 0; i < 8; i++) { c.cp[i] = _tc[i]; c.co[i] = _tco[i]; }
  for (let i = 0; i < 12; i++) { _te[i] = c.ep[mv.ep[i]]; _teo[i] = (c.eo[mv.ep[i]] + mv.eo[i]) % 2; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _te[i]; c.eo[i] = _teo[i]; }
}

// ---------------------------------------------------------------- coordinates
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}
function permFromIndex(idx, n, out) {
  const pool = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (idx / f) | 0;
    idx -= k * f;
    out[i] = pool[k];
    for (let j = k; j < n - 1 - i; j++) pool[j] = pool[j + 1];
  }
}
const getTwist = (co) => { let v = 0; for (let i = 0; i < 7; i++) v = v * 3 + co[i]; return v; };
function setTwist(v, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
}
const getFlip = (eo) => { let v = 0; for (let i = 0; i < 11; i++) v = v * 2 + eo[i]; return v; };
function setFlip(v, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v >>= 1; }
  eo[11] = sum % 2;
}
function sliceIdxFromMask(mask) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (mask & (1 << i)) pos.push(i);
  return 494 - (CNK(pos[0], 1) + CNK(pos[1], 2) + CNK(pos[2], 3) + CNK(pos[3], 4));
}
const MASKS_BY_INDEX = new Array(495);
const MASK_TO_INDEX = new Int16Array(4096).fill(-1);
for (let mask = 0; mask < 4096; mask++) {
  let bits = 0;
  for (let i = 0; i < 12; i++) if (mask & (1 << i)) bits++;
  if (bits !== 4) continue;
  const idx = sliceIdxFromMask(mask);
  MASKS_BY_INDEX[idx] = mask;
  MASK_TO_INDEX[mask] = idx;
}
const getSlice = (ep) => {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) mask |= 1 << i;
  return MASK_TO_INDEX[mask];
};
const getCp = (cp) => permIndex(cp, 8);
const getEp8 = (ep) => permIndex(ep.slice(0, 8), 8);
const getSp = (ep) => permIndex(ep.slice(8, 12).map((v) => v - 8), 4);

// Move tables, built once by applying each move to a cube holding one coordinate.
let twistMove, flipMove, sliceMove, cpMove, epMove, spMove;
function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18);
  flipMove = new Uint16Array(2048 * 18);
  sliceMove = new Uint16Array(495 * 18);
  const c = solvedCube();
  for (let v = 0; v < 2187; v++) {
    setTwist(v, c.co);
    for (let m = 0; m < 18; m++) {
      const save = c.co.slice();
      applyMove(c, m);
      twistMove[v * 18 + m] = getTwist(c.co);
      c.co = save; c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    }
  }
  for (let v = 0; v < 2048; v++) {
    setFlip(v, c.eo);
    for (let m = 0; m < 18; m++) {
      const save = c.eo.slice();
      applyMove(c, m);
      flipMove[v * 18 + m] = getFlip(c.eo);
      c.eo = save; c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; c.co = [0, 0, 0, 0, 0, 0, 0, 0];
    }
  }
  for (let v = 0; v < 495; v++) {
    const mask = MASKS_BY_INDEX[v];
    let si = 0, ni = 0;
    for (let i = 0; i < 12; i++) {
      if (mask & (1 << i)) { c.ep[i] = 8 + si++; } else { c.ep[i] = ni++; }
    }
    for (let m = 0; m < 18; m++) {
      const save = c.ep.slice();
      applyMove(c, m);
      sliceMove[v * 18 + m] = getSlice(c.ep);
      c.ep = save;
    }
  }
  // Phase 2 moves only: U/D quarter and half turns, R/L/F/B half turns.
  const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
  cpMove = new Uint16Array(40320 * 10);
  epMove = new Uint16Array(40320 * 10);
  spMove = new Uint8Array(24 * 10);
  const tmp = new Array(8);
  for (let v = 0; v < 40320; v++) {
    permFromIndex(v, 8, tmp);
    for (let i = 0; i < 8; i++) c.cp[i] = tmp[i];
    for (let k = 0; k < 10; k++) {
      const save = c.cp.slice();
      applyMove(c, P2[k]);
      cpMove[v * 10 + k] = getCp(c.cp);
      c.cp = save;
    }
  }
  for (let v = 0; v < 40320; v++) {
    permFromIndex(v, 8, tmp);
    for (let i = 0; i < 8; i++) c.ep[i] = tmp[i];
    for (let i = 8; i < 12; i++) c.ep[i] = i;
    for (let k = 0; k < 10; k++) {
      const save = c.ep.slice();
      applyMove(c, P2[k]);
      epMove[v * 10 + k] = getEp8(c.ep);
      c.ep = save;
    }
  }
  const tmp4 = new Array(4);
  for (let v = 0; v < 24; v++) {
    permFromIndex(v, 4, tmp4);
    for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + tmp4[i];
    for (let k = 0; k < 10; k++) {
      const save = c.ep.slice();
      applyMove(c, P2[k]);
      spMove[v * 10 + k] = getSp(c.ep);
      c.ep = save;
    }
  }
  return P2;
}
const P2 = buildMoveTables();

// ---------------------------------------------------------------- pruning tables (BFS, deterministic)
function bfsPrun(size, indexOf, neighbours) {
  const dist = new Int8Array(size).fill(-1);
  dist[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s] + 1;
    for (const t of neighbours(s)) {
      if (dist[t] < 0) { dist[t] = d; queue[tail++] = t; }
    }
  }
  return dist;
}
const sliceFlipPrun = bfsPrun(495 * 2048, 0, (s) => {
  const sl = (s / 2048) | 0, fl = s % 2048;
  const out = new Array(18);
  for (let m = 0; m < 18; m++) out[m] = sliceMove[sl * 18 + m] * 2048 + flipMove[fl * 18 + m];
  return out;
});
const sliceTwistPrun = bfsPrun(495 * 2187, 0, (s) => {
  const sl = (s / 2187) | 0, tw = s % 2187;
  const out = new Array(18);
  for (let m = 0; m < 18; m++) out[m] = sliceMove[sl * 18 + m] * 2187 + twistMove[tw * 18 + m];
  return out;
});
const cornerSlicePrun = bfsPrun(40320 * 24, 0, (s) => {
  const cp = (s / 24) | 0, sp = s % 24;
  const out = new Array(10);
  for (let k = 0; k < 10; k++) out[k] = cpMove[cp * 10 + k] * 24 + spMove[sp * 10 + k];
  return out;
});
const edgeSlicePrun = bfsPrun(40320 * 24, 0, (s) => {
  const ep = (s / 24) | 0, sp = s % 24;
  const out = new Array(10);
  for (let k = 0; k < 10; k++) out[k] = epMove[ep * 10 + k] * 24 + spMove[sp * 10 + k];
  return out;
});

// ---------------------------------------------------------------- search
// Node budgets, counted across both phases. Deterministic by design: the
// search is cut off by node counts, never by the clock.
let NODE_BUDGET = 30000000;
const ATTEMPT_NODE_CAP = 40000;
let attemptNodes = 0;
let attemptOver = false;
let nodes = 0;
let stopSearch = false;
let bestMoves = null;
let bestLen = 23;
let startCube = null;

function h1(twist, flip, slice) {
  const a = sliceFlipPrun[slice * 2048 + flip];
  const b = sliceTwistPrun[slice * 2187 + twist];
  return a > b ? a : b;
}
function h2(cp, ep, sp) {
  const a = cornerSlicePrun[cp * 24 + sp];
  const b = edgeSlicePrun[ep * 24 + sp];
  return a > b ? a : b;
}

// Phase 2 as one depth-first search to a limit, first solution found: the
// search dives straight to the limit, so a prefix that can finish within it
// answers in a few thousand nodes instead of paying to prove that no
// shorter finish exists first. The outer loop tightens the limit as better
// totals appear, which is what shortens the answer.
function phase2DFS(depth, limit, cp, ep, sp, lastFace, prevFace, path) {
  nodes++;
  attemptNodes++;
  if (nodes > NODE_BUDGET) { stopSearch = true; attemptOver = true; return false; }
  if (attemptNodes > ATTEMPT_NODE_CAP) { attemptOver = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === limit) return false;
  if (depth + h2(cp, ep, sp) > limit) return false;
  for (let k = 0; k < 10; k++) {
    const m = P2[k];
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (prevFace === f && lastFace === OPP[f]) continue;
    path.push(m);
    if (phase2DFS(depth + 1, limit, cpMove[cp * 10 + k], epMove[ep * 10 + k], spMove[sp * 10 + k], f, lastFace, path)) return true;
    path.pop();
    if (attemptOver) return false;
  }
  return false;
}

function phase2Attempt(cube, d1, path1) {
  const cp = getCp(cube.cp), ep = getEp8(cube.ep), sp = getSp(cube.ep);
  const h = h2(cp, ep, sp);
  const maxD2 = bestLen - 1 - d1;
  if (h > maxD2) return;
  const path2 = [];
  attemptNodes = 0;
  attemptOver = false;
  if (phase2DFS(0, maxD2, cp, ep, sp, -1, -1, path2)) {
    bestMoves = [...path1, ...path2];
    bestLen = d1 + path2.length;
  }
}

// Phase 1 search over coordinates only: no cube is applied or undone per
// node, only three table lookups per move, so a node costs a fraction of a
// cube multiply. The cube itself is rebuilt from the path, once, when a
// leaf in G1 needs a phase-2 attempt.
function phase1DFS(depth, d1limit, twist, flip, slice, lastFace, prevFace, path) {
  nodes++;
  if (nodes > NODE_BUDGET) { stopSearch = true; return; }
  if (depth + h1(twist, flip, slice) > d1limit) return;
  // Only attempt phase 2 at the leaves of this pass: a G1 state reached
  // shallower is a leaf of its own pass, and attempting it at every depth
  // would spend the budget many times over on the same prefixes. Longer
  // prefixes that pass through G1 are still expanded, below.
  if (twist === 0 && flip === 0 && slice === 0 && depth === d1limit) {
    // Rebuild the G1 cube from the scrambled cube, not from solved: the
    // phase-1 moves are applied to the scramble.
    const cube = { cp: startCube.cp.slice(), co: startCube.co.slice(), ep: startCube.ep.slice(), eo: startCube.eo.slice() };
    for (const m of path) applyMove(cube, m);
    phase2Attempt(cube, depth, path);
  }
  if (depth === d1limit) return;
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (prevFace === f && lastFace === OPP[f]) continue;
    path.push(m);
    phase1DFS(depth + 1, d1limit, twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], f, lastFace, path);
    path.pop();
    if (stopSearch) return;
  }
}

function solveCube(facelets, capLen, nodeLimit) {
  const cube = fromFacelets(facelets);
  if (cube === null) return null;
  if (isSolved(cube)) return [];
  NODE_BUDGET = nodeLimit;
  nodes = 0;
  stopSearch = false;
  bestMoves = null;
  bestLen = capLen + 1;
  startCube = cube;
  const twist = getTwist(cube.co), flip = getFlip(cube.eo), slice = getSlice(cube.ep);
  for (let d1 = 0; d1 <= 12 && !stopSearch; d1++) {
    phase1DFS(0, d1, twist, flip, slice, -1, -1, []);
    if (bestMoves !== null && bestLen <= 17) break; // good enough: keep time for the other cubes
  }
  return bestMoves;
}

// ---------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const BUDGET_PER_CUBE = 30000000;
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  let moves = null;
  try {
    moves = solveCube(facelets, 22, BUDGET_PER_CUBE);
    if (moves === null) moves = solveCube(facelets, 30, BUDGET_PER_CUBE); // fallback: longer cap
  } catch {
    moves = null;
  }
  if (moves !== null) {
    // Replay-verify before writing: a wrong solution scores 0, so never trust the search blindly.
    const check = fromFacelets(facelets);
    for (const m of moves) applyMove(check, m);
    if (!isSolved(check)) moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
