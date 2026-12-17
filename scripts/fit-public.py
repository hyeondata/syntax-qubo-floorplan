"""학습 기록을 세대 단위로 묶어 공개 가능한 분포만 만든다. Python 3.10 이상."""
from copy import deepcopy
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median
from bisect import bisect_left
from math import exp, floor, log, log1p, sqrt, isclose
import argparse
import json

LIMIT = 20
BANDS = ['<52','52–66','66–79','79–92','92–108','108–125','≥125']
VOID = '출입없음'
FIELDS = ['lnArea','square','aspect','corners','exterior','door']
ACTIVE = (0,2,5,6,7)


def support(rows):
    return len({i for i, *_ in rows})


def enough(n):
    if n < LIMIT:
        raise ValueError('20세대 미만인 칸은 내보낼 수 없습니다')
    return n


def nearest(x, units):
    """가장 가까운 1/units 단위로 반올림한다. 중간값은 올린다."""
    return floor(x*units + .5 + 1e-10)/units


def probability(x):
    if not 0 < x < 1:
        raise ValueError('확률은 0보다 크고 1보다 작아야 합니다')
    return min(.999, max(.001, nearest(x, 1000)))


def normalize(groups):
    """질량을 1/1000 단위로 만들고 반올림 오차가 가장 큰 칸부터 보정한다."""
    exact=[g['mass']*1000 for g in groups]
    if not isclose(sum(exact),1000) or any(x<=0 for x in exact) or len(groups)>1000:
        raise ValueError('잘못된 확률 분포입니다')
    counts=[max(1,floor(x)) for x in exact]
    while sum(counts)<1000:
        j=max(range(len(counts)),key=lambda k:exact[k]-counts[k])
        counts[j]+=1
    while sum(counts)>1000:
        j=max((k for k,v in enumerate(counts) if v>1),key=lambda k:counts[k]-exact[k])
        counts[j]-=1
    for group,count in zip(groups,counts):
        group['mass']=count/1000


def intervals(events, low, end, step=1):
    """인접한 정수 칸을 왼쪽부터 합친다. 마지막 작은 구간은 왼쪽에 붙인다."""
    hits = defaultdict(set)
    for i, v in events:
        assert low <= v < end
        hits[v].add(i)
    spans, seen = [], set()
    start = low
    for k in range(low, end):
        seen.update(hits[k])
        if len(seen) >= LIMIT and (k + 1 - start) >= step:
            spans.append((start, k + 1))
            start, seen = k + 1, set()
    if not spans:
        return [(low, end)]
    spans[-1] = (spans[-1][0], end)
    return spans


def discrete(events, lo, stop):
    spans = intervals(events, lo, stop)
    out = []
    for a, b in spans:
        part = [(i, v) for i,v in events if a <= v < b]
        out.append(dict(lo=a, end=b, n=enough(support(part)), mass=(len(part)+1)/(len(events)+len(spans))))
    return out


