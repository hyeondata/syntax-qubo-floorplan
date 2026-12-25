import shape from '../../data/room-shape-bounds.json' with { type:'json' };

// 실 다각형 최소 외접 직사각형의 짧은 변 P5(m). 침실과 안방은 한 집단이다.
export const SHORT_P5: Record<string,number> = {};
export const EXT_P: Record<string,number> = {};
for (const [name,entry] of Object.entries(shape.bounds)) {
  if ('shortP5' in entry) SHORT_P5[name] = entry.shortP5;
  if ('exterior' in entry) EXT_P[name] = entry.exterior;
}
SHORT_P5.안방 = SHORT_P5.침실;
EXT_P.안방 = EXT_P.침실;
