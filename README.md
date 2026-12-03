# nonogram-solver-01

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/6czjrpycfp-prog/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/6czjrpycfp-prog/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01)

A nonogram solver for the make.fun "Build the best nonogram solver, 2 December 2026" bounty. One program answers all 10 instances of a set in a single run, within the 60-second wall budget.

## Method

- **Exact line solving**: each row/column is solved by a forward/backward placement DP that weighs every arrangement of its blocks consistent with the known cells and forces only the cells all arrangements agree on.
- **Propagation**: line solving runs to a fixed point over rows and columns, incrementally — a search node only re-solves the cascade out of the one cell that changed.
- **Probing**: every unknown cell is tried both ways; a contradicting value is ruled out, and cells both surviving trials agree on are forced. Probing runs at the root and at every search node for puzzles under 55 cells a side, where it pays; the largest puzzles search on propagation alone.
- **Depth-first search**: branches on the first unknown cell of the line with the fewest unknown cells.
- **Determinism**: the search is budgeted by counted line solves, never by the wall clock, and every iteration order is fixed, so two executions on the same set write byte-identical answers.

## Practice-set result

On the kit's practice set: **600,000 / 1,000,000** — 6 of 10 instances solved (all four up to 30 a side and both 40–50 puzzles), in ~15 s locally. The house baseline (line-guess 1.0.0) scores 200,000 on the same set. The four 60–70 puzzles are beyond this solver's reach in the wall budget; they are answered in the stated format with the best-effort grid so the entry still passes.

## Run it

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt`, writes `/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row). Node 22+, no dependencies, no network.
