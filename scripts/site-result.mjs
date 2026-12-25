// 실행 로그와 실제 SVG를 함께 검사한다. 도면 생성과 설계 조건 통과 여부는 따로 돌려준다.
export function inspectSite(log, svg, stage23) {
  const end = log?.find(e => e.t === 'end');
  if (!end) return null;
  const {plan, drawn} = end;
  if (!svg || !plan?.fin || !drawn || !drawn.nx || !drawn.ny ||
      drawn.lab?.length !== drawn.nx * drawn.ny ||
      !drawn.lab.every(x => Number.isInteger(x) && x >= -1 && x < plan.types.length) ||
      !plan.types.every((_,i) => drawn.lab.includes(i)) ||
      log.some(e => e.t === 's3seed' && e.error) ||
      !log.some(e => e.t === 's1' && e.graphs > 0 && e.step === plan.compStep) ||
      !log.some(e => e.t === 's2done' && e.lab && e.step === plan.compStep && Boolean(e.ml) === (stage23 === 'ml')) ||
      !log.some(e => e.t === 's3seed' && e.step === plan.compStep && e.seed === plan.seed && e.ok === end.ok))
    return {valid:false, pass:false};
  const f = plan.fin;
  const same = JSON.stringify(drawn.edges) === JSON.stringify(plan.edges);
  const fields = ['calib','reach','south','ent'];
  const base = stage23 === 'base';
  const checked = base ? fields.every(k => typeof f[k] === 'boolean') :
    stage23 === 'ml' && f.ok && Number.isFinite(f.nats) && Object.values(f.hard).every(Boolean);
  const pass = base ? fields.every(k => f[k]) : f.ok;
  const valid = Boolean(checked && pass === end.ok && plan.status === (pass ? 'pass' : 'sa') && same);
  return {valid, pass:valid && pass};
}
