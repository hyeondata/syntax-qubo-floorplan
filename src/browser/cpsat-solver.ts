import { CpSat } from 'cp-sat-wasm';
import type { CpModelProto } from 'cp-sat-wasm';
import type { SolveOut, Solver } from './stage2.ts';

/** 결정적 모드의 벽시계 안전장치(초). 이 값에 걸리면 결정성이 깨지므로 넉넉히 둔다. */
const DET_WALL_GUARD = 3600;
const NAMES = ['UNKNOWN', 'MODEL_INVALID', 'FEASIBLE', 'INFEASIBLE', 'OPTIMAL'];

export const wasmSolver: Solver = async (proto: CpModelProto, timeLimit: number, det = false): Promise<SolveOut> => {
  const bytes = await CpSat.createModel(proto);
  const r = await CpSat.solveProto(bytes, det
    ? { maxDeterministicTime: timeLimit, maxTimeInSeconds: DET_WALL_GUARD, numWorkers: 1, randomSeed: 0 }
    : { maxTimeInSeconds: timeLimit, numWorkers: 1 });
  const s = r.response?.status;
  const status = typeof s === 'number' ? NAMES[s] ?? 'UNKNOWN' : String(s ?? 'UNKNOWN');
  if (status === 'MODEL_INVALID') {
    const v = await CpSat.validate(bytes);
    throw new Error(`MODEL_INVALID: ${v.message}`);
  }
  const sol = r.response?.solution;
  return { status, values: sol && sol.length ? sol.map(Number) : null, objective: Number(r.response?.objectiveValue ?? 0), dtime: Number(r.response?.deterministicTime ?? 0) };
};
