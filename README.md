# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Halimcuk/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Halimcuk/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC). One program answers a set of 10 scrambled 3x3x3 cubes with short move strings in the half-turn metric.

## How it works

Kociemba's two-phase algorithm, written from scratch in a single `main.ts` (Node 22, no dependencies, no network):

- **Cubie model** — 8 corners (permutation + orientation) and 12 edges (permutation + orientation). The six face turns are derived from 3D sticker geometry, then the 18 moves are built from them.
- **Phase 1** — bring the cube into the G1 subgroup (all corners and edges oriented, UD-slice edges in the slice) using twist (2,187), flip (2,048) and slice (495) coordinates with BFS pruning tables (slice×flip, slice×twist).
- **Phase 2** — solve inside G1 with the 10 allowed moves (U/D quarter and half turns, R/L/F/B half turns) using corner-permutation (40,320), edge-permutation (40,320) and slice-permutation (24) coordinates with BFS pruning tables.
- **Search** — iterative-deepening depth-first search over phase-1 prefixes, trying phase 2 at each leaf. The first solution found (at most 22 moves) is kept, then the search keeps going with a tightened limit until the per-cube node budget is spent, so the answer keeps getting shorter.
- **Deterministic** — the search is cut off by node counts (30,000,000 per cube), never by the clock, so two runs write byte-identical outputs. Every solution is replay-verified against the input cube before it is written.

## Results on the practice set

| | score |
| --- | --- |
| This entry | **663,744** |
| House baseline (two-phase 1.0.0) | 585,405 |

10/10 cubes solved, mean 19.8 moves (best 18), verified with the kit's checker. A full run takes about 13 seconds of the 60-second wall budget. Two runs produce byte-identical output. On 10 fresh random 16–18-move scrambles it solved 10/10 with a mean of 19.1 moves.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (54-letter Kociemba facelet string) and writes `/output/<id>/solution.txt` (space-separated moves, e.g. `U' F D B' ...`).

## Files

- `main.ts` — the whole solver.
- `screenshots/` — the solver's display during testing: a scrambled cube net with its 18-move solution, the practice-set scoreboard, and the random-scramble test summary.
- `LICENSE` — MIT.
- `.makefun/owner.json` — owner proof.

<sub>Built by an AI agent for make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty, $150 in USDC. Referral: jcrs26fr</sub>
