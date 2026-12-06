// Rubik's Cube solver — two-phase (Kociemba-style) search, written from scratch.
// Node 22 stdlib only. Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba
// order U R F D L B) and writes /output/<id>/solution.txt for each of the 10 cubes of
// a set in one run. Deterministic: no clock, no randomness — every search is bounded
// by node counts only, so two runs write byte-identical outputs.
//
// How it works: the cube is kept as corner/edge permutation + orientation (cubie
// model, as the competition's subject defines it). Phase 1 (IDA*) reaches the G1
// subgroup (all corners/edges oriented, E-slice edges in their slice) guided by
// pruning tables over corner twist (2187), edge flip (2048) and E-slice (495).
// Several shortest phase-1 paths are collected; each is finished by a phase-2
// IDA* inside G1 guided by combined pruning tables over (corner permutation,
// E-slice permutation) and (UD-edge permutation, E-slice permutation). The
// shortest combined solution wins. All tables are generated at runtime by BFS
// from the solved state, so the repository ships no lookup data.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Facelet layout, corner/edge facelet positions and colours: the competition
// subject's definition (Kociemba order, faces U R F D L B).
const FACES = 'URFDLB';
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The six face turns as cubie permutations / orientation deltas (competition
// subject definition: U R F D L B). A move m = face * 3 + power, power 0 = 90
// degrees clockwise, 1 = 180, 2 = 270; applying a move repeats its face turn
// power + 1 times. New state: cp2[to] = cp[m.cp[to]], co2[to] =
// (co[m.cp[to]] + m.co[to]) % 3 (same shape for edges, mod 2).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// All 18 moves as composed permutations, built from the six face turns.
const MCP = []; const MCO = []; const MEP = []; const MEO = [];
for (let f = 0; f < 6; f++) {
  let cp = [0, 1, 2, 3, 4, 5, 6, 7]; let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 3; p++) {
    const B = BASIC[f];
    const cp2 = new Array(8); const co2 = new Array(8);
    const ep2 = new Array(12); const eo2 = new Array(12);
    for (let to = 0; to < 8; to++) { cp2[to] = cp[B.cp[to]]; co2[to] = (co[B.cp[to]] + B.co[to]) % 3; }
    for (let to = 0; to < 12; to++) { ep2[to] = ep[B.ep[to]]; eo2[to] = (eo[B.ep[to]] + B.eo[to]) % 2; }
    cp = cp2; co = co2; ep = ep2; eo = eo2;
    MCP.push(cp.slice()); MCO.push(co.slice()); MEP.push(ep.slice()); MEO.push(eo.slice());
  }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const moveFace = (m) => (m / 3) | 0;
// Opposite faces: U<->D (0,3), R<->L (1,4), F<->B (2,5).
const isOpposite = (a, b) => (a + 3) % 6 === b || (b + 3) % 6 === a;

function faceletsToCubie(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set(); const seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

function cubieToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function applyMove(c, m) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = c.cp[MCP[m][to]]; co[to] = (c.co[MCP[m][to]] + MCO[m][to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = c.ep[MEP[m][to]]; eo[to] = (c.eo[MEP[m][to]] + MEO[m][to]) % 2; }
  return { cp, co, ep, eo };
}

function applyMoves(c, moves) {
  let cur = c;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk = [];
for (let n = 0; n <= 12; n++) {
  Cnk.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) Cnk[n][k] = 0;
    else if (k === 0 || k === n) Cnk[n][k] = 1;
    else Cnk[n][k] = Cnk[n - 1][k - 1] + Cnk[n - 1][k];
  }
}

function permToIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

function indexToPerm(idx, n, out) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const c = (idx / f) | 0;
    idx -= c * f;
    out[i] = avail.splice(c, 1)[0];
  }
  return out;
}

const twistIndex = (co) => {
  let idx = 0;
  for (let i = 0; i < 7; i++) idx = idx * 3 + co[i];
  return idx;
};
const flipIndex = (eo) => {
  let idx = 0;
  for (let i = 0; i < 11; i++) idx = idx * 2 + eo[i];
  return idx;
};
const sliceIndex = (ep) => {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  // Combinatorial rank of the 4 E-slice positions is 494 for the solved
  // cube ({8,9,10,11}) and 0 for {0,1,2,3}; flip it so solved is index 0.
  return 494 - (Cnk[pos[0]][1] + Cnk[pos[1]][2] + Cnk[pos[2]][3] + Cnk[pos[3]][4]);
};
const cpIndex = (cp) => permToIndex(cp);
const epIndex = (ep) => permToIndex(ep.slice(0, 8));
const esIndex = (ep) => permToIndex(ep.slice(8).map((v) => v - 8));

