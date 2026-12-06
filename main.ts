// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261206.
//
// Herbert Kociemba's two-phase algorithm, implemented from scratch in one
// file. Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> with
// an iterative-deepening search guided by pruning tables; phase 2 finishes
// inside that subgroup. The search keeps the shortest solution it finds
// within a fixed node budget, so the answer never depends on the clock, the
// environment, or anything but the cube in front of it.
//
// Coordinates (Kociemba's): twist (3^7), flip (2^11), slice (which 4 of the
// 12 edge slots hold the middle-layer edges, C(12,4)), the permutation of
// those 4 slice edges inside the middle layer, URFtoDLF and URtoDF (which 6
// of the 8 corner / 12 edge slots hold the first six cubies, and in what
// order), and the parity of the corner permutation. Every table is built at
// startup from these definitions; nothing is read from disk but the cubes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- the cube

const FACES = 'URFDLB';
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR. A facelet string lists the faces U, R, F, D,
// L, B, nine facelets each, row by row as the face is seen from outside.
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const fl = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fl('U', 9), fl('R', 1), fl('F', 3)], [fl('U', 7), fl('F', 1), fl('L', 3)],
  [fl('U', 1), fl('L', 1), fl('B', 3)], [fl('U', 3), fl('B', 1), fl('R', 3)],
  [fl('D', 3), fl('F', 9), fl('R', 7)], [fl('D', 1), fl('L', 9), fl('F', 7)],
  [fl('D', 7), fl('B', 9), fl('L', 7)], [fl('D', 9), fl('R', 9), fl('B', 7)],
];
const EDGE_FACELET = [
  [fl('U', 6), fl('R', 2)], [fl('U', 8), fl('F', 2)], [fl('U', 4), fl('L', 2)], [fl('U', 2), fl('B', 2)],
  [fl('D', 6), fl('R', 8)], [fl('D', 2), fl('F', 8)], [fl('D', 4), fl('L', 8)], [fl('D', 8), fl('B', 8)],
  [fl('F', 6), fl('R', 4)], [fl('F', 4), fl('L', 6)], [fl('B', 6), fl('L', 4)], [fl('B', 4), fl('R', 6)],
];

// The six clockwise quarter turns, as cubie permutations and orientation
// changes. cp[i] is the cubie that moves into corner slot i; co[i] the twist
// it gains there; same for edges.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// A fresh identity cube. Permutation entries of -1 mark slots a coordinate
// does not track; they survive moves untouched in the slots that matter.
function freshCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function turnCorners(c, face) {
  const m = BASIC[face];
  const cp = new Array(8), co = new Array(8);
  for (let i = 0; i < 8; i++) {
    const from = m.cp[i];
    cp[i] = c.cp[from];
    co[i] = ((c.co[from] || 0) + m.co[i]) % 3;
  }
  c.cp = cp; c.co = co;
}

function turnEdges(c, face) {
  const m = BASIC[face];
  const ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 12; i++) {
    const from = m.ep[i];
    ep[i] = c.ep[from];
    eo[i] = ((c.eo[from] || 0) + m.eo[i]) % 2;
  }
  c.ep = ep; c.eo = eo;
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = freshCube();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- coordinates