def access(graphs):
    pairs, degrees, cycles, tails = defaultdict(list), defaultdict(list), [], []
    for i, g in enumerate(graphs):
        for pair, (yes,total) in g['pairs'].items():
            pairs[pair].append((i,yes,total-yes))
        for name, degree in g['deg']:
            degrees[name].append((i,degree))
        cycles.append((i,g['cyc']))
        for j in ACTIVE:
            h = g['h'][j]
            if h is not None:
                tails.append((i,h))

    def binary(records):
        yes = [(i,y) for i,y,z in records if y]
        no = [(i,z) for i,y,z in records if z]
        p = (1 + sum(y for i,y in yes))/(2 + sum(y+z for i,y,z in records))
        # trials는 실 쌍의 수다. 두 결과의 세대 수와 분모를 구별한다.
        return dict(trials=sum(y+z for i,y,z in records), connected=enough(support(yes)),
                    separate=enough(support(no)), p=p)

    # 두 결과 각각에 나타난 세대 수를 센다. 같은 유형의 실이 여러 개면 한 세대가 양쪽에 기여한다.
    # 드문 조합의 이름은 내보내지 않는다. 두 결과가 충분한 공용 공간 쌍은 묶어 추정한다.
    shared = {'거실|현관','거실|주방','거실|침실','거실|안방'}
    direct = [r for k in shared for r in pairs[k]]
    high = binary(direct)
    separate, rest = {}, []
    for k, events in sorted(pairs.items()):
        if k in shared:
            continue
        if min(len({i for i,y,z in events if y}),len({i for i,y,z in events if z})) >= LIMIT:
            separate[k] = binary(events)
        else:
            rest.extend(events)
    # 다섯 순서 항에서 희소한 위반을 합친다. 양의 위반은 (0,1]과 (1,∞)로 구분한다.
    blocks = [[(i,h)for i,h in tails if pred(h)] for pred in
              (lambda v:v==0,lambda v:0<v<=1,lambda v:v>1)]
    if support(blocks[2]) < LIMIT:
        blocks[1].extend(blocks.pop())
    survival = []
    for j in range(1,len(blocks)):
        positive = sum(blocks[j:],[])
        negative = sum(blocks[:j],[])
        enough(support(positive))
        enough(support(negative))
        survival.append(dict(through=1 if j==1 and len(blocks)>2 else None,
            n=enough(support(blocks[j])), trials=len(tails), p=(len(positive)+1)/(len(tails)+2)))
    return dict(n=enough(len(graphs)),commonPairs=sorted(shared), common=high, pairs=separate,
                other=binary(rest), degrees={k:discrete(v,1,16) for k,v in sorted(degrees.items())},
                cycles=discrete(cycles,0,28), survival=survival)


def quant(xs,q):
    a=sorted(xs)
    t=q*(len(a)-1)
    k=int(t)
    return a[k]+(a[min(len(a)-1,k+1)]-a[k])*(t-k)


def tail_counts(rows, value):
    """경계와 같은 관측은 어느 꼬리에도 넣지 않는다. 각 꼬리에서 세대는 한 번만 센다."""
    return (len({i for i,x in rows if x<value-1e-9}),
            len({i for i,x in rows if x>value+1e-9}))


def safe_quantile(rows, pct, scale, *, integer=False, extreme=False):
    """반올림 후에도 양쪽에 20세대가 남는 값만 사용한다. 불가능하면 상위 집계를 요청한다."""
    n=support(rows)
    if n<2*LIMIT:
        return None
    x=quant([v for i,v in rows],pct/100)
    if scale==1:
        value=int(x) if integer else round(x)
    else:
        value=nearest(x,scale)
    if n*min(pct,100-pct)>=100*LIMIT and min(tail_counts(rows,value))>=LIMIT:
        return value
    if not extreme or pct not in (5,95):
        return None
    # 세대별 최솟값(최댓값) 중 20번째보다 엄격히 안쪽의 첫 공개 눈금.
    minima,maxima={},{}
    for i,v in rows:
        minima[i]=min(v,minima.get(i,v))
        maxima[i]=max(v,maxima.get(i,v))
    if pct==5:
        tick=floor(sorted(minima.values())[LIMIT-1]*scale+1e-8)+1
    else:
        tick=-floor(-sorted(maxima.values())[-LIMIT]*scale+1e-8)-1
    value=tick if scale==1 else tick/scale
    return value if min(tail_counts(rows,value))>=LIMIT else None


def required(rows, pct, scale, **options):
    result=safe_quantile(rows,pct,scale,**options)
    if result is None:
        raise ValueError('양쪽 꼬리에 각각 20세대가 남는 경계를 만들 수 없습니다')
    return result


def pooled_ranges(groups):
    """서로 겹치지 않는 인접 면적대를 합친다. 양쪽 기준을 모두 만족하는 구간 수를 최대화한다."""
    best={0:[]}
    for end in range(1,len(BANDS)+1):
        for start in range(end-1,-1,-1):
            if start not in best:continue
            bands=BANDS[start:end]
            sample=[item for b in bands for item in groups[b]]
            if support(sample)<20*LIMIT:continue
            lo=safe_quantile(sample,5,2)
            hi=safe_quantile(sample,95,2)
            if lo is None or hi is None or lo>=hi:continue
            option=[*best[start],('|'.join(bands),dict(p5=lo,p95=hi))]
            if len(option)>len(best.get(end,[])):best[end]=option
    return dict(best.get(len(BANDS),[]))


