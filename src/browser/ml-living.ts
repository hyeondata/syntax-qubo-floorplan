// CP-SAT에 보낼 분할마다 거실 자체의 직선 경계를 새로 선택한다.
import { exterior, measure, sumCosts, type Shape } from './ml-score.ts';
import { valueProfile } from './ml-value.ts';

type Part=ReturnType<typeof measure> & {lab:number[]};
type Mask={nx:number;ny:number;band:string;cells:number[]};
type Graph={types:string[];edges:number[][]};

export function livingPartition(gd:Mask, graph:Graph, initial:Part):Part {
  const {nx:w,ny:h,band,cells}=gd, {types,edges}=graph;
  const living=types.indexOf('거실'), total=sumCosts(cells), n=types.length;
  const preference=(r:Shape)=>{
    const terms=valueProfile.roomTerms('거실',r,band,total);
    return terms[1]+terms[3];
  };
  const energy=(f:Part)=>sumCosts(types.flatMap((t,i)=>valueProfile.roomTerms(t,f.rooms[i],band,total)))+
    sumCosts(edges.map(([a,b])=>valueProfile.doorCost(types[a],types[b],f.contacts[a][b])));
  // 한 번에 벽 한 줄 전체를 옆 모서리 좌표까지 옮긴다. 칸별로는 통과할 수 없는 중간 모양도 건너뛴다.
  // 매번 꼭짓점 수가 감소하므로 반복 종료를 위한 임의의 벌점 또는 길이 하한이 필요 없다.
  let current=initial;
  for(;;){
    const {lab,rooms}=current;
    const root=rooms[living];
    const at=(x:number,y:number)=>x<0||y<0||x>=w||y>=h ? -1 : lab[x+y*w];
    const goal=preference(root);
    let best:Part|null=null, bestGoal=goal, bestEnergy=Infinity;
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
      const sx=Math.abs(dy),sy=Math.abs(dx);
      for(let y=root.y0;y<=root.y1;y++)for(let x=root.x0;x<=root.x1;x++){
        if(at(x,y)!==living)continue;
        const other=at(x+dx,y+dy);
        if(other<0||other===living)continue;
        if(at(x-sx,y-sy)===living && at(x-sx+dx,y-sy+dy)===other)continue;
        let count=1;
        while(at(x+sx*count,y+sy*count)===living && at(x+dx+sx*count,y+dy+sy*count)===other)count++;
        for(const grow of [false,true]){
          const source=grow?other:living,target=grow?living:other;
          const vx=grow?dx:-dx,vy=grow?dy:-dy;
          const next=lab.slice();
          // 각 변의 바로 옆에서 거실 여부가 바뀌는 깊이만 새 모서리와 일치할 수 있다.
          for(let depth=0;;depth++){
            const ix=x+vx*depth+(grow?dx:0),iy=y+vy*depth+(grow?dy:0);
            let ok=true;
            for(let j=0;j<count;j++){
              const ax=ix+sx*j,ay=iy+sy*j;
              if(at(ax,ay)!==source){ok=false;break;}
              next[ay*w+ax]=target;
            }
            if(!ok)break;
            const turn=(k:number)=>(at(ix+k*sx,iy+k*sy)===living)!==(at(ix+k*sx+vx,iy+k*sy+vy)===living);
            const end=(k:number)=>at(ix+k*sx+vx,iy+k*sy+vy)!==source;
            if(!turn(-1)&&!turn(count)&&!end(0)&&!end(count-1))continue;
            const f=measure({nx:w,ny:h,lab:next},n);
            if(f.rooms[living].corners>=root.corners || f.rooms[source].comps!==1 ||
              [source,target].some(i=>exterior(types[i])&&!f.rooms[i].ext) ||
              edges.some(([a,b])=>!f.contacts[a][b]))continue;
            const merit=preference(f.rooms[living]);
            if(merit>=goal || merit>bestGoal)continue;
            const cost=energy({...f,lab:next});
            if(merit<bestGoal || cost<bestEnergy){
              bestGoal=merit;bestEnergy=cost;
              best={...f,lab:next.slice()};
            }
          }
        }
      }
    }
    if(!best)return current;
    current=best;
  }
}