const Cnk = (n, k) => {
  if (n < k || k < 0) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const fact = (n) => { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; };
const rotL = (a, l, r) => { const t = a[l]; for (let i = l; i < r; i++) a[i] = a[i + 1]; a[r] = t; };
const rotR = (a, l, r) => { const t = a[r]; for (let i = r; i > l; i--) a[i] = a[i - 1]; a[l] = t; };

// Kociemba's permutation index for the cubies start..end: a combination part
// (which slots hold them) times (end-start+1)! plus a permutation part (in
// what order). get and set are inverses; a set cube holds -1 in the slots
// the coordinate does not track. With fromEnd the combination is counted
// from the far end, which is the numbering where the solved cube is 0 for
// the middle-layer edges.
function permGet(perm, start, end, fromEnd = false) {
  const maxOur = end - start;
  const maxB = fact(maxOur + 1);
  const maxAll = perm.length - 1;
  const our = new Array(maxOur + 1).fill(-1);
  let a = 0, x = 0;
  if (fromEnd) {
    for (let j = maxAll; j >= 0; j--) {
      if (perm[j] >= start && perm[j] <= end) {
        a += Cnk(maxAll - j, x + 1);
        our[maxOur - x] = perm[j];
        x++;
      }
    }
  } else {
    for (let j = 0; j <= maxAll; j++) {
      if (perm[j] >= start && perm[j] <= end) {
        a += Cnk(j, x + 1);
        our[x] = perm[j];
        x++;
      }
    }
  }
  let b = 0;
  for (let j = maxOur; j >= 0; j--) {
    let k = 0;
    while (our[j] !== start + j) { rotL(our, 0, j); k++; }
    b = (j + 1) * b + k;
  }
  return a * maxB + b;
}

function permSet(perm, start, end, index, fromEnd = false) {
  const maxOur = end - start;
  const maxB = fact(maxOur + 1);
  const maxAll = perm.length - 1;
  const our = [];
  for (let i = 0; i <= maxOur; i++) our[i] = i + start;
  let b = index % maxB;
  let a = (index / maxB) | 0;
  for (let i = 0; i <= maxAll; i++) perm[i] = -1;
  for (let j = 1; j <= maxOur; j++) {
    let k = b % (j + 1);
    b = (b / (j + 1)) | 0;
    while (k > 0) { rotR(our, 0, j); k--; }
  }
  let x = maxOur;
  if (fromEnd) {
    for (let j = 0; j <= maxAll; j++) {
      const cn = Cnk(maxAll - j, x + 1);
      if (a - cn >= 0) {
        perm[j] = our[maxOur - x];
        a -= cn;
        x--;
      }
    }
  } else {
    for (let j = maxAll; j >= 0; j--) {
      const cn = Cnk(j, x + 1);
      if (a - cn >= 0) {
        perm[j] = our[x];
        a -= cn;
        x--;
      }
    }
  }
}

// The combination part alone: which slots hold the cubies start..end.
function combGet(perm, start, end) {
  let a = 0, x = 0;
  for (let j = 0; j < perm.length; j++) {
    if (perm[j] >= start && perm[j] <= end) {
      a += Cnk(j, x + 1);
      x++;
    }
  }
  return a;
}

const twistGet = (c) => {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
};
const twistSet = (c, v) => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    v = (v / 3) | 0;
    parity += c.co[i];
  }
  c.co[7] = (3 - (parity % 3)) % 3;
};
const flipGet = (c) => {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
};
const flipSet = (c, v) => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    v = (v / 2) | 0;
    parity += c.eo[i];
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
};
// Which 4 slots hold the middle-layer edges FR, FL, BL, BR (0..494),
// counted from the far end so the solved cube is 0.
const sliceGet = (c) => (permGet(c.ep, 8, 11, true) / 24) | 0;
// The order of those 4 edges inside the middle layer (0..23); only
// meaningful once the cube is in the subgroup, where they stay there.
const slicePermGet = (c) => {
  const p = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
  let v = 0;
  for (let i = 0; i < 4; i++) {
    let k = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) k++;
    v = v * (4 - i) + k;
  }
  return v;
};
const slicePermSet = (c, v) => {
  const p = [0, 1, 2, 3];
  const out = [];
  for (let i = 0; i < 4; i++) {
    const f = fact(3 - i);
    const k = (v / f) | 0;
    v %= f;
    out.push(p.splice(k, 1)[0]);
  }
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + out[i];
};
const urfToDlfGet = (c) => permGet(c.cp, 0, 5);
const urToDfGet = (c) => permGet(c.ep, 0, 5);
const parityGet = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_SLICEPERM = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_PARITY = 2;

/** Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// A quarter turn of any face flips corner parity; a half turn keeps it.
const PARITY_MOVE = [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1];

/**
 * The moves allowed after a move of face `last` (6 means none yet): never
 * the same face twice running, and opposite faces only in the order U D,
 * R L, F B, since the other order names the same cube state.
 */
function nextMoves(moves, phase2) {
  const table = [];
  for (let last = 0; last < 7; last++) {
    const out = [];
    for (const m of moves) {
      const face = (m / 3) | 0;
      if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
    }
    table.push(Int8Array.from(out));
  }
  return table;
}
const NEXT1 = nextMoves(Array.from({ length: 18 }, (_, m) => m), false);
const NEXT2 = nextMoves(MOVES2, true);

const T = {};

