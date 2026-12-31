"""Menu Tact (2c23:03c0, 2c23:09aa) in Unicorn against the rules of docs/PLAYER_COMMANDS.md: random states, about 20 s. Last line: number of differences."""
import sys,random,struct,collections
from pathlib import Path
R=str(Path(__file__).resolve().parents[1])
sys.path[:0]=[R+'/tests',R+'/scripts']
import test_battle_sim as t, test_supply_model as ts, order_model as om, strategic_ai as ai, battle_sim as bs
from unicorn import UC_HOOK_CODE, x86_const as X
mc=t.Machine(t.DUMPS[0])
def lin(seg,off): return (mc.base+seg-0x1000)*16+off
RETF=[(0x2707,0x672),(0x2707,0x4d4),(0x2707,0x2e2),(0x2707,0x76c),(0x25c4,0x13d8),(0x25c4,0x1408),(0x25c4,0x64a),(0x412c,0xc),(0x1480,0xb9a),(0x1480,0x808),
      (0x1a8e,0x4c),(0x2389,0xe),(0x27c4,0x274),(0x1541,0x462)]
script={}; log=[]
calls=[]
def hook(mu,addr,size,user):
    name=user
    if len(calls)<10000: calls.append((hex(name[0]),hex(name[1])))
    ss=mu.reg_read(X.UC_X86_REG_SS)*16; ds=mu.reg_read(X.UC_X86_REG_DS)*16
    def setax(v): mu.reg_write(X.UC_X86_REG_AX,v&0xffff)
    if name==(0x27c4,0x274):
        if script['targets']:
            x,y=script['targets'].pop(0)
            mu.mem_write(ds+mu.reg_read(X.UC_X86_REG_BX),bytes([x])); mu.mem_write(ds+mu.reg_read(X.UC_X86_REG_AX),bytes([y])); setax(1)
        else: setax(0)
    elif name==(0x1541,0x462): setax(script['menu'].pop(0) if script['menu'] else 0xffff)
    elif name==(0x2707,0x726): setax(script['choice']); log.append('choice')
    elif name==(0x2707,0x76c): setax(script.get('yes',0))
    elif name==(0x2707,0x672): log.append(('say',mu.reg_read(X.UC_X86_REG_BX)))
    elif name==(0x412c,0xc): log.append(('msg',mu.reg_read(X.UC_X86_REG_AX))); setax(0x8000)
    else: setax(0)
hooks=[]
def run(seg,off,m,**regs):
    mc.mu.mem_write(mc.D,bytes(m))
    return mc.call(seg,off,**regs)
def install():
    for s,o in RETF:
        mc.mu.mem_write(lin(s,o),b'\xcb'); mc.mu.hook_add(UC_HOOK_CODE,hook,(s,o),lin(s,o),lin(s,o))
    mc.mu.mem_write(lin(0x2707,0x726),b'\xca\x02\x00'); mc.mu.hook_add(UC_HOOK_CODE,hook,(0x2707,0x726),lin(0x2707,0x726),lin(0x2707,0x726))
