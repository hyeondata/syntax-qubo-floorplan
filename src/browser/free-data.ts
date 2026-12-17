import compositionTable from '../../data/composition-table.json' with { type: 'json' };
import nodeSets from '../../data/graph-node-sets.json' with { type: 'json' };
import areaFloorRaster from '../../data/area-floor-raster.json' with { type: 'json' };
import roomSizeBounds from '../../data/room-size-bounds.json' with { type: 'json' };
import roomShapeBounds from '../../data/room-shape-bounds.json' with { type: 'json' };
import shares from '../../data/target-shares.json' with { type: 'json' };
import areaByBand from '../../data/room-area-by-band.json' with { type: 'json' };
import calibration from '../../data/plan-check-calibration.json' with { type: 'json' };
import { loadStage2Data } from './stage2-data.ts';
import type { Sa3Data } from './sa3-prep.ts';
import type { Stage1Data } from './stage1.ts';
export const STAGE1_DATA: Stage1Data = { compositionTable, nodeSets, roomSizeBounds, roomShapeBounds, areaFloorRaster };

export const STAGE2_DATA = loadStage2Data(roomSizeBounds, shares);
// 하나로 묶은 면적대와 폭 기준은 같은 공개 값을 나눠 쓴다.
function expandGroups<T>(groups: Record<string,T>): Record<string,T> {
  const expanded: Record<string,T> = {};
  for (const [key,value] of Object.entries(groups)) {
    for (const name of key.split('|')) {
      if (name in expanded) throw new Error('서로 겹치는 집계 구간');
      expanded[name] = value;
    }
  }
  return expanded;
}
const areas = Object.fromEntries(Object.entries(areaByBand.areas).map(([t,ranges])=>[t,expandGroups(ranges)]));
// 안전한 한도를 추정할 수 없는 실 분리와 외벽 미달은 허용하지 않는다. 이 대체 규칙은 설계값(실측 근거 없음).
const cal = { ...calibration, tau:expandGroups(calibration.tau), limit:{split:0,ext:0,...calibration.limit} };
export const SA3_DATA: Sa3Data = { areas, cal, shares };