// A move table: for every value of a coordinate, the value after each of
// the 18 moves. `corners` picks which half of the cube the coordinate lives
// in; `set`/`get` put a value on a fresh cube and read it back.
function moveTable(size, corners, set, get) {
  const table = new Int32Array(size * 18);
  const turn = corners ? turnCorners : turnEdges;
  for (let i = 0; i < size; i++) {
    const c = freshCube();
    set(c, i);
    for (let face = 0; face < 6; face++) {
      for (let p = 0; p < 3; p++) {
        turn(c, face);
        table[i * 18 + face * 3 + p] = get(c);
      }
      turn(c, face); // fourth quarter turn brings the face back
    }
  }
  return table;
}

// Breadth-first pruning table: the fewest moves from solved for every value
// of a combined coordinate. `next(i, m)` is the combined coordinate after
// move m. Unreached entries stay 255 (none are, for the tables built here).
function pruningTable(size, moves, next) {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const i = q[head++];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) {
        table[j] = d;
        q[tail++] = j;
      }
    }
  }
  return table;
}

function initTables() {
  if (T.ready) return;
  T.twist = moveTable(N_TWIST, true, twistSet, twistGet);
  T.flip = moveTable(N_FLIP, false, flipSet, flipGet);
  T.slice = moveTable(N_SLICE, false, (c, i) => permSet(c.ep, 8, 11, i * 24, true), sliceGet);
  T.slicePerm = moveTable(N_SLICEPERM, false, slicePermSet, slicePermGet);
  T.urfToDlf = moveTable(N_URFtoDLF, true, (c, i) => permSet(c.cp, 0, 5, i), urfToDlfGet);
  T.urToDf = moveTable(N_URtoDF, false, (c, i) => permSet(c.ep, 0, 5, i), urToDfGet);
  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceFlip = pruningTable(N_SLICE * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return T.flip[flip * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceTwist = pruningTable(N_SLICE * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return T.twist[twist * 18 + m] * N_SLICE + T.slice[slice * 18 + m];
  });
  T.sliceUrfParity = pruningTable(N_SLICEPERM * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICEPERM;
    const c = (i / 2 / N_SLICEPERM) | 0;
    return (T.urfToDlf[c * 18 + m] * N_SLICEPERM + T.slicePerm[slice * 18 + m]) * 2 + (parity ^ PARITY_MOVE[m]);
  });
  T.sliceUrParity = pruningTable(N_SLICEPERM * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICEPERM;
    const c = (i / 2 / N_SLICEPERM) | 0;
    return (T.urToDf[c * 18 + m] * N_SLICEPERM + T.slicePerm[slice * 18 + m]) * 2 + (parity ^ PARITY_MOVE[m]);
  });
  // The third pairwise phase-1 table: twist against flip. The slice tables
  // cap the phase-1 lower bound at 9; this one reaches further, since the
  // twist and flip of a cube interact, and a higher bound prunes the
  // phase-1 tree hard. 2187 x 2048 entries, built once by breadth-first
  // search from solved.
  T.twistFlip = pruningTable(N_TWIST * N_FLIP, all, (i, m) => {
    const flip = i % N_FLIP;
    const twist = (i / N_FLIP) | 0;
    return T.twist[twist * 18 + m] * N_FLIP + T.flip[flip * 18 + m];
  });
  T.ready = true;
}

