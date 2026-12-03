// Nonogram solver, written from scratch for the make.fun
// nonogram-solver-01-run-20261202 bounty.
//
// Method: exact line solving by forward/backward placement DP (every
// arrangement of a line's blocks consistent with the known cells is weighed
// and only the cells all arrangements agree on are forced), propagated to a
// fixed point over rows and columns; then probing (try each unknown cell
// both ways and keep what both trials agree on, or the surviving trial
// when the other contradicts), run at the root and at every search node;
// then depth-first search over the same settling, branching on the first
// unknown cell of the line with the fewest unknown cells. Propagation is
// incremental: a search node only re-solves the cascade out of the one
// cell that changed.
//
// Determinism: the search is budgeted by counted work (line solves), never
// by the wall clock, and every iteration order is fixed, so two executions
// on the same set write byte-identical answers.
//
// Usage: node main.ts, reading /input/<id>/puzzle.txt and writing
// /output/<id>/solution.txt; MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
// override the directories for local runs.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// One exact line solve.
// `line` holds the current cells, `clue` the block lengths, `out` receives
// the forced cells. Returns false when no arrangement fits the clue.
// ---------------------------------------------------------------------------
class LineSolver {
  private pref: Uint8Array;
  private suff: Uint8Array;
  private fillPre: Int32Array;
  private empPre: Int32Array;
  private canEmpty: Uint8Array;
  private fillDiff: Int32Array;

  constructor(maxLen: number, maxBlocks: number) {
    this.pref = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.suff = new Uint8Array((maxBlocks + 1) * (maxLen + 1));
    this.fillPre = new Int32Array(maxLen + 1);
    this.empPre = new Int32Array(maxLen + 1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillDiff = new Int32Array(maxLen + 1);
  }

  solve(line: Int8Array, clue: number[], out: Int8Array): boolean {
    const L = line.length;
    const k = clue.length;
    const W = L + 1;
    const { pref, suff, fillPre, empPre, canEmpty, fillDiff } = this;

    fillPre[0] = 0;
    empPre[0] = 0;
    for (let i = 0; i < L; i++) {
      fillPre[i + 1] = fillPre[i] + (line[i] === FILLED ? 1 : 0);
      empPre[i + 1] = empPre[i] + (line[i] === EMPTY ? 1 : 0);
    }
    // Range checks are inlined against the prefix sums (no closures in
    // the hot loops): noFilled(a, b) is fillPre[b] - fillPre[a] === 0,
    // noEmpty(a, b) is empPre[b] - empPre[a] === 0.

    // Boundary cells the recurrences read but never write, and which a
    // previous call (different line length, same scratch) may have left
    // set: j >= 1 blocks cannot fit in an empty prefix, and blocks j < k
    // cannot fit in an empty suffix.
    for (let j = 1; j <= k; j++) pref[j * W] = 0;
    for (let j = 0; j < k; j++) suff[j * W + L] = 0;

    // pref[j * W + i]: the first j blocks fit inside cells [0, i).
    for (let i = 0; i <= L; i++) pref[i] = fillPre[i] === 0 ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1]!;
      const base = j * W;
      const prev = (j - 1) * W;
      for (let i = 1; i <= L; i++) {
        let ok = pref[base + i - 1] === 1 && line[i - 1] !== FILLED;
        if (!ok) {
          const s = i - len;
          if (s >= 0 && empPre[i] - empPre[s] === 0) {
            if (j === 1) ok = pref[s] === 1;
            else ok = s >= 1 && line[s - 1] !== FILLED && pref[prev + s - 1] === 1;
          }
        }
        pref[base + i] = ok ? 1 : 0;
      }
    }
    if (pref[k * W + L] !== 1) return false;

