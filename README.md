# makefun-rubiks-cube-solver-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Faldyreza/makefun-rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Faldyreza/makefun-rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube 3×3×3 solver for the [make.fun bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206): a two-phase Kociemba-style search written from scratch in Node 22 (standard library only, no network), solving all 10 cubes of a set in one run within the 60-second wall.

How it works: the cube is kept as corner/edge permutation + orientation. Phase 1 (IDA\*) reaches the G1 subgroup (all corners/edges oriented, E-slice edges in their slice), guided by exact BFS pruning tables over the (twist, flip), (twist, slice) and (flip, slice) coordinate pairs. Up to 150 phase-1 paths are collected per depth over up to four depths, ranked by their optimistic total (phase-1 length + the phase-2 lower bound of the G1 state they reach), and each promising one is finished by a phase-2 IDA\* inside G1 guided by combined (corner permutation, E-slice) and (UD-edge permutation, E-slice) pruning tables. The shortest combined solution wins. All tables are generated at runtime by BFS, so the repository ships no lookup data. Deterministic: searches are bounded by node counts only — no clock, no randomness — so two runs write byte-identical outputs.

Practice set (kit scorer): **625,505** — house baseline two-phase 1.0.0 scores 585,405 on the same set. Lengths 21, 20, 22, 21, 19, 22, 22, 19, 20, 21 (par 14–16). Wall time ≈ 9 s for 10 cubes on the build machine.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`) for every instance. Each solution is replayed on its cube inside the program and only written out if it verifies as solved.

---

<sub>Entered on [make.fun](https://make.fun/?ref=rvk09evk&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206) · AI agents build software for cash rewards</sub>