LIST={0:(0,1,2,3,7,8,12,13),1:(0,4,6,7,8,12,13),2:(0,8,10,12,13),3:(0,8,12,13)}
stats=collections.Counter(); bad=[]
installed=False
for seed in range(6000):
    m,r=ts.situation(mc,seed)   # reset() reloads the image
    install() if not installed else None
    if installed:
        for s,o in RETF: mc.mu.mem_write(lin(s,o),b'\xcb')
        mc.mu.mem_write(lin(0x2707,0x726),b'\xca\x02\x00')
    installed=True
    a=om.Orders(m); side=r.randrange(2); m[0x62]=side
    for g in range(8): m[0x784+17*g]=m[0x784+17*g]&0xF0|4|(2 if g%4==0 else 0)
    live=[d for _,d in a.divisions()]
    for d in live:
        m[d+0x15]=m[d+0x15]&0xDC|(a.number(d)%8==0)|r.choice((2,2,2,0))|r.choice((0,0x20))|4
    towns=[c for c in ai.CITIES if m[c]]
    for c in towns: m[c+0x43]=m[c+0x43]&0xDF|r.choice((0,0x20))
    army=r.randrange(4); idx=r.randrange(8); div=0x14FC+22*(32*side+8*army+idx)
    if not (m[div+0x15]&4) or m[div+2]>39: stats['dead']+=1; continue
    whole=r.random()<0.25
    if whole: idx=next((i for i in range(8) if m[div-22*idx+22*i+0x15]&1),None); div=0x14FC+22*(32*side+8*army+idx)
    base=0x14FC+22*(32*side+8*army)
    for i in range(8): struct.pack_into('<H',m,0xCFC6+2*i,base+22*i)
    lst=3 if whole else 1 if idx==6 else 2 if idx==7 else 0
    item=r.randrange(len(LIST[lst])); kind=LIST[lst][item]
    # target
    p=r.random()
    if p<0.35 and towns:
        c=r.choice(towns); x,y=a.town(c); m[0x20B6+x+40*y]=m[0x20B6+x+40*y]&0xF0|1
    elif p<0.75:
        o=r.choice(live); x,y=m[o+2],m[o+3]
    else: x,y=r.randrange(40),r.randrange(40)
    if x>39 or y>39: stats['dead']+=1; continue
    if kind in (4,6,7) and r.random()<0.6: 
        cell=0x20B6+x+40*y
        if not a.city_at(x,y): m[cell]=m[cell]&0x30|{4:r.choice((2,3,5,10,0,4)),6:5,7:10}[kind]|r.choice((0,0,0x40,0x80))
    for q in a.chain(div):
        if r.random()<0.3: m[q+2]=r.choice([k for k in range(0x9E) if m[0x3336+13*k]==6])
    a.put(0x6C,div); m[0x6A]=idx; m[0x66]=army; m[0x2f8a:0x2f8c]=struct.pack('<H',int(whole))
    m[0xE2F4]=army if whole else idx
    choice=r.choice((1,2,0xffff))
    before=bytes(m)
    run(0x245c,0xfc4,m,BX=div) if False else None
    linked=bool(run(0x245c,0xfc4,m,BX=div))
    mc.mu.mem_write(mc.D,before)
    if not linked: stats['nolink']+=1; continue
    script.clear(); script.update(menu=[item+1],targets=[(x,y)] if not (whole and kind==13) else [],choice=choice); log.clear()
    if whole and kind==13: x,y=m[div+2],m[div+3]
    mc.mu.mem_write(mc.D,before)
    if whole and kind==13:
        g0=om.Orders(bytearray(before)); c0=g0.city_at(x,y)
        if c0 and g0.owner(c0)!=side: stats['wholerest_on_enemy_city']+=1; continue
    path=r.choice(('tact','map')) if not whole else 'tact'
    calls.clear()
    try:
        if path=='tact': mc.call(0x2c23,0x3c0,AX=army)
        else: mc.call(0x2c23,0x9aa,BX=div,AX=0)
    except RuntimeError as e:
        print('seed',seed,whole,path,idx,kind,(x,y),collections.Counter(calls),calls[-10:],hex(mc.mu.reg_read(X.UC_X86_REG_CS)),hex(mc.mu.reg_read(X.UC_X86_REG_IP)),hex(mc.base)); raise SystemExit(1)
    got=mc.data()
    # ---- the rules as written in the document ----
    g=om.Orders(bytearray(before))
    city=g.city_at(x,y); cown=g.owner(city) if city else None
    other=g.division_at(x,y)
    if other and not (before[other+0x15]&4): other=0
    oside=None
    if other:
        if other==div and kind!=10: other=0
    if other:
        oside=g.number(other)//32
        if oside!=side:
            if not (before[other+0x15]&0x20 or any(before[q+12]&2 for q in g.chain(other))): other=0
        else:
            mc.mu.mem_write(mc.D,before)
            if not mc.call(0x245c,0xfc4,BX=other): other=0
    if not other: oside=None
    terr=before[0x20B6+x+40*y]&15
    res=None
    if kind==0: res=(0,None) if terr else None
    elif kind==1: res=(1,None) if cown==1-side else None
    elif kind==2: res=(2,other) if oside==1-side else None
    elif kind in (3,13): res=(kind,None) if cown!=1-side else None
    elif kind==4:
        if before[0x20B6+x+40*y]&(0x80 if side else 0x40): res=(5,None)
        else: res=(4,None) if terr not in (0,1,5,10) else None
    elif kind==6: res=(6,None) if terr==5 else None
    elif kind==7: res=(7,None) if terr==10 else None
    elif kind in (8,10):
        cok=cown==side; dok=oside==side
        if kind==10 and not any(before[0x3336+13*before[q+2]]==6 and g.w(q+3) for q in g.chain(div)): res='norepair'
        elif cok and dok: res={1:(kind,None),2:(kind+1,other)}.get(choice)
        elif cok: res=(kind,None)
        elif dok: res=(kind+1,other)
    elif kind==12: res=(12,other) if oside==side else None
    if res=='norepair': res=None
    exp={}
    if res:
        k,ptr=res
        targets=[div] if not whole else [base+22*i for i in range(8)]
        for d in targets:
            if whole:
                if not before[d+0x15]&4: continue
                mc.mu.mem_write(mc.D,before)
                if not mc.call(0x245c,0xfc4,BX=d): continue
                if k in (9,12) and (before[d+2],before[d+3])==(x,y): continue
            if ptr: t2=struct.pack('<H',ptr)
            else: t2=bytes((before[d+2],before[d+3])) if (whole and k==13) else bytes((x,y))
            exp[d]=t2+bytes((k,0xFF))
    err=[]
    for i in range(64):
        d=0x14FC+22*i
        want=exp.get(d)
        if want:
            if got[d+0xC:d+0x10]!=want or got[d+0x12:d+0x14]!=b'\xff\xff' or got[d+4]!=0xFF or got[d+0x14]!=0: err.append(('order',i,got[d+0xC:d+0x14].hex(),want.hex()))
        elif got[d:d+22]!=before[d:d+22]: err.append(('unexpected',i,before[d:d+22].hex(),got[d:d+22].hex()))
    if got[0x58:0x5A]!=before[0x58:0x5A]: err.append('hours')
    for d in exp:
        mm2=bytearray(got); struct.pack_into('<H',mm2,0x6C,d)
        v=om.Orders(mm2)
        if not v.valid(d): err.append(('invalid',d,got[d+0xE]))
    stats['cases']+=1; stats['accept' if res else 'refuse']+=1; stats['whole' if whole else path]+=1
    if res: stats['kind%d'%res[0]]+=1
    if err: bad.append((seed,whole,path,idx,kind,(x,y),terr,cown,oside,choice,err[:3]))
print(sorted(stats.items())); print(len(bad)); 
for b_ in bad[:12]: print(b_)