    // suff[j * W + i]: blocks j..k-1 fit inside cells [i, L).
    for (let i = 0; i <= L; i++) suff[k * W + i] = fillPre[L] - fillPre[i] === 0 ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j]!;
      const base = j * W;
      const next = (j + 1) * W;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && suff[base + i + 1] === 1;
        if (!ok) {
          const e = i + len;
          if (e <= L && empPre[e] - empPre[i] === 0) {
            if (j === k - 1) ok = suff[k * W + e] === 1;
            else ok = e < L && line[e] !== FILLED && suff[next + e + 1] === 1;
          }
        }
        suff[base + i] = ok ? 1 : 0;
      }
    }

    // A cell can be empty when some split of the blocks leaves it out.
    // A cell already known filled can never be empty.
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) {
        canEmpty[c] = 0;
        continue;
      }
      let e = 0;
      for (let j = 0; j <= k; j++) {
        if (pref[j * W + c] === 1 && suff[j * W + c + 1] === 1) {
          e = 1;
          break;
        }
      }
      canEmpty[c] = e;
    }

    // A cell can be filled when some block has a valid placement covering it.
    fillDiff.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      for (let s = 0; s + len <= L; s++) {
        if (empPre[s + len] - empPre[s] !== 0) continue;
        let left: boolean;
        if (j === 0) left = pref[s] === 1;
        else left = s >= 1 && line[s - 1] !== FILLED && pref[j * W + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        let right: boolean;
        if (j === k - 1) right = suff[k * W + e] === 1;
        else right = e < L && line[e] !== FILLED && suff[(j + 1) * W + e + 1] === 1;
        if (!right) continue;
        fillDiff[s]++;
        fillDiff[e]--;
      }
    }

    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillDiff[c]!;
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Whole-puzzle solver: propagation, probing, depth-first search.
//
// Propagation is incremental: a call starts from the dirty lines given
// (all of them at the root, just the changed cell's row and column inside
// a trial or a search node), so a search node costs a small cascade
// instead of a whole re-solve. Probing runs at every search node: each
// unknown cell is tried both ways, a contradicting value is ruled out,
// and cells both surviving trials agree on are forced. The search is
// budgeted by counted line solves, never by the clock.
// ---------------------------------------------------------------------------
interface Puzzle {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
}

type Status = 'solved' | 'stuck' | 'contradiction';

class PuzzleSolver {
  private p: Puzzle;
  private ls: LineSolver;
  private rowBuf: Int8Array;
  private rowOut: Int8Array;
  private colBuf: Int8Array;
  private colOut: Int8Array;
  work = 0;
  budget: number;
  aborted = false;
  // Probing (trying every unknown cell both ways) is what cracks the
  // mid-size puzzles, but on the largest puzzles it costs tens of
  // thousands of line solves per node and forces almost nothing, so
  // there the search runs on propagation alone.
  private probing: boolean;

  constructor(p: Puzzle, budget: number) {
    this.p = p;
    this.budget = budget;
    this.probing = Math.max(p.w, p.h) < 55;
    let maxBlocks = 0;
    for (const c of p.rows) maxBlocks = Math.max(maxBlocks, c.length);
    for (const c of p.cols) maxBlocks = Math.max(maxBlocks, c.length);
    this.ls = new LineSolver(Math.max(p.w, p.h), maxBlocks);
    this.rowBuf = new Int8Array(p.w);
    this.rowOut = new Int8Array(p.w);
    this.colBuf = new Int8Array(p.h);
    this.colOut = new Int8Array(p.h);
  }

  private verify(grid: Int8Array): boolean {
    const { w, h, rows, cols } = this.p;
    for (let y = 0; y < h; y++) {
      if (!lineMatches(grid, y * w, w, 1, rows[y]!)) return false;
    }
    for (let x = 0; x < w; x++) {
      if (!lineMatches(grid, x, h, w, cols[x]!)) return false;
    }
    return true;
  }

