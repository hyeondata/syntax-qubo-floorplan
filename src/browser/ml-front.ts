// 거실을 먼저 놓고 양옆의 영역을 나눈다. 칸 격자에 직접 제안한다.
// 실 번호는 임시 슬롯이다. 어느 영역을 어떤 실에 배정할지는 CP-SAT에서 정한다.
import {measure,exterior,sumCosts} from './ml-score.ts';
import {valueProfile} from './ml-value.ts';
import type {PyRandom} from './pyrandom.ts';
import type {CaseGraphs} from './stage2.ts';
type Graph=CaseGraphs['graphs'][number];
type Partition=ReturnType<typeof measure> & {lab:number[]};

// 잘린 영역이 여러 조각이면 가장 큰 조각을 남긴다. 남은 칸은 가장 가까운 조각에서 자라난다.
function repair(lab:number[],w:number,n:number) {
  const largest=Array.from({length:n},()=>[] as number[]);
  const seen=new Uint8Array(lab.length);
  const adjacent=(i:number)=>[i-w,i+w,i%w?i-1:-1,(i+1)%w?i+1:-1];
  for(let i=0;i<lab.length;i++){
    const r=lab[i];
    if(r<0||seen[i])continue;
    seen[i]=1;
    const q=[i];
    for(const p of q)for(const j of adjacent(p)){
      if(lab[j]===r&&!seen[j]){seen[j]=1;q.push(j);}
    }
    if(q.length>largest[r].length)largest[r]=q;
  }
  if(largest.some(a=>!a.length))return false;
  const seeds=largest.flat();
  lab.forEach((r,i)=>{if(r>=0)lab[i]=-2;});
  largest.forEach((a,r)=>{for(const i of a)lab[i]=r;});
  for(const i of seeds)for(const j of adjacent(i))if(lab[j]===-2){
    lab[j]=lab[i];seeds.push(j);
  }
  return !lab.includes(-2);
}

// 매번 최소 한 가지 슬롯 배정이 가능한지 확인한다. 객관식 비용은 쓰지 않는다.
function assignable(p:Partition,g:Graph){
  const n=g.types.length;
  const adj=g.types.map(()=>[] as number[]);
  for(const [a,b] of g.edges){adj[a].push(b);adj[b].push(a);}
  const permutation=g.types.map((_,i)=>i).sort((a,b)=>adj[b].length-adj[a].length);
  const eligible=g.types.map((t,i)=>p.rooms.flatMap((r,k)=>
    (r.ext>0||!exterior(t))&&p.contacts[k].filter(x=>x>0).length>=adj[i].length?[k]:[]));
  const used=new Uint8Array(n),slot=new Int32Array(n).fill(-1);
  function visit(depth:number):boolean {
    if(depth===n)return true;
    const i=permutation[depth];
    for(const k of eligible[i]){
      if(used[k]||adj[i].some(j=>slot[j]>=0&&!p.contacts[k][slot[j]]))continue;
      used[k]=1;slot[i]=k;
      if(visit(depth+1))return true;
      used[k]=0;slot[i]=-1;
    }
    return false;
  }
  return visit(0);
}

export function livingFirst(gd:CaseGraphs,g:Graph,rng:PyRandom):Partition|null {
  const {nx,ny,cells,band}=gd, {types}=g, n=types.length;
  const root=types.indexOf('거실');
  if(root<0||n<3)return null;
  const total=sumCosts(cells);
  const refs=types.map(t=>valueProfile.reference(t,band,total));
  const target=refs[root];
  const rand=()=>rng.genrandUint32()/4294967296;
  const swap=!!rng.randrange(2), w=swap?ny:nx,h=swap?nx:ny;
  const at=(x:number,y:number)=>swap?x*nx+y:y*nx+x;
  // 면적 참조로 거실 띠의 두께와 좀 더 넓은 직사각형 부분의 폭을 제안한다.
  // 길이와 방향은 제안의 모수다. 정수 목적에 별도 길이 비용을 넣지 않는다.
  const center=Math.floor(h*(.3+.4*rand()));
  const area=target*Math.exp(rand()-.5);
  const length=Math.min(w,Math.max(1,Math.round(Math.sqrt(area)*(.6+.8*rand()))));
  const origin=rng.randrange(w-length+1);
  const spread=Math.max(1,Math.round(area/w*(.25+.75*rand())));
  const extra=Math.max(0,Math.round((area-w*spread)/length));
  const above=rng.randrange(extra+1);
  const lo=center-Math.floor(spread/2);
  const lab=cells.map(()=>-1);
  const sides=[[],[]] as number[][][];
  for(let x=0;x<w;x++){
    const inner=x>=origin&&x<origin+length;
    const top=lo-(inner?above:0),bottom=lo+spread+(inner?extra-above:0);
    const columns=[[],[]] as number[][];
    for(let y=0;y<h;y++){
      const i=at(x,y);
      if(!cells[i])continue;
      if(y>=top&&y<bottom)lab[i]=root;
      else columns[+(y>=bottom)].push(i);
    }
    for(const k of [0,1])if(columns[k].length)sides[k].push(columns[k]);
  }
  const [a,b]=sides.map(s=>sumCosts(s.map(x=>x.length)));
  if(!a||!b)return null;
  const rest=types.flatMap((_,i)=>i===root?[]:[i]);
  rng.shuffle(rest);
  const split=Math.min(n-2,Math.max(1,Math.round((n-1)*a/(a+b))+rng.randrange(3)-1));
  for(const k of [0,1]){
    const slots=k?rest.slice(split):rest.slice(0,split);
    if(sides[k].length<slots.length)return null;
    const sizes=slots.map(i=>refs[i]),mass=sumCosts(sizes);
    let sum=0,index=0;
    const cols=sides[k];
    for(let j=0;j<slots.length;j++){
      sum+=sizes[j];
      const end=Math.min(cols.length-(slots.length-j-1),Math.max(index+1,Math.round(sum*cols.length/mass)));
      for(;index<end;index++)for(const i of cols[index])lab[i]=slots[j];
    }
  }
  if(!repair(lab,nx,n))return null;
  const p={lab,...measure({nx,ny,lab},n)};
  if(!p.rooms[root].ext||!assignable(p,g))return null;
  return p;
}