// ---------------------------------------------------------------- tables
// Phase-1 move tables over all 18 moves; phase-2 tables over the 10 G1 moves
// U U2 U' D D2 D' R2 F2 L2 B2 (move numbers 0,1,2,9,10,11,4,7,13,16).
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

let TW_MOVE, FL_MOVE, SL_MOVE, CP_MOVE, EP_MOVE, ES_MOVE;
let TW_PRUN, FL_PRUN, SL_PRUN, CP_PRUN, EP_PRUN;
let CPES_PRUN, EPES_PRUN;
// Pair pruning tables for phase 1: exact distances in the projected graphs
// (twist, flip), (twist, slice) and (flip, slice). Each pair distance is a
// lower bound on the true phase-1 distance and is much tighter than the max
// of the single coordinates, so the phase-1 search visits ~50x fewer nodes.
let TWFL_PRUN, TWSL_PRUN, FLSL_PRUN;

function buildMoveTables() {
  TW_MOVE = new Uint16Array(2187 * 18);
  FL_MOVE = new Uint16Array(2048 * 18);
  SL_MOVE = new Uint16Array(495 * 18);
  CP_MOVE = new Uint32Array(40320 * 10);
  EP_MOVE = new Uint32Array(40320 * 10);
  ES_MOVE = new Uint16Array(24 * 10);

  const co = new Array(8); const co2 = new Array(8);
  const eo = new Array(12); const eo2 = new Array(12);
  const cp = new Array(8); const cp2 = new Array(8);
  const e8 = new Array(8); const e82 = new Array(8);
  const s4 = new Array(4); const s42 = new Array(4);

  // Twist: decode index -> co[0..6] (co[7] from the twist sum), apply, encode.
  for (let idx = 0; idx < 2187; idx++) {
    let v = idx; let sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      for (let to = 0; to < 8; to++) co2[to] = (co[MCP[m][to]] + MCO[m][to]) % 3;
      TW_MOVE[idx * 18 + m] = twistIndex(co2);
    }
  }
  // Flip: decode index -> eo[0..10] (eo[11] from parity), apply, encode.
  for (let idx = 0; idx < 2048; idx++) {
    let v = idx; let sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v = (v / 2) | 0; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      for (let to = 0; to < 12; to++) eo2[to] = (eo[MEP[m][to]] + MEO[m][to]) % 2;
      FL_MOVE[idx * 18 + m] = flipIndex(eo2);
    }
  }
  // Slice: decode index -> positions of the 4 E-slice edges (index 0 is the
  // solved positions {8,9,10,11}, i.e. raw rank 494), apply, encode.
  for (let idx = 0; idx < 495; idx++) {
    const pos = [0, 0, 0, 0];
    let rem = 494 - idx;
    for (let k = 3; k >= 0; k--) {
      let p = k;
      while (Cnk[p + 1][k + 1] <= rem) p++;
      pos[k] = p; rem -= Cnk[p][k + 1];
    }
    for (let m = 0; m < 18; m++) {
      const np = [];
      for (let to = 0; to < 12; to++) if (pos.includes(MEP[m][to])) np.push(to);
      SL_MOVE[idx * 18 + m] = 494 - (Cnk[np[0]][1] + Cnk[np[1]][2] + Cnk[np[2]][3] + Cnk[np[3]][4]);
    }
  }
  // Corner permutation (phase-2 moves only).
  for (let idx = 0; idx < 40320; idx++) {
    indexToPerm(idx, 8, cp);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2MOVES[mi];
      for (let to = 0; to < 8; to++) cp2[to] = cp[MCP[m][to]];
      CP_MOVE[idx * 10 + mi] = permToIndex(cp2);
    }
  }
  // UD-edge permutation (phase-2 moves only).
  for (let idx = 0; idx < 40320; idx++) {
    indexToPerm(idx, 8, e8);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2MOVES[mi];
      for (let to = 0; to < 8; to++) e82[to] = e8[MEP[m][to]];
      EP_MOVE[idx * 10 + mi] = permToIndex(e82);
    }
  }
  // E-slice edge permutation (phase-2 moves only).
  for (let idx = 0; idx < 24; idx++) {
    indexToPerm(idx, 4, s4);
    for (let mi = 0; mi < 10; mi++) {
      const m = P2MOVES[mi];
      for (let to = 0; to < 4; to++) s42[to] = s4[MEP[m][8 + to] - 8];
      ES_MOVE[idx * 10 + mi] = permToIndex(s42);
    }
  }
}

