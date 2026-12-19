# makes the code-built sample models: one merged mesh with vertex colors
import json,struct,math,sys
def box(c,s):
    x,y,z=c; a,b,d=s[0]/2,s[1]/2,s[2]/2; P=[];N=[];I=[]
    for n,u,v in[((1,0,0),(0,1,0),(0,0,1)),((-1,0,0),(0,0,1),(0,1,0)),((0,1,0),(0,0,1),(1,0,0)),((0,-1,0),(1,0,0),(0,0,1)),((0,0,1),(1,0,0),(0,1,0)),((0,0,-1),(0,1,0),(1,0,0))]:
        k=len(P)
        for su,sv in((-1,-1),(1,-1),(1,1),(-1,1)):
            p=[n[i]+su*u[i]+sv*v[i] for i in range(3)]; P.append((x+p[0]*a,y+p[1]*b,z+p[2]*d)); N.append(n)
        I+= [k,k+1,k+2,k,k+2,k+3]
    return P,N,I
def cylx(c,r,w,seg=28):  # axle along x
    x,y,z=c;P=[];N=[];I=[]
    for s in(-1,1):
        k=len(P)
        for i in range(seg):
            t=2*math.pi*i/seg; n=(0,math.cos(t),math.sin(t)); P.append((x+s*w/2,y+r*n[1],z+r*n[2])); N.append(n)
        k2=len(P); P.append((x+s*w/2,y,z)); N.append((s,0,0))
        for i in range(seg):
            t=2*math.pi*i/seg; P.append((x+s*w/2,y+r*math.cos(t),z+r*math.sin(t))); N.append((s,0,0))
        for i in range(seg):
            j=(i+1)%seg; I+= [k2,k2+1+(i if s>0 else j),k2+1+(j if s>0 else i)]
    h=seg+1+seg
    for i in range(seg):
        j=(i+1)%seg; I+= [i,h+i,h+j,i,h+j,j]
    return P,N,I
def glb(parts,dst):
    P=[];N=[];C=[];I=[]
    for (p,n,i),col in parts:
        o=len(P);P+=p;N+=n;C+=[col]*len(p);I+=[o+k for k in i]
    # fix winding so faces point along their normals
    for t in range(0,len(I),3):
        a,b,c=(P[I[t+k]] for k in range(3)); u=[b[k]-a[k] for k in range(3)]; v=[c[k]-a[k] for k in range(3)]
        f=(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]); n=[sum(N[I[t+k]][m] for k in range(3)) for m in range(3)]
        if sum(f[m]*n[m] for m in range(3))<0: I[t+1],I[t+2]=I[t+2],I[t+1]
    bp=b''.join(struct.pack('<3f',*p) for p in P); bn=b''.join(struct.pack('<3f',*n) for n in N); bc=b''.join(struct.pack('<4f',*c,1) for c in C); bi=struct.pack('<%dH'%len(I),*I); bi+=b'\0'*((4-len(bi)%4)%4)
    off=[0,len(bp),len(bp)+len(bn),len(bp)+len(bn)+len(bc)]; bin_=bp+bn+bc+bi
    G={'asset':{'version':'2.0','generator':'claudimator sample'},'scene':0,'scenes':[{'nodes':[0]}],'nodes':[{'name':'model','mesh':0}],
     'meshes':[{'primitives':[{'attributes':{'POSITION':0,'NORMAL':1,'COLOR_0':2},'indices':3,'material':0}]}],
     'materials':[{'pbrMetallicRoughness':{'metallicFactor':0.1,'roughnessFactor':0.8}}],
     'accessors':[{'bufferView':0,'componentType':5126,'count':len(P),'type':'VEC3','min':[min(p[k] for p in P) for k in range(3)],'max':[max(p[k] for p in P) for k in range(3)]},
      {'bufferView':1,'componentType':5126,'count':len(P),'type':'VEC3'},{'bufferView':2,'componentType':5126,'count':len(P),'type':'VEC4'},{'bufferView':3,'componentType':5123,'count':len(I),'type':'SCALAR'}],
     'bufferViews':[{'buffer':0,'byteOffset':off[0],'byteLength':len(bp),'target':34962},{'buffer':0,'byteOffset':off[1],'byteLength':len(bn),'target':34962},{'buffer':0,'byteOffset':off[2],'byteLength':len(bc),'target':34962},{'buffer':0,'byteOffset':off[3],'byteLength':len(I)*2,'target':34963}],
     'buffers':[{'byteLength':len(bin_)}]}
    js=json.dumps(G,separators=(',',':')).encode(); js+=b' '*((4-len(js)%4)%4)
    open(dst,'wb').write(b'glTF'+struct.pack('<II',2,28+len(js)+len(bin_))+struct.pack('<I',len(js))+b'JSON'+js+struct.pack('<I',len(bin_))+b'BIN\0'+bin_)
out=sys.argv[1]
org=(0.85,0.42,0.12);dk=(0.16,0.17,0.2);gr=(0.55,0.58,0.62);yl=(0.95,0.78,0.2)
cart=[(box((0,0.5,0),(0.8,0.34,1.5)),org),(box((0,0.82,0.4),(0.66,0.3,0.5)),gr),(box((0,0.72,-0.35),(0.7,0.1,0.7)),dk),(box((0,0.95,0.66),(0.3,0.08,0.04)),yl)]
for sx in(-1,1):
    for z in(0.5,-0.5):
        cart.append((cylx((sx*0.48,0.22,z),0.22,0.14),dk)); cart.append((cylx((sx*0.49,0.22,z),0.07,0.14),gr))  # tyre, hub
        cart.append((box((sx*0.553,0.22,z),(0.01,0.34,0.05)),yl)); cart.append((box((sx*0.553,0.22,z),(0.01,0.05,0.34)),yl))  # spokes, so the turning shows
glb(cart,out+'/cart.glb')
grn=(0.3,0.5,0.32);lt=(0.62,0.72,0.4)
bug=[(box((0,0.34,0),(0.5,0.2,1.1)),grn),(box((0,0.36,0.68),(0.34,0.18,0.28)),lt)]
for sx in(-1,1):
    for z in(0.4,0,-0.4):
        bug.append((box((sx*0.42,0.36,z),(0.36,0.07,0.08)),lt)); bug.append((box((sx*0.6,0.18,z),(0.07,0.36,0.08)),lt))
glb(bug,out+'/six-legs.glb')
# a bird with its wings spread: body, head, beak, tail, and two flat wings that taper to the tips
sky=(0.25,0.45,0.75);wh=(0.92,0.92,0.95);bk=(0.95,0.65,0.15)
bird=[(box((0,0.5,0),(0.26,0.24,0.7)),sky),(box((0,0.6,0.42),(0.2,0.2,0.2)),sky),(box((0,0.58,0.57),(0.06,0.05,0.1)),bk),(box((0,0.52,-0.45),(0.3,0.04,0.25)),wh)]
for sx in(-1,1):
    bird.append((box((sx*0.33,0.55,0.03),(0.4,0.03,0.36)),wh)); bird.append((box((sx*0.7,0.55,0.0),(0.34,0.03,0.26)),wh)); bird.append((box((sx*0.97,0.55,-0.03),(0.2,0.03,0.16)),sky))
glb(bird,out+'/bird.glb')

