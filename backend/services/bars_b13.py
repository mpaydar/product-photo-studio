"""Barcode finder B12. Candidates: places where all edges run one way, at any angle. Proof, on the straightened piece:
every row across the bars looks the same (print doesn't), many bars, uneven widths (fins, vents and contacts are even).
Returns [(centre x, centre y, length across the bars, height along them, angle in degrees)], sure and unsure."""
import re,cv2,numpy as np
EDGES,UNEVEN=22,.42
DEBUG=None
def candidates(g):
    x,y=cv2.Sobel(g,cv2.CV_32F,1,0),cv2.Sobel(g,cv2.CV_32F,0,1)
    for win in (11,21,37):
        a,b,c=(cv2.boxFilter(v,-1,(win,win)) for v in (x*x,y*y,x*y)); e=a+b; coh=np.sqrt((a-b)**2+4*c*c)/(e+1e-3); th=.5*np.arctan2(2*c,a-b); th=np.where(th<-np.pi/4,th+np.pi,th)
        s=x*np.cos(th)+y*np.sin(th); p,n=cv2.boxFilter(np.maximum(s,0),-1,(win,win)),cv2.boxFilter(np.maximum(-s,0),-1,(win,win))  # both ways: not one edge
        m=((coh>.75)&(e>2500)&(np.minimum(p,n)>.45*np.maximum(p,n))).astype(np.uint8); k=win//2|1; m=cv2.morphologyEx(m,cv2.MORPH_CLOSE,np.ones((k,k),np.uint8)); m=cv2.morphologyEx(m,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
        n_,lab,st,_=cv2.connectedComponentsWithStats(m)
        for i in range(1,n_):
            if st[i,4]<150 or max(st[i,2:4])<30: continue
            X,Y,W,H=st[i,:4]; k=lab[Y:Y+H,X:X+W]==i; A,B,C=(v[Y:Y+H,X:X+W][k].sum() for v in (a,b,c)); t_=.5*np.arctan2(2*C,A-B)
            ys,xs=np.nonzero(k); u=np.array([np.cos(t_),np.sin(t_)]); v=np.array([-u[1],u[0]]); P=np.c_[xs+X,ys+Y]; pu,pv=P@u,P@v; lo,hi=np.percentile(pu,[1,99]); t,d=np.percentile(pv,[3,97])
            if hi-lo>=30 and d-t>=4: yield t_,lo-.15*(hi-lo)-8,hi+.15*(hi-lo)+8,t,d
def straight(g,th,lo,hi,t,d):
    u=np.array([np.cos(th),np.sin(th)]); v=np.array([-u[1],u[0]]); o=lo*u+t*v
    return cv2.warpAffine(g,np.float32([[u[0],v[0],o[0]],[u[1],v[1],o[1]]]),(int(hi-lo),max(1,int(d-t))),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE)
def norm(p): p=p-cv2.blur(p,(61,1)); return (p-p.mean(1,keepdims=True))/(p.std(1,keepdims=True)+4)
def edges_of(p):
    """Where the average row crosses from bar to gap, to part of a pixel; the part with the bars; its unevenness."""
    w=25; q=np.pad(p,w,mode='edge'); W=np.lib.stride_tricks.sliding_window_view(q,2*w+1); hi,lo=W.max(1),W.min(1); s=p-(hi+lo)/2; s[(hi-lo)<.3*(np.percentile(p,97)-np.percentile(p,3))]=1
    z=np.nonzero(np.sign(s[1:])*np.sign(s[:-1])<0)[0]
    if len(z)<8: return np.array([]),0.
    e=z+np.abs(s[z])/(np.abs(s[z])+np.abs(s[z+1])+1e-9); d=np.diff(e); md=np.median(d); G=np.split(e,np.nonzero(d>max(5.5*md,8))[0]+1); i=max(range(len(G)),key=lambda j:len(G[j])); a=b=i
    while a>0 and len(G[a-1])>=3 and G[a][0]-G[a-1][-1]<16*md: a-=1  # more bars; one or two edges are the label's border
    while b<len(G)-1 and len(G[b+1])>=3 and G[b+1][0]-G[b][-1]<16*md: b+=1
    e=np.concatenate(G[a:b+1]); d=np.diff(e)
    sp=lambda k:float(np.mean(np.abs(k[1:]-k[:-1]))/k.mean()) if len(k)>2 else 0.
    return e,(sp(d[::2])+sp(d[1::2]))/2