function buildPrune(moveTable, nStates, nMoves) {
  const prun = new Int8Array(nStates).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let qh = 0; let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const t = moveTable[base + m];
      if (prun[t] < 0) { prun[t] = d; q[qt++] = t; }
    }
  }
  return prun;
}

function buildCombinedPrune(cpOrEpMove, nCoord) {
  // States are (coord, es) with index coord * 24 + es; 24 E-slice permutations.
  const nStates = nCoord * 24;
  const prun = new Int8Array(nStates).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let qh = 0; let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const coord = (s / 24) | 0;
    const es = s % 24;
    for (let mi = 0; mi < 10; mi++) {
      const t = cpOrEpMove[coord * 10 + mi] * 24 + ES_MOVE[es * 10 + mi];
      if (prun[t] < 0) { prun[t] = d; q[qt++] = t; }
    }
  }
  return prun;
}

function buildTables() {
  buildMoveTables();
  TW_PRUN = buildPrune(TW_MOVE, 2187, 18);
  FL_PRUN = buildPrune(FL_MOVE, 2048, 18);
  SL_PRUN = buildPrune(SL_MOVE, 495, 18);
  CP_PRUN = buildPrune(CP_MOVE, 40320, 10);
  EP_PRUN = buildPrune(EP_MOVE, 40320, 10);
  CPES_PRUN = buildCombinedPrune(CP_MOVE, 40320);
  EPES_PRUN = buildCombinedPrune(EP_MOVE, 40320);
  TWFL_PRUN = buildPairPrune(TW_MOVE, 2187, FL_MOVE, 2048);
  TWSL_PRUN = buildPairPrune(TW_MOVE, 2187, SL_MOVE, 495);
  FLSL_PRUN = buildPairPrune(FL_MOVE, 2048, SL_MOVE, 495);
}

// Exact BFS distances over a pair of coordinates: state index a * nB + b,
// each move advancing both coordinates through their own move tables.
function buildPairPrune(moveA, nA, moveB, nB) {
  const nStates = nA * nB;
  const prun = new Int8Array(nStates).fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let qh = 0; let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const a = (s / nB) | 0;
    const b = s % nB;
    for (let m = 0; m < 18; m++) {
      const t = moveA[a * 18 + m] * nB + moveB[b * 18 + m];
      if (prun[t] < 0) { prun[t] = d; q[qt++] = t; }
    }
  }
  return prun;
}

// ---------------------------------------------------------------- searches
// Node budgets are the only resource limits: deterministic across runs.
const P1_NODE_CAP = 50000000;
const P2_NODE_CAP = 600000;
const P2_MAX_DEPTH = 18;

function searchPhase1(tw, fl, sl, depth, limit, prevFace, path, sols, budget) {
  if (budget.nodes++ > budget.cap) { budget.exceeded = true; return; }
  if (tw === 0 && fl === 0 && sl === 0) { sols.push(path.slice()); return; }
  if (depth === limit) return;
  const h = Math.max(TWFL_PRUN[tw * 2048 + fl], TWSL_PRUN[tw * 495 + sl], FLSL_PRUN[fl * 495 + sl]);
  if (depth + h > limit) return;
  for (let m = 0; m < 18; m++) {
    const face = moveFace(m);
    if (face === prevFace) continue;
    if (prevFace >= 0 && isOpposite(face, prevFace) && face < prevFace) continue;
    path.push(m);
    searchPhase1(TW_MOVE[tw * 18 + m], FL_MOVE[fl * 18 + m], SL_MOVE[sl * 18 + m],
      depth + 1, limit, face, path, sols, budget);
    path.pop();
    if (sols.length >= budget.want || budget.exceeded) return;
  }
}