// The inverse of a cube state: the permutation inverted, the corner twists
// negated, the edge flips kept (a flip is its own inverse). Solving the
// inverse cube and inverting its solution answers the cube itself, and the
// two searches walk different trees, so one often finds what the other
// misses within the same budget.
function invertCube(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// The inverse of one move: a quarter turn becomes its counter turn, a half
// turn stays one.
const invMove = (m) => { const f = (m / 3) | 0, p = m % 3; return f * 3 + (p === 1 ? 1 : 2 - p); };

/**
 * The shortest solution of `cube` found within `nodes` search nodes and
 * `maxLength` moves. With `first` it stops at the first solution, as the
 * house baseline does. Returns { moves, nodes } with moves null when none
 * was found. Node counts only: the search never reads the clock.
 */
function solve(cube, maxLength, nodes, first = false) {
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const slice0 = sliceGet(cube);

  const path = new Int8Array(64);
  let best = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;
  // Scratch space for the phase-1 move ordering, one row per search depth,
  // so no array is allocated while the search runs. A deeper call uses a
  // deeper row and never touches its parent's row.
  const OM = Array.from({ length: 40 }, () => new Int8Array(20));
  const OF = Array.from({ length: 40 }, () => new Int32Array(20));
  const OT = Array.from({ length: 40 }, () => new Int32Array(20));
  const OS = Array.from({ length: 40 }, () => new Int32Array(20));
  const OD = Array.from({ length: 40 }, () => new Uint8Array(20));

  const dist1 = (flip, twist, slice) =>
    Math.max(T.sliceFlip[N_SLICE * flip + slice], T.sliceTwist[N_SLICE * twist + slice], T.twistFlip[N_FLIP * twist + flip]);
  const dist2 = (urt, urf, sp, parity) =>
    Math.max(
      T.sliceUrParity[(N_SLICEPERM * urt + sp) * 2 + parity],
      T.sliceUrfParity[(N_SLICEPERM * urf + sp) * 2 + parity],
    );

  function phase2(depth, togo, urt, urf, sp, parity, last) {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urt, urf, sp, parity) === 0;
    if (dist2(urt, urf, sp, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.urToDf[urt * 18 + m], T.urfToDlf[urf * 18 + m], T.slicePerm[sp * 18 + m], parity ^ PARITY_MOVE[m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1) {
    // Replay the phase-1 path on a scratch copy to reach the subgroup
    // state. The slice permutation is only defined there, so read every
    // phase-2 coordinate off the replayed cube.
    const c = { cp: cube.cp.slice(), co: cube.co.slice(), ep: cube.ep.slice(), eo: cube.eo.slice() };
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      const face = (m / 3) | 0;
      const turns = (m % 3) + 1;
      for (let t = 0; t < turns; t++) { turnCorners(c, face); turnEdges(c, face); }
    }
    const sp = slicePermGet(c);
    const urf = urfToDlfGet(c);
    const urt = urToDfGet(c);
    const parity = parityGet(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urt, urf, sp, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urt, urf, sp, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, flip, twist, slice, last) {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    // Try the moves in order of the phase-1 distance of the child, but only
    // near the root (depth 4 and above the order is fixed): the steering
    // that meets short phase-2 states early lives in the first few moves,
    // and ordering deeper costs far more than it returns. Insertion sort
    // on this depth's scratch row; ties keep move order.
    const next = NEXT1[last];
    if (depth <= 4) {
      const mArr = OM[depth], fArr = OF[depth], tArr = OT[depth], sArr = OS[depth], dArr = OD[depth];
      let n = 0;
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        const cf = T.flip[flip * 18 + m], ct = T.twist[twist * 18 + m], cs = T.slice[slice * 18 + m];
        const d = dist1(cf, ct, cs);
        let j = n;
        while (j > 0 && dArr[j - 1] > d) {
          mArr[j] = mArr[j - 1]; fArr[j] = fArr[j - 1]; tArr[j] = tArr[j - 1]; sArr[j] = sArr[j - 1]; dArr[j] = dArr[j - 1];
          j--;
        }
        mArr[j] = m; fArr[j] = cf; tArr[j] = ct; sArr[j] = cs; dArr[j] = d;
        n++;
      }
      for (let k = 0; k < n; k++) {
        const m = mArr[k];
        path[depth] = m;
        phase1(depth + 1, togo - 1, fArr[k], tArr[k], sArr[k], (m / 3) | 0);
        if (stop) return;
      }
    } else {
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        path[depth] = m;
        phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.slice[slice * 18 + m], (m / 3) | 0);
        if (stop) return;
      }
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- driver

// Search budget per direction and cube, in nodes. Sized from local
// measurement so the whole set stays well inside the 60 s wall; the count,
// never the clock, decides how far a search goes, so two runs write the
// same bytes.
const NODES_PER_CUBE = 8000000;
const MAX_LENGTH = 20;

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  // Search the cube and its inverse, and keep the shorter answer. Either
  // direction can miss; the fallback below still answers every cube.
  const fwd = solve(cube, MAX_LENGTH, NODES_PER_CUBE);
  const inv = solve(invertCube(cube), MAX_LENGTH, NODES_PER_CUBE);
  let moves = null;
  if (fwd.moves !== null && (inv.moves === null || fwd.moves.length <= inv.moves.length)) moves = fwd.moves;
  else if (inv.moves !== null) moves = inv.moves.map(invMove).reverse();
  if (moves === null) {
    const fb = solve(cube, 22, 5000000, true);
    moves = fb.moves;
  }
  if (moves === null) moves = solve(cube, 24, 10000000, true).moves;
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
