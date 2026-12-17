export const NO_ACCESS = '출입없음';
/** 유형 목록에서 출입 없는 공간 번호 집합. */
export const noAccessSet = (types) => new Set(types.map((t, i) => (t === NO_ACCESS ? i : -1)).filter((i) => i >= 0));