  // Line solving to a fixed point, starting from the dirty lines given
  // (all of them when none are given). `grid` is changed in place.
  propagate(grid: Int8Array, initRows: Uint8Array | null = null, initCols: Uint8Array | null = null): Status {
    const { w, h } = this.p;
    const rowDirty = initRows ?? new Uint8Array(h).fill(1);
    const colDirty = initCols ?? new Uint8Array(w).fill(1);
    for (let more = true; more; ) {
      more = false;
      for (let y = 0; y < h; y++) {
        if (!rowDirty[y]) continue;
        rowDirty[y] = 0;
        let unk = 0;
        for (let x = 0; x < w; x++) {
          const v = grid[y * w + x]!;
          this.rowBuf[x] = v;
          if (v === UNKNOWN) unk++;
        }
        if (unk === 0) continue;
        if (++this.work > this.budget) {
          this.aborted = true;
          return 'stuck';
        }
        if (!this.ls.solve(this.rowBuf, this.p.rows[y]!, this.rowOut)) {
          return 'contradiction';
        }
        for (let x = 0; x < w; x++) {
          if (this.rowOut[x] !== this.rowBuf[x]) {
            grid[y * w + x] = this.rowOut[x]!;
            colDirty[x] = 1;
            more = true;
          }
        }
      }
      for (let x = 0; x < w; x++) {
        if (!colDirty[x]) continue;
        colDirty[x] = 0;
        let unk = 0;
        for (let y = 0; y < h; y++) {
          const v = grid[y * w + x]!;
          this.colBuf[y] = v;
          if (v === UNKNOWN) unk++;
        }
        if (unk === 0) continue;
        if (++this.work > this.budget) {
          this.aborted = true;
          return 'stuck';
        }
        if (!this.ls.solve(this.colBuf, this.p.cols[x]!, this.colOut)) {
          return 'contradiction';
        }
        for (let y = 0; y < h; y++) {
          if (this.colOut[y] !== this.colBuf[y]) {
            grid[y * w + x] = this.colOut[y]!;
            rowDirty[y] = 1;
            more = true;
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN) return 'stuck';
    }
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  // First unknown cell of the line (row or column) with the fewest unknowns.
  private branchCell(grid: Int8Array): number {
    const { w, h } = this.p;
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < h; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < w; x++) {
        if (grid[y * w + x] === UNKNOWN) {
          n++;
          if (first < 0) first = y * w + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    for (let x = 0; x < w; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < h; y++) {
        if (grid[y * w + x] === UNKNOWN) {
          n++;
          if (first < 0) first = y * w + x;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    return best;
  }

  // One trial: set `cell` to `value` on a copy and propagate the cascade
  // out of that cell's row and column only.
  private trial(grid: Int8Array, cell: number, value: number): { status: Status; grid: Int8Array } {
    const { w } = this.p;
    const g = grid.slice();
    g[cell] = value;
    const dr = new Uint8Array(this.p.h);
    const dc = new Uint8Array(w);
    dr[(cell / w) | 0] = 1;
    dc[cell % w] = 1;
    const status = this.propagate(g, dr, dc);
    return { status, grid: g };
  }

  // Probing on `grid` (changed in place), which must already be at a
  // propagation fixed point: every unknown cell is tried both ways, a
  // value that contradicts is ruled out, and cells both surviving trials
  // agree on are forced, until a full pass moves nothing.
  probe(grid: Int8Array): Status {
    const { w, h } = this.p;
    for (let moved = true; moved && !this.aborted; ) {
      moved = false;
      for (let cell = 0; cell < grid.length && !this.aborted; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        const a = this.trial(grid, cell, FILLED);
        if (a.status === 'solved') {
          grid.set(a.grid);
          return 'solved';
        }
        if (this.aborted) return 'stuck';
        const b = this.trial(grid, cell, EMPTY);
        if (b.status === 'solved' && a.status === 'contradiction') {
          grid.set(b.grid);
          return 'solved';
        }
        if (this.aborted) return 'stuck';
        if (a.status === 'contradiction' && b.status === 'contradiction') {
          return 'contradiction';
        }
        let changed = false;
        if (a.status === 'contradiction') {
          grid.set(b.grid);
          changed = true;
        } else if (b.status === 'contradiction') {
          grid.set(a.grid);
          changed = true;
        } else {
          const rows = new Uint8Array(h);
          const cols = new Uint8Array(w);
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i]!;
              rows[(i / w) | 0] = 1;
              cols[i % w] = 1;
              changed = true;
            }
          }
          if (changed) {
            const r = this.propagate(grid, rows, cols);
            if (r !== 'stuck') return r;
          }
        }
        if (changed) moved = true;
      }
    }
    for (let i = 0; i < grid.length; i++) {
      if (grid[i] === UNKNOWN) return 'stuck';
    }
    return this.verify(grid) ? 'solved' : 'contradiction';
  }

  // Propagate, then probe when stuck (only for puzzles where probing pays).
  private settle(grid: Int8Array, dr: Uint8Array | null = null, dc: Uint8Array | null = null): Status {
    const st = this.propagate(grid, dr, dc);
    if (st === 'stuck' && this.probing) return this.probe(grid);
    return st;
  }

  // Settle a child grid that differs from its settled parent by the one
  // cell given: only that cell's row and column can gain new information.
  private settleFrom(grid: Int8Array, cell: number): Status {
    const { w } = this.p;
    const dr = new Uint8Array(this.p.h);
    const dc = new Uint8Array(w);
    dr[(cell / w) | 0] = 1;
    dc[cell % w] = 1;
    return this.settle(grid, dr, dc);
  }

  // `grid` is settled on entry. Branch on the first unknown cell of the
  // most constrained line; each child is settled (propagate + probe)
  // before recursing.
  private dfs(grid: Int8Array, depth: number): Int8Array | null {
    if (this.aborted || depth > 1000) return null;
    const cell = this.branchCell(grid);
    if (cell < 0) return this.verify(grid) ? grid : null;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      const st = this.settleFrom(g, cell);
      if (st === 'solved') return g;
      if (st === 'contradiction' || this.aborted) continue;
      const r = this.dfs(g, depth + 1);
      if (r) return r;
      if (this.aborted) return null;
    }
    return null;
  }

  solve(): Int8Array {
    const grid = new Int8Array(this.p.w * this.p.h);
    const st = this.settle(grid);
    if (st === 'solved') return grid;
    if (st !== 'contradiction') {
      const found = this.dfs(grid, 0);
      if (found) return found;
    }
    return grid;
  }
}

function lineMatches(grid: Int8Array, start: number, len: number, step: number, clue: number[]): boolean {
  let j = 0;
  let run = 0;
  for (let i = 0; i < len; i++) {
    const v = grid[start + i * step]!;
    if (v === FILLED) {
      run++;
    } else if (run > 0) {
      if (j >= clue.length || clue[j] !== run) return false;
      j++;
      run = 0;
    }
  }
  if (run > 0) {
    if (j >= clue.length || clue[j] !== run) return false;
    j++;
  }
  return j === clue.length;
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n').map((l) => l.trim()).filter((l) => l.length > 0);
  const [w, h] = lines[0]!.split(/\s+/).map(Number);
  const clue = (line: string): number[] => {
    if (line === '0') return [];
    return line.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  for (let y = 0; y < h!; y++) rows.push(clue(lines[1 + y]!));
  const cols: number[][] = [];
  for (let x = 0; x < w!; x++) cols.push(clue(lines[1 + h! + x]!));
  return { w: w!, h: h!, rows, cols };
}

function gridText(grid: Int8Array, w: number, h: number): string {
  const out: string[] = [];
  for (let y = 0; y < h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) line += grid[y * w + x] === FILLED ? '#' : '.';
    out.push(line);
  }
  return out.join('\n') + '\n';
}

// Work budget in line solves. The whole set shares one pool, split by
// puzzle tier (by longest side): the small puzzles need almost nothing,
// the mid-size ones (40-50 a side) are the tier where extra work still
// turns into solves, and the largest ones (60-70) are beyond this
// solver's reach, so they get a lottery ticket instead of the pool.
// A puzzle that finishes early leaves its share behind for the rest.
const TOTAL_WORK_BUDGET = 600000;

function tierWeight(p: Puzzle): number {
  const s = Math.max(p.w, p.h);
  if (s < 35) return 1;
  if (s < 55) return 4;
  return 1;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(I).sort();
const puzzles = ids.map((id) => parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8')));
let remaining = TOTAL_WORK_BUDGET;
for (let n = 0; n < ids.length; n++) {
  const id = ids[n]!;
  const puzzle = puzzles[n]!;
  const weightsLeft = puzzles.slice(n).reduce((a, p) => a + tierWeight(p), 0);
  const share = Math.floor((remaining * tierWeight(puzzle)) / weightsLeft);
  const solver = new PuzzleSolver(puzzle, share);
  const grid = solver.solve();
  remaining -= solver.work;
  const solved = grid.every((v) => v !== UNKNOWN) && lineMatchesAll(puzzle, grid);
  console.error(`${id}: ${puzzle.w}x${puzzle.h} work=${solver.work} aborted=${solver.aborted} solved=${solved}`);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(grid, puzzle.w, puzzle.h));
}

function lineMatchesAll(p: Puzzle, grid: Int8Array): boolean {
  for (let y = 0; y < p.h; y++) {
    if (!lineMatches(grid, y * p.w, p.w, 1, p.rows[y]!)) return false;
  }
  for (let x = 0; x < p.w; x++) {
    if (!lineMatches(grid, x, p.h, p.w, p.cols[x]!)) return false;
  }
  return true;
}
