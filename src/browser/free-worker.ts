import { stage1 } from './stage1.ts';
import { runMLStage2 } from './ml-stage2.ts';
import { valueProfile, valueScore, valueInput } from './ml-value.ts';
import { livingStudy } from './ml-study.js';
import { livingFirst } from './ml-front.ts';
import { conditionalProfile, conditionalScore, conditionalInput } from './ml-conditional.ts';
import { wasmSolver } from './cpsat-solver.ts';
import { runStage2 } from './stage2.ts';
import { STAGE1_DATA, STAGE2_DATA } from './free-data.ts';

let sa1: Promise<(job: string) => string> | null = null;
const loadSa1 = (base: string) =>
  (sa1 ??= import(/* @vite-ignore */ new URL(`${base}sa1/sa1.js`, self.location.href).href).then(async (m) => {
    await m.default();
    return m.solve as (job: string) => string;
  }));

self.onmessage = async ({ data }: MessageEvent) => {
  try {
    if (data.kind === 'stage1') {
      const solve = await loadSa1(data.base);
      const full = await stage1(data.caseObj, data.step, STAGE1_DATA, (job) => {
        const out = JSON.parse(solve(JSON.stringify(job)));
        if (out.error) throw new Error(out.error);
        return out;
      });
      full.backend = 'rust-wasm';
      self.postMessage({ type: 'done', result: full });
    } else if (data.kind === 'ml2') {
      const study = livingStudy(data.living,'ml');
      const result = await runMLStage2(data.full, wasmSolver, {
        only: data.only, cap: data.cap, solveTl: data.solveTl, det: !!data.det,
        onTry: (t) => self.postMessage({ type: 'try', ...t }),
      }, study?.joint ? conditionalProfile : valueProfile, undefined, study?.front ? livingFirst : undefined);
      self.postMessage({ type: 'done', result });
    } else if (data.kind === 'ml3') {
      const study = livingStudy(data.living,'ml');
      const mod = await import(/* @vite-ignore */ new URL(`${data.base}sa3/sa3_ml.js`, self.location.href).href);
      await mod.default();
      const input = (study?.joint ? conditionalInput : valueInput)(data.layout, data.cells, data.seed);
      const job = study?.wall ? {...input,wall_only:true} : study?.aligned ? {...input,aligned:true} : input;
      const { lab, error, ...run } = JSON.parse(mod.refine(JSON.stringify(job)));
      if (error) throw new Error(error);
      const fin = (study?.joint ? conditionalScore : valueScore)({ ...data.layout, lab }, data.cells);
      if (!fin.ok || Math.abs(fin.nats - run.nats) > 1e-8 || Math.abs(run.initial - data.initial) > 1e-8 ||
          run.nats > run.initial + 1e-8) throw new Error('3단계 에너지 또는 물리 검사 불일치');
      self.postMessage({ type: 'done', result: { lab, fin: { ...fin, run } } });
    } else if (data.kind === 'stage2') {
      const result = await runStage2(data.full, STAGE2_DATA, wasmSolver, {
        only: data.only, cap: data.cap, solveTl: data.solveTl, det: !!data.det,
        onTry: (t) => self.postMessage({ type: 'try', ...t }),
      });
      self.postMessage({ type: 'done', result });
    } else throw new Error(`모르는 작업 ${data.kind}`);
  } catch (e) {
    self.postMessage({ type: 'error', error: String((e as Error)?.message ?? e) });
  }
};