def public_centres(by_band):
    """구간 중앙값은 최소 40세대다. 부족하면 면적대 목록의 가운데 쪽 이웃과 합친다."""
    answer={}
    for j,band in enumerate(BANDS):
        sample=by_band.get(band,[])
        if support(sample)<30:continue
        window=[band]
        v=safe_quantile(sample,50,2)
        if v is None:
            neighbor=j+1 if j<len(BANDS)//2 else j-1
            window=sorted([band,BANDS[neighbor]],key=BANDS.index)
            sample=[row for b in window for row in by_band.get(b,[])]
            v=safe_quantile(sample,50,2)
        if v is not None and v>0:
            group=dict(n=support(sample),medianM2=v)
            if len(window)>1:group['bands']=window
            answer[band]=group
    return answer


def key(types):
    c=Counter(types)
    return '|'.join(map(str,[c['침실']+c['안방'],min(c['화장실'],2),str(c['드레스룸']>0).lower(),str(c['다목적공간']>0).lower()]))


def program(graphs, units):
    counts=defaultdict(Counter)
    void=[]
    for i,u in enumerate(units):
        types=[r['t'] for r in u['rooms']]
        k=key(types)
        if 2<=int(k.split('|')[0])<=4 and int(k.split('|')[1])>=1:
            counts[u['band']][k]+=1
        if u['labeled']:
            total=sum(r['cells'] for r in u['rooms'] if r['t']==VOID)
            if total>0:
                void.append((i,total/u['cells']))
    choices=[]
    used=set()
    for b in ['<66',*BANDS[2:]]:
        group=counts[b] if b!='<66' else counts[BANDS[0]]+counts[BANDS[1]]
        options=[dict(comp=k,n=enough(n)) for k,n in sorted(group.items(),key=lambda x:(-x[1],x[0])) if n>=LIMIT][:3]
        used.update(x['comp'] for x in options)
        choices.append(dict(band=b,default=options[0]['comp'],top3=options))
    halls=defaultdict(Counter)
    for g in graphs:
        types=[t for t,d in g['deg']]
        for k in (key(types),'*'):
            halls[k][types.count('기타')]+=1
    h,n=halls['*'].most_common(1)[0]
    pooled=dict(halls=h,n=enough(n))
    sets={}
    for k in sorted(used):
        bed,bath,dress,extra=k.split('|')
        local=halls[k]
        if not local or max(local.values())<LIMIT:continue
        h,n=local.most_common(1)[0]
        types=['거실','주방','현관']+['침실']*int(bed)+['화장실']*int(bath)
        if dress=='true':types.append('드레스룸')
        if extra=='true':types.append('다목적공간')
        sets[k]=dict(types=types+['기타']*h,halls=h,n=enough(n))
    no_access=dict(n=enough(len(void)),median=required(void,50,100),p25=required(void,25,100),p75=required(void,75,100))
    return {'areaOnly':choices},{'sets':sets,'pooled':pooled,'noAccess':no_access}