def alike(A,core,slip=3):
    """How much each row is like the core row; best over a small sideways slip (labels seen at an angle)."""
    n=A.shape[1]; best=np.full(len(A),-1.)
    for s in range(-slip,slip+1): a=core[...,max(0,s):n+min(0,s)]; b=A[:,max(0,-s):n+min(0,-s)]; a=a-a.mean(-1,keepdims=True); b=b-b.mean(1,keepdims=True); best=np.maximum(best,(a*b).mean(1)/(np.sqrt((a*a).mean(-1))*np.sqrt((b*b).mean(1))+3))
    return best
def two_tone(core,e):
    """How well one dark and one light tone, with the found edges and some blur, rebuild the average row: the worst quarter
    of it, and the contrast in grey levels. Print is close to 1; wood, cloth and ribs aren't."""
    x0,x1=max(0,int(e[0])-3),min(len(core),int(e[-1])+5); p=core[x0:x1]; f=np.arange(x0,x1,.25); q=(np.searchsorted(e,f)%2).astype(np.float32); best=0.; n=4 if len(e)>=40 else 3
    for s in (.5,.8,1.2,1.7,2.4):
        w=cv2.GaussianBlur(q[None],(0,0),s*4)[0].reshape(-1,4).mean(1)[:len(p)]; r=[abs(np.corrcoef(a,b)[0,1]) if a.std()>1 and b.std()>.02 else 0. for a,b in zip(np.array_split(p[:len(w)],n),np.array_split(w,n))]; best=max(best,min(r))
    return float(best),float(np.percentile(p,90)-np.percentile(p,10))
