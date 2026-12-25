// 옵션을 지정할 때만 거실 조건을 적용한다.
export function livingStudy(name, stage23) {
  if (!name) return null;
  const valid = ['front', 'joint', 'frontJoint', 'wall', 'frontWall', 'frontJointWall', 'frontAligned', 'frontJointAligned'];
  if (stage23 !== 'ml' || !valid.includes(name)) throw new Error('거실 실험은 stage23=ml 및 living 조건이 필요합니다.');
  return { name, front:name.startsWith('front'), joint:name.toLowerCase().includes('joint'), wall:name.toLowerCase().includes('wall'), aligned:name.endsWith('Aligned') };
}
