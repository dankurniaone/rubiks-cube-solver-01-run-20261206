# Rubik's Cube Solver

A two-phase Rubik's Cube solver built for the make.fun bounty. It reads ten scrambled cubes and writes a short solution for each one.

[Bounty page](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

[![make.fun badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/dankurniaone/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward badge](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/dankurniaone/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

## How it works

The solver uses Kociemba's two-phase method. Phase one moves the cube into the subgroup where only half turns of R, F, L and B are needed, guided by pruning tables for twist, flip and slice. Phase two finishes the cube inside that subgroup. It searches both the cube and its inverse and keeps the shorter answer, since the two searches walk different trees. The search counts nodes, never the clock, so two runs write the same bytes.

## Run it

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` for `i001` to `i010` and writes `/output/<id>/solution.txt` for each. Set `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` to point it somewhere else.