function searchPhase2(cp, ep, es, depth, limit, prevFace, path, budget) {
  if (budget.nodes++ > budget.cap) { budget.exceeded = true; return null; }
  if (cp === 0 && ep === 0 && es === 0) return path.slice();
  if (depth === limit) return null;
  const h = Math.max(CPES_PRUN[cp * 24 + es], EPES_PRUN[ep * 24 + es]);
  if (depth + h > limit) return null;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const face = moveFace(m);
    if (face === prevFace) continue;
    if (prevFace >= 0 && isOpposite(face, prevFace) && face < prevFace) continue;
    path.push(m);
    const r = searchPhase2(CP_MOVE[cp * 10 + mi], EP_MOVE[ep * 10 + mi], ES_MOVE[es * 10 + mi],
      depth + 1, limit, face, path, budget);
    path.pop();
    if (r !== null) return r;
    if (budget.exceeded) return null;
  }
  return null;
}

function solvePhase2(cube) {
  const cp = cpIndex(cube.cp);
  const ep = epIndex(cube.ep);
  const es = esIndex(cube.ep);
  let limit = Math.max(CPES_PRUN[cp * 24 + es], EPES_PRUN[ep * 24 + es]);
  while (limit <= P2_MAX_DEPTH) {
    const budget = { nodes: 0, cap: P2_NODE_CAP, exceeded: false };
    const r = searchPhase2(cp, ep, es, 0, limit, -1, [], budget);
    if (r !== null) return r;
    if (budget.exceeded) return null; // out of nodes: give up on this candidate
    limit++;
  }
  return null;
}

function solveCube(cube) {
  if (isSolved(cube)) return [];
  const tw0 = twistIndex(cube.co);
  const fl0 = flipIndex(cube.eo);
  const sl0 = sliceIndex(cube.ep);
  const h0 = Math.max(TWFL_PRUN[tw0 * 2048 + fl0], TWSL_PRUN[tw0 * 495 + sl0], FLSL_PRUN[fl0 * 495 + sl0]);

  let best = null; // { moves, len }
  // Walk the phase-1 depth upward from the heuristic lower bound until a
  // depth yields candidates (the bound is not tight: the minimal depth is
  // usually h0 + 1..3). At each depth, collect many phase-1 paths, rank
  // them by their optimistic total (phase-1 length + the phase-2 lower
  // bound of the G1 state they reach), and run phase 2 on the most
  // promising first; a candidate whose optimistic total cannot beat the
  // best is skipped without a phase-2 search. The first candidate found
  // is rarely the one with the shortest phase-2 finish, so all promising
  // ones are tried. Up to four depths are tried, stopping early once the
  // total is 20 or better (already strong: at par 15 that is 650/1000
  // points per cube), or at par-or-better 15.
  let depth = h0;
  let rounds = 0;
  while (depth <= 14 && rounds < 4) {
    const want = rounds === 0 ? 150 : 100;
    const sols = [];
    const budget = { nodes: 0, cap: P1_NODE_CAP, exceeded: false, want };
    searchPhase1(tw0, fl0, sl0, 0, depth, -1, [], sols, budget);
    if (sols.length > 0) {
      rounds++;
      const ranked = [];
      for (const p1 of sols) {
        const mid = applyMoves(cube, p1);
        if (twistIndex(mid.co) !== 0 || flipIndex(mid.eo) !== 0 || sliceIndex(mid.ep) !== 0) continue;
        const cp = cpIndex(mid.cp);
        const ep = epIndex(mid.ep);
        const es = esIndex(mid.ep);
        const h2 = Math.max(CPES_PRUN[cp * 24 + es], EPES_PRUN[ep * 24 + es]);
        ranked.push({ p1, mid, bound: p1.length + h2 });
      }
      ranked.sort((a, b) => a.bound - b.bound);
      for (const cand of ranked) {
        if (best !== null && cand.bound >= best.len) break; // sorted: the rest cannot beat it
        const p2 = solvePhase2(cand.mid);
        if (p2 === null) continue;
        const total = cand.p1.length + p2.length;
        if (best === null || total < best.len) best = { moves: cand.p1.concat(p2), len: total };
        if (best.len <= 15) return best.moves;
      }
      // 20 or better is strong enough to stop; otherwise a deeper phase-1
      // round may still find a shorter total.
      if (best !== null && best.len <= 20) return best.moves;
    }
    depth++;
  }
  return best === null ? null : best.moves;
}

// ---------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();

for (const id of readdirSync(I).sort()) {
  let moves = [];
  try {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cube = faceletsToCubie(text);
    if (cube !== null) {
      const solved = solveCube(cube);
      if (solved !== null) {
        // Replay on the original cube: only a verified solve is written out.
        if (isSolved(applyMoves(cube, solved))) moves = solved;
      }
    }
  } catch {
    moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
