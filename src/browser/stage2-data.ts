// 2단계 표: room-size-bounds.json(aspectP95·areaP95)과 data/target-shares.json에서 Stage2Data를 만든다.
import type { Stage2Data } from './stage2.ts';

export function loadStage2Data(sizeBounds: { bounds: Record<string, { aspectP95?: number; areaP95?: number }> }, shares: Stage2Data['shares']): Stage2Data {
  const aspect: Record<string, number> = {}, areaP95: Record<string, number> = {};
  for (const [t, b] of Object.entries(sizeBounds.bounds)) {
    if (b.aspectP95) aspect[t] = b.aspectP95;
    if (b.areaP95) areaP95[t] = b.areaP95;
  }
  return { aspect, areaP95, shares };
}
