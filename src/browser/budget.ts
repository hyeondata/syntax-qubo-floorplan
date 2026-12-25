// 2단계 상한 = 그 시도에 남은 시간(1단계를 쓴 뒤) × f2. 3단계 상한 = 그 시도에 남은 시간 전부(2단계가 남긴 시간이 넘어옴).
// 재시도(기타 합치기)도 같은 total을 받으므로 전체는 최대 total × 시도 수.
export interface BudgetSpec { total: number; f2: number }
export const DEFAULT_BUDGET: BudgetSpec = { total: 240, f2: 0.45 };

export class Budget {
  readonly spec: BudgetSpec;
  private t0: number;
  private now: () => number;
  constructor(spec: BudgetSpec, now: () => number = () => performance.now() / 1000) {
    if (!(spec.total > 0)) throw new Error('총 시간은 0보다 커야 합니다');
    if (!(spec.f2 > 0 && spec.f2 < 1)) throw new Error('2단계 비율은 0과 1 사이여야 합니다');
    this.spec = spec;
    this.now = now;
    this.t0 = now();
  }
  used(): number {
    return this.now() - this.t0;
  }
  left(): number {
    return Math.max(0, this.spec.total - this.used());
  }
  stage2Cap(): number {
    return this.left() * this.spec.f2;
  }
  stage3Cap(): number {
    return this.left();
  }
}