def ticks(r,ref):
    return [floor(10*log(r['cells']/ref)+1e-10),r['sq']-1,20*r['bw']//r['bs']-20,
            (r['corners']-4)//2,r['extRun']]


def fit(field,events):
    """각 꼬리에도 최소 20세대를 둔다. 경계 너머 양의 거리도 같은 기준으로 확인한다."""
    enough(support(events))
    lower=field=='lnArea'
    def side(sign):
        # 한 세대가 여러 번 관찰되어도 경계값을 정할 때에는 한 번만 센다.
        extreme={}
        for i,x in events:
            extreme[i]=max(extreme.get(i,sign*x),sign*x)
        top=sorted(extreme.values(),reverse=True)
        # 양의 초과 거리가 있는 세대를 최소 20 확보한다.
        threshold=top[max(LIMIT, (len(top)+99)//100)-1]-1
        if not lower:threshold=max(0,threshold)
        return sign*threshold
    upper=side(1)
    left=side(-1) if lower else None
    if lower and left>=upper:
        center=round(median(v for i,v in events))
        left,upper=center-1,center+1
    start=left+1 if lower else 0
    core=[(i,v)for i,v in events if start<=v<upper]
    if support(core)<LIMIT:
        if not lower:upper=0
        else:
            upper=start
    spans=intervals(core,start,upper,2 if field=='aspect'else 1) if upper>start else []
    denom=len(events)+len(spans)+1+int(lower)
    def tail(sign,cut):
        ds=[(i,(v-cut)*sign)for i,v in events if (v-cut)*sign>=0]
        enough(support(ds))
        nonzero=support([(i,d)for i,d in ds if d])
        # 꼬리 기울기를 좁은 표본에서 추정하지 않는다. 이때는 전체 학습 분포에서 합친 기울기를 사용한다.
        scale=ds if nonzero>=LIMIT else [(i,abs(x))for i,x in events]
        if support([(i,v)for i,v in scale if v>0])<LIMIT:
            raise ValueError(f'{field}: 꼬리 분리 불가')
        slope=log1p(len(scale)/sum(d for i,d in scale))
        mass=(len(ds)+1)/denom
        return dict(n=support(ds),mass=mass,slope=slope)
    row=dict(start=start,bins=[],upper=tail(1,upper))
    if lower:row['lower']=tail(-1,left)
    for a,b in spans:
        group=[(i,v)for i,v in events if a<=v<b]
        row['bins'].append(dict(end=b,n=enough(support(group)),mass=(len(group)+1)/denom))
    mass=sum(b['mass']for b in row['bins'])+row['upper']['mass']+row.get('lower',{}).get('mass',0)
    assert isclose(mass,1)
    return row


def cost(row,x):
    start=row['start']
    if x<start:side=row['lower'];distance=start-1-x
    else:
        for group in row['bins']:
            if x<group['end']:return -log(group['mass']/(group['end']-start))
            start=group['end']
        side=row['upper'];distance=x-start
    return -log(side['mass']*(1-side['decay']))-distance*log(side['decay'])


def minimum(row):
    a=row['start']
    values=[cost(row,a)]
    if 'lower'in row:values.append(cost(row,a-1))
    for b in row['bins']:values.append(cost(row,b['end']))
    return min(values)


def reference(areas,unit,fraction):
    group=areas.get(unit['band'])
    return group['medianM2']/.09 if group else unit['cells']*fraction


def shapes(units):
    rooms=defaultdict(list)
    links=defaultdict(list)
    windows=defaultdict(list)
    for i,u in enumerate(units):
        for r in u['rooms']:rooms[r['t']].append((i,r))
        for name,v in u['doors']:links[name].append((i,v))
        for name,n,widths in u.get('glass',[]):
            if widths and n:windows[name].append((i,max(widths)/sqrt(n*.09)))
    # 표시용 창 길이는 사용 공간의 창이 관찰된 세대에서만 계산한다.
    visible={'거실','안방','침실','주방','다목적공간'}
    glass={t:dict(n=support(a),ratio=v) for t,a in sorted(windows.items())
           if t in visible and (v:=safe_quantile(a,50,100)) is not None}
    tables={}
    for name,rows in sorted(rooms.items()):
        enough(support(rows))
        by_band=defaultdict(list)
        for i,r in rows:by_band[units[i]['band']].append((i,.09*r['cells']))
        by_area=public_centres(by_band)
        # 학습 시 실측 면적의 표준화는 면적대 안에서 한다. 외부에 제공할 기준은 위에서 별도로 합친다.
        training_area={k:{'medianM2':nearest(median(x for i,x in v),2)}
                       for k,v in by_band.items() if support(v)>=30}
        ratio=required([(i,r['cells']/units[i]['cells']) for i,r in rows],50,100)
        if ratio<=0 or any(group['medianM2']<=0 for group in by_area.values()):
            raise ValueError('반올림한 면적 기준이 0입니다')
        table=dict(n=support(rows),area=by_area,medianFraction=ratio,cost=[])
        columns=[[] for k in FIELDS[:-1]]
        for i,r in rows:
            u=units[i]
            ref=reference(training_area,u,ratio)
            for col,x in zip(columns,ticks(r,ref)):col.append((i,x))
        for f,col in zip(FIELDS,columns):
            table['cost'].append(fit(f,col))
        tables[name]=table
    doors={k:fit('door',rows) for k,rows in sorted(links.items()) if support(rows)>=LIMIT}
    all_links=[item for rows in links.values()for item in rows]
    model=dict(rooms=tables,doors=doors,unseen=fit('door',all_links),windows=glass)
    living=[]
    for i,u in enumerate(units):
        main=[r for r in u['rooms'] if r['t']=='거실']
        other=[r for r in u['rooms'] if r['t'] not in (VOID,'거실','기타')]
        if len(main)==1 and other:
            living.append((i,sum(r['corners']==4 for r in other)/len(other),(main[0]['corners']-4)//2))
    cuts=[required([(i,p) for i,p,n in living],q,100) for q in (25,50,75)]
    grouped=[[(i,n)for i,p,n in living if bisect_left(cuts,p)==j]for j in range(4)]
    conditional=dict(cuts=cuts,rows=[fit('corners',r)for r in grouped])
    return model,conditional


def score_bands(units,model,conditional=None):
    scores=[]
    for i,u in enumerate(units):
        if not u['labeled']:continue
        terms=[]
        other=[r for r in u['rooms'] if r['t'] not in (VOID,'거실','기타')]
        one=sum(r['t']=='거실'for r in u['rooms'])==1
        for r in u['rooms']:
            a=model['rooms'][r['t']]
            ref=reference(a['area'],u,a['medianFraction'])
            rows=a['cost'][:]
            if conditional and one and other and r['t']=='거실':
                z=sum(t['corners']==4 for t in other)/len(other)
                rows[3]=conditional['rows'][bisect_left(conditional['cuts'],z)]
            terms.extend(zip(rows,ticks(r,ref)))
        terms.extend((model['doors'].get(k,model['unseen']),x)for k,x in u['doors'])
        excess=sum(cost(row,x)-minimum(row)for row,x in terms)/len(u['rooms'])
        scores.append((i,max(0,floor(excess*2))))
    bins=intervals(scores,0,max(x for i,x in scores)+1)
    return [dict(upper=(b/2 if j+1<len(bins) else None),n=enough(sum(a<=x<b for i,x in scores))) for j,(a,b)in enumerate(bins)]


def quantize(models):
    """도수 검증은 별도로 하고, 점수 구간은 실제로 쓰는 반올림된 확률로 정한다."""
    out=deepcopy(models)
    access=out['access-summary.json']
    for group in [access['common'],access['other'],*access['pairs'].values(),*access['survival']]:
        group['p']=probability(group['p'])
    for groups in [*access['degrees'].values(),access['cycles']]:
        normalize(groups)
    layout=out['ml-value.json']
    rows=[row for room in layout['rooms'].values() for row in room['cost']]
    rows.extend([*layout['doors'].values(),layout['unseen'],*out['ml-shape.json']['rows']])
    for row in rows:
        sides=[row[k] for k in ('lower','upper') if k in row]
        normalize([*row['bins'],*sides])
        for tail in sides:
            tail['decay']=probability(exp(-tail.pop('slope')))
    return out


def estimate(graphs,units):
    models=access(graphs)
    comp,nodes=program(graphs,units)
    layout,shape=shapes(units)
    return {'access-summary.json':models,'graph-node-sets.json':nodes,'composition-table.json':comp,
            'ml-value.json':layout,'ml-shape.json':shape}


def calibrated(fitted,units):
    out=quantize(fitted)
    layout,shape=out['ml-value.json'],out['ml-shape.json']
    layout['scoreBands']=score_bands(units,layout)
    shape['scoreBands']=score_bands(units,layout,shape)
    return out


COUNT_FIELDS={'n','count','counts','frequency','freq','total','trials','connected','separate',
              'positive','above','below','atleast','denominator','support','dist','share'}


def check_differences(counts):
    """두 부분합의 차가 1~19이면 거부한다. 빈 부분합을 포함해 단일 칸도 검사한다."""
    reachable=1
    for n in counts:
        if type(n) is not int or n<0 or n>1_000_000:
            raise ValueError('검증할 수 없는 도수입니다')
        reachable |= reachable << n
        if any(reachable & (reachable>>d) for d in range(1,LIMIT)):
            raise ValueError('표의 합과 차에서 20세대 미만 칸이 드러납니다')


def check_release(tables):
    """모든 표의 도수를 한 번에 검사한다. 현재 공개 형식은 도수를 전혀 쓰지 않는다."""
    counts=[]
    def visit(x,frequency=False):
        if isinstance(x,list):
            for v in x:visit(v,frequency)
        elif isinstance(x,dict):
            for k,v in x.items():visit(v,frequency or k.lower() in COUNT_FIELDS)
        elif frequency:
            counts.append(x)
    visit(tables)
    check_differences(counts)
    if counts:
        raise ValueError('공개 표에는 관측 도수를 넣을 수 없습니다')


def release(tables):
    def strip(x):
        if isinstance(x,list):return [strip(v) for v in x]
        if not isinstance(x,dict):return x
        clean={}
        for k,v in x.items():
            if k in ('n','trials','connected','separate'):
                enough(v)
            elif k=='scoreBands':
                total=sum(enough(b['n']) for b in v)
                before=0
                clean[k]=[]
                for b in v:
                    rank=nearest((before+b['n']/2)/total,20)
                    clean[k].append(dict(upper=b['upper'],rank=rank))
                    before+=b['n']
            else:clean[k]=strip(v)
        return clean
    public=strip(tables)
    check_release(public)
    return public


CORE = {'침실','안방','주방','화장실','현관','드레스룸','다목적공간'}


def base_tables(units,composition):
    """0.3 m 격자에서 측정한 학습 실의 분포로 직교 쌍대 배치와 점검 표를 만든다."""
    enough(len(units))
    choices={row['comp'] for group in composition['areaOnly'] for row in group['top3']}
    by_type=defaultdict(list)
    by_band=defaultdict(list)
    by_rank=defaultdict(list)
    hosts=defaultdict(list)
    for i,u in enumerate(units):
        sizes=defaultdict(list)
        comp=key([r['t'] for r in u['rooms']])
        for r in u['rooms']:
            t=r['t']
            by_type[t].append((i,r))
            by_band[t,u['band']].append((i,r['cells']*.09))
            sizes['침실' if t=='안방' else t].append(r['cells']/u['cells'])
        for t,ratios in sizes.items():
            for j,x in enumerate(sorted(ratios,reverse=True)):
                by_rank['*',t,j].append((i,x))
                if comp in choices:by_rank[comp,t,j].append((i,x))
        for t,length in u['host'].items():
            if length>0:hosts[t].append((i,length))
    def measure(records,func,pct,scale,**options):
        return required([(i,func(r)) for i,r in records],pct,scale,extreme=True,**options)
    def area(r):
        return r['cells']*.09
    bounds={}
    floors={}
    shape={}
    ranges={}
    expanded={}
    cal=dict(tau={},tauCore={},sqMin={},limit={})
    for t,rows in sorted(by_type.items()):
        p5=measure(rows,area,5,2)
        if t in CORE:
            bounds[t]=dict(areaP5=p5,areaP95=measure(rows,area,95,2),
                           aspectP95=measure(rows,lambda r:r['bw']/r['bs'],95,100))
            cal['tauCore'][t]=measure(rows,lambda r:round(1-r['lir']/r['cells'],3),95,100)
            cal['sqMin'][t]=measure(rows,lambda r:r['sq'],5,1,integer=True)
        elif t in ('거실','기타'):
            floors['livingP5' if t=='거실' else 'etcP5']=p5
        else:
            raise ValueError('알 수 없는 실 유형')
        combined=pooled_ranges({b:by_band[t,b] for b in BANDS})
        if combined:
            ranges[t]=combined
            for keyset,limits in combined.items():
                for band in keyset.split('|'):expanded[t,band]=limits
    # 거실과 기타는 모두 폭 3칸으로 측정하므로 같은 폭 미달 기준을 추정한다.
    tau={}
    for typ in [*sorted(CORE),'거실|기타']:
        rows=[row for t in typ.split('|') for row in by_type[t]]
        v=measure(rows,lambda r:round(r['thin']/r['cells'],3),90,100)
        cal['tau'][typ]=v
        for t in typ.split('|'):tau[t]=v
    for t,group in sorted(by_type.items()):
        if t=='안방':continue
        rows=group+by_type['안방'] if t=='침실' else group
        b=dict(compactP5=measure(rows,lambda r:r['cells']/(r['bw']*r['bs']),5,100))
        if t!='거실':
            b['shortCells']=measure(rows,lambda r:r['bs'],5,1)
        width=3 if t in ('거실','기타') else b['shortCells']
        if any(r['k']!=width for i,r in rows):
            raise ValueError('실 폭과 폭 미달 칸의 측정 기준이 다릅니다')
        if t in ('침실','거실','주방','현관'):
            yes=[(i,r) for i,r in rows if r['ext']>=(4 if t=='현관' else 3)]
            no=[(i,r) for i,r in rows if r['ext']<(4 if t=='현관' else 3)]
            if min(support(yes),support(no))>=LIMIT:
                b['exterior']=probability(len(yes)/len(rows))
        shape[t]=b
    shares={}
    for (comp,t,j),rows in sorted(by_rank.items()):
        value=safe_quantile(rows,50,100)
        if value is None or value<=0:continue
        if len(shares.get(comp,{}).get(t,[]))==j:
            shares.setdefault(comp,{}).setdefault(t,[]).append(value)
    # 점검에 사용하는 공개 문턱으로 위반 수를 다시 계산한다.
    checks=[]
    for u in units:
        c=Counter()
        for r in u['rooms']:
            t=r['t']
            interval=expanded.get((t,u['band']))
            a=area(r)
            c['area']+=bool(interval and (a<interval['p5']-1e-9 or t!='거실' and a>interval['p95']+1e-9))
            c['thin']+=round(r['thin']/r['cells'],3)>tau[t]+1e-9
            c['split']+=r['comps']>1
            c['ext']+=r['ext']<(4 if t=='현관' else 3 if t in ('안방','침실','주방','거실') else 0)
            c['core']+=round(1-r['lir']/r['cells'],3)>cal['tauCore'].get(t,1)+1e-9
            c['narrow']+=r['sq']<cal['sqMin'].get(t,0)
        checks.append(c)
    for name in ('area','thin','split','ext','core','narrow'):
        limit=safe_quantile([(i,c[name]) for i,c in enumerate(checks)],90,1,integer=True)
        if limit is not None:cal['limit'][name]=limit
        elif name not in ('split','ext'):raise ValueError('점검 한도의 표본이 부족합니다')
    order=sorted((t for t,rows in hosts.items() if support(rows)>=LIMIT),
                 key=lambda t:(-sum(x for i,x in hosts[t]),t))
    return {'room-size-bounds.json':{'bounds':bounds},'room-shape-bounds.json':{'bounds':shape},
            'area-floor-raster.json':floors,'room-area-by-band.json':{'areas':dict(ranges)},
            'target-shares.json':dict(shares),'plan-check-calibration.json':cal},order


def build(graphs,units,base):
    if len(units)!=len(base) or any(
        a['band']!=b['band'] or a['cells']!=b['cells'] or
        [(r['t'],r['cells']) for r in a['rooms'] if r['t']!=VOID]!=[(r['t'],r['cells']) for r in b['rooms']]
        for a,b in zip(units,base)):
        raise ValueError('학습 배열의 순서와 범위를 확인하세요')
    tables=calibrated(estimate(graphs,units),units)
    extra,order=base_tables(base,tables['composition-table.json'])
    tables.update(extra)
    tables['graph-node-sets.json']['noAccess']['host']=order
    return release(tables)


if __name__=='__main__':
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('graphs',type=Path)
    cli.add_argument('rooms',type=Path)
    cli.add_argument('base',type=Path)
    cli.add_argument('--out',type=Path,default=Path('data'))
    args=cli.parse_args()
    models=build(json.loads(args.graphs.read_text()),json.loads(args.rooms.read_text()),json.loads(args.base.read_text()))
    args.out.mkdir(parents=True,exist_ok=True)
    for name,model in models.items():
        (args.out/name).write_text(json.dumps(model,ensure_ascii=False,allow_nan=False,indent=2)+'\n')
