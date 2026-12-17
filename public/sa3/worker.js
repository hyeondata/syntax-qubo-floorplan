import init, { refine } from './sa3.js';
const ready = init();
self.onmessage = async ({ data }) => {
  try {
    await ready;
    const t = performance.now();
    const out = JSON.parse(refine(JSON.stringify({ ...data.input, seed: data.seed })));
    if (out.error) throw new Error(out.error);
    self.postMessage({ seed: data.seed, ...out, sec: Math.round((performance.now() - t) / 100) / 10 });
  } catch (e) {
    self.postMessage({ seed: data.seed, error: String(e?.message ?? e) });
  }
};