def ends_together(p,core,e,a,b,cut0,cut1):
    """Share of the code's parts whose bars stop sharply, on one straight line, at both ends (0..1). cut0, cut1: that
    end lies at the photo's edge and can't be seen."""
    if cut0 and cut1: return 0.
    H=b-a; n=5 if len(e)>=45 else 4 if len(e)>=28 else 3; good=[]
    P=[]
    for q in np.array_split(e,n):
        x0,x1=max(0,int(q[0])-2),min(p.shape[1],int(q[-1])+3); k=core[x0:x1]-core[x0:x1].mean(); r=p[:,x0:x1]; g=(r-r.mean(1,keepdims=True))@k/((k*k).sum()+1e-6); full=np.median(g[a+H//4:max(b-H//4,a+H//4+1)]); g=g/(full+1e-6); mid=(a+b)//2; o=[(q[0]+q[-1])/2]
        for step in (-1,1):
            i=mid; hi=None; half=None; low=None
            while 0<=i<len(g):
                if hi is None and g[i]<.75: hi=i
                if half is None and g[i]<.5: half=i
                if g[i]<.3: low=i; break
                if hi is not None and g[i]>.85: hi=half=None
                i+=step
            o+=[half,abs(low-hi)] if low is not None and hi is not None and half is not None else [None,999]
        P.append(o)
    ok=np.ones(n,bool)
    for j,cut in ((1,cut0),(3,cut1)):
        if cut: continue
        i=[k for k,o in enumerate(P) if o[j] is not None]
        if len(i)<max(2,n-1): return 0.
        x=np.array([P[k][0] for k in i]); y=np.array([P[k][j] for k in i],float); m=[(y[v]-y[u])/(x[v]-x[u]) for u in range(len(x)) for v in range(u+1,len(x))]; m=np.median(m); c=np.median(y-m*x)
        for k,o in enumerate(P): ok[k]&=o[j] is not None and abs(o[j]-m*o[0]-c)<=max(2.5,.07*H) and o[j+1]<=max(5,.13*H) and abs(m)<.15
    return float(ok.mean())
def runs(c,least,n):
    o=[]; i=0
    while i<n:
        if c[i]<least: i+=1; continue
        j=i
        while j<n and c[j]>=least: j+=1
        o.append((i,j)); i=j
    return o
def stretch(p,least=.62):
    """The stretch of rows that look the same and hold the most edges: (first, last+1, core row, edges, unevenness, sameness)."""
    best=None; k=3; near=alike(p[:-k],p[k:],1)
    for i,j in runs(near,.75,len(near)):
        j+=k; H=j-i
        if H<8: continue
        seen=np.zeros(len(p),bool)
        for q in range(i+3,j-3,max(3,H//10)):
            if seen[q]: continue
            core=np.median(p[max(0,q-2):q+3],0); e,un=edges_of(core)
            if len(e)<16: continue
            x0,x1=max(0,int(e[0])-5),min(p.shape[1],int(e[-1])+6); c=alike(p[:,x0:x1],core[x0:x1]); a,b=q,q
            while a>0 and c[a-1]>least: a-=1
            while b<len(c)-1 and c[b+1]>least: b+=1
            b+=1; seen[a:b]=True
            if b-a<8: continue
            core=np.median(p[a+(b-a)//5:max(b-(b-a)//5,a+(b-a)//5+1)],0); e,un=edges_of(core)
            if len(e)<16: continue
            x0,x1=max(0,int(e[0])-5),min(p.shape[1],int(e[-1])+6); c=alike(p[:,x0:x1],core[x0:x1]); m=(b-a)//8; same=float(np.percentile(c[a+m:b-m],10)); score=(b-a)*len(e)*max(0,same)**2
            if best is None or score>best[0]: best=(score,a,b,core,e,un,same,c)
    return best
def find_bars(rgb):
    g=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY).astype(np.float32) if rgb.ndim==3 else rgb.astype(np.float32); sure,maybe,done=[],[],[]
    for th,lo,hi,t,d in sorted(candidates(g),key=lambda r:-(r[2]-r[1])*(r[4]-r[3])):
        u=np.array([np.cos(th),np.sin(th)]); v=np.array([-u[1],u[0]]); c0=(lo+hi)/2*u+(t+d)/2*v; me=(float(c0[0]),float(c0[1]),float(hi-lo)*.7,float(d-t),float(np.degrees(th)))
        if any(inside(me,o) for o in done): continue
        ext=min(250,max(16,.8*(d-t))); t0,d0=t-ext,d+ext; got=None
        for turn in range(4):  # look, grow sideways to the empty margin, look again
            p=cv2.blur(straight(g,th,lo,hi,t0,d0),(1,3)); r=stretch(p)
            if r is None: break
            got=(lo,t0,r,p); e,H=r[4],r[2]-r[1]; L=e[-1]-e[0]; room=max(25,.12*L); left,right=e[0]<room,p.shape[1]-e[-1]<room
            if not(left or right) or L>2300: break
            t0,d0=t0+r[1]-max(14,.5*H),t0+r[2]+max(14,.5*H); lo,hi=lo-(left*(.5*L+40)),hi+(right*(.5*L+40))
        if got is None: continue
        lo,t0,(_,a,b,core,e,un,same,c),p=got; n=len(e); L=e[-1]-e[0]; H=b-a
        if DEBUG is not None: DEBUG.append(dict(L=round(L),H=H,same=round(same,2),edges=n,un=round(un,2),at=(round((lo+(e[0]+e[-1])/2)*np.cos(th)-(t0+(a+b)/2)*np.sin(th)),round((lo+(e[0]+e[-1])/2)*np.sin(th)+(t0+(a+b)/2)*np.cos(th)))))
        tall=H/(L/n)  # bars are tall for their spacing, letters aren't
        if DEBUG is not None: DEBUG[-1]['tall']=round(tall,1)
        fit,con=two_tone(core,e)
        out_=lambda y:(lambda w:not(3<=w[0]<g.shape[1]-3 and 3<=w[1]<g.shape[0]-3))((lo+(e[0]+e[-1])/2)*u+(t0+y)*v)
        stop=0. if same<.8 else ends_together(p,core,e,a,b,out_(a-4),out_(b+4))
        if DEBUG is not None: DEBUG[-1].update(stop=round(stop,2),fit=round(fit,3),con=round(con))
        cover=n>=EDGES and un>=UNEVEN and ((same>=.9 and tall>=2.3) or (same>=.8 and tall>=3.3)); offer=same>=.9 and un>=.38 and tall>=3
        cover,offer=cover and stop>=.6 and fit>=.68 and con>=40,(cover or offer) and stop>=.4 and fit>=.68 and con>=40
        if not cover and not offer: continue
        while a>0 and c[a-1]>.5: a-=1
        while b<len(c) and c[b]>.5: b+=1
        m=max(6.,.13*(b-a)); w=max(6.,4*L/n); r=(th,lo+e[0]-w,lo+e[-1]+w,t0+a-m,t0+b+m)
        if cover: sure.append(r); q=(r[1]+r[2])/2*u+(r[3]+r[4])/2*v; done.append((float(q[0]),float(q[1]),float(r[2]-r[1]),float(r[4]-r[3]),float(np.degrees(th))))
        else: maybe.append(r)
    out=[]
    for q in (sure,maybe):
        k=[]
        for th,lo,hi,t,d in sorted(q,key=lambda r:-(r[2]-r[1])*(r[4]-r[3])):
            u=np.array([np.cos(th),np.sin(th)]); v=np.array([-u[1],u[0]]); c=(lo+hi)/2*u+(t+d)/2*v; r=(float(c[0]),float(c[1]),float(hi-lo),float(d-t),float(np.degrees(th)))
            if not any(inside(r,o) for o in k+(out[0] if out else [])): k.append(r)
        out.append(k)
    return out
def corners(r): return cv2.boxPoints(((r[0],r[1]),(r[2],r[3]),r[4]))
def inside(r,o): return all(cv2.pointPolygonTest(corners((*o[:2],o[2]+6,o[3]+6,o[4])),tuple(map(float,p)),False)>=0 for p in corners(r))
def mask(rs,shape):
    m=np.zeros(shape,np.uint8); [cv2.fillConvexPoly(m,np.round(corners(r)).astype(np.int32),1) for r in rs]; return m>0
def is_print(r,lines,least=.8):
    P=cv2.boxPoints(((r[0],r[1]),(max(4,r[2]-2*min(12,.1*r[2])),max(4,.7*r[3])),r[4])).astype(np.float32); area=cv2.contourArea(P); got=0.
    for l in lines:
        t=re.sub(r'[^A-Za-z0-9]','',l['text'])
        if l['conf']<least or len(t)<4: continue
        q=np.float32(l['quad']) if l.get('quad') else np.float32([[l['box'][0],l['box'][1]],[l['box'][2],l['box'][1]],[l['box'][2],l['box'][3]],[l['box'][0],l['box'][3]]])
        k=cv2.convexHull(q); low=min(cv2.minAreaRect(k)[1]); a,_=cv2.intersectConvexConvex(k,cv2.convexHull(P))
        if low<3*min(r[2],r[3]): got+=a  # one line of text, not a huge box around everything
    return got/max(area,1)>=.5
def look(rgb,box):
    g=cv2.cvtColor(rgb,cv2.COLOR_RGB2GRAY).astype(np.float32); x0,y0,x1,y1=box; best=None
    w,h=x1-x0,y1-y0; th,lo,hi,t,d=(0.,x0,x1,y0,y1) if w>=h else (np.pi/2,y0,y1,-x1,-x0)
    m=.25*min(w,h)+4; p=straight(g,th,lo-m,hi+m,t-m,d+m); r=stretch(p)
    if r is None: return (0,0,0,0,0)
    _,a,b,core,e,un,same,c=r; return (round(same,2),len(e),round(un,2),round((b-a)/((e[-1]-e[0])/len(e)),1),round((b-a)/min(w,h),2))
def find(rgb,lines,old_boxes):
    """rgb: the photo (at most 1920 px). lines: the text reader's lines for it. old_boxes: what today's barcodes() finds.
    Returns (sure, unsure): cover the first, offer the second. Each is (centre x, centre y, length, height, angle in degrees)."""
    sure,maybe=find_bars(rgb); sure,maybe=[r for r in sure if not is_print(r,lines)],[r for r in maybe if not is_print(r,lines)]
    for x0,y0,x1,y1 in old_boxes:
        w,h=float(x1-x0),float(y1-y0); r=((x0+x1)/2,(y0+y1)/2,w,h,0.)
        if is_print(r if w>=h else (r[0],r[1],h,w,90.),lines): continue
        same,edges,uneven,*_=look(rgb,(x0,y0,x1,y1))
        if same<.9 or edges<18 or uneven<.42: continue  # print and even lines fail one of these
        if not(sure or maybe) or mask(sure+maybe,rgb.shape[:2])[y0:y1,x0:x1].mean()<.3: maybe.append(r)
    return sure,maybe
