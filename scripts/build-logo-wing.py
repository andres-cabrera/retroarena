# Ala propia para el logo TITAN HORDE: plumas en punta como las Wings of Paladin del juego (azul noche a violeta,
# Uso: python3 scripts/build-logo-wing.py 60 public/assets/icons/logo-wing-gold.png gold (y para la derecha: ... logo-wing-red.png red right)
# v0.34: python3 scripts/build-logo-wing.py 42 public/assets/icons/logo-wing-navy.png navy left raised (y ... logo-wing-crimson.png crimson right raised)
# Sale una tira de 36 cuadros en fila (el aleteo de 2 s, 18 cuadros por segundo): se mueve igual que las Wings of Paladin
# del juego (wingSprite en retro-arena.js): el ala gira desde el hombro sin(fase)*0.09, las plumas cercanas al hombro se
# abren y cierran más que la punta y el borde late entre dos tonos. Andres: a 12 cuadros por segundo se veía poco fluido
# y con el giro suave del CSS demasiado fluido; 18 queda en el medio, con un poco del salto del pixel art.
# borde de bronce), pero estirada hacia el costado en vez de en diagonal. Sale el ala izquierda (apunta a la izquierda);
# la derecha sale con el argumento right, ya apuntando a la derecha.
import math, sys
from PIL import Image
# Paletas: gold = el dorado de TITAN (ala izquierda), red = el rojo de HORDE (ala derecha), night = la de las Wings of Paladin
PALETTES = {
    'night': dict(FILL=[(22,20,48),(32,30,70),(44,40,96),(58,52,124),(76,66,150)], EDGE=(226,150,72), OUTLINE=(8,6,16), GAP=(10,8,22), BONED=(14,10,22), BONE=(170,102,46)),
    'gold': dict(FILL=[(96,48,10),(138,78,16),(182,114,26),(222,156,44),(255,196,77)], EDGE=(255,236,160), OUTLINE=(42,12,6), GAP=(70,30,8), BONED=(58,18,6), BONE=(255,224,130)),
    'red': dict(FILL=[(74,10,12),(112,18,20),(152,30,28),(196,48,40),(232,67,58)], EDGE=(255,166,130), OUTLINE=(30,4,6), GAP=(52,6,8), BONED=(40,6,8), BONE=(255,176,146)),
    # v0.34 (Andres, logo nuevo): alas levantadas de plumas oscuras con los filos finos y claros. Izquierda azul noche
    # con filos dorados (como las del Paladín), derecha carmesí oscuro con filos blancos (como las de la armadura clásica)
    'navy': dict(FILL=[(16,14,44),(22,20,58),(30,26,74),(38,32,90),(48,38,108)], EDGE=(246,196,84), OUTLINE=(206,150,52), GAP=(222,166,62), BONED=(10,8,26), BONE=(255,214,110), LINES=True),
    'crimson': dict(FILL=[(40,4,12),(56,8,18),(72,10,22),(90,14,28),(108,18,34)], EDGE=(255,236,236), OUTLINE=(214,184,190), GAP=(232,206,210), BONED=(26,2,8), BONE=(255,244,244), LINES=True),
}
LINES=False
globals().update(PALETTES[sys.argv[3] if len(sys.argv) > 3 else 'night'])
RAISED = len(sys.argv) > 5 and sys.argv[5] == 'raised'  # v0.34: el ala levantada hacia arriba y afuera, como en la referencia de Andres
L=float(sys.argv[1]) if len(sys.argv)>1 else 60
def curve(p0,p1,p2,out):
    for i in range(11):
        t=i/10;u=1-t
        out.append((u*u*p0[0]+2*u*t*p1[0]+t*t*p2[0],u*u*p0[1]+2*u*t*p1[1]+t*t*p2[1]))
STEPS=36
ROTATE=True  # True: el giro va dibujado en los cuadros (como en el juego); False: lo haría el CSS, suave
def dim(c,k=0.78): return tuple(int(v*k) for v in c)
def frame(step):
  phase=step/STEPS*math.pi*2
  flap=math.sin(phase)*0.09
  bright=math.sin(phase*2)>0
  rot=flap if ROTATE else 0
  cs,sn=math.cos(-rot),math.sin(-rot)
  T=lambda p:(p[0]*cs-p[1]*sn,p[0]*sn+p[1]*cs)
  feathers=[]
  wx,wy=(L*0.42,-L*0.62) if RAISED else (L*0.6,-L*0.3)   # muñeca: lejos hacia el costado y apenas más arriba que el hombro (levantada: arriba)
  N=9
  for i in range(N):
      k=i/(N-1)
      rx,ry=wx*(0.05+0.95*k),wy*(0.05+0.95*k)
      ang=(0.55-k*1.45 if RAISED else 1.35-k*1.4)+flap*(1-k)   # de caída suave (cerca del cuerpo) a casi horizontal (la punta); las de adentro se abren más
      # levantada: de hacia afuera y apenas abajo (cerca del cuerpo) a hacia arriba (la punta)
      ln=L*(0.38+0.62*k)*(0.9 if i%2 else 1)
      if i==N-1: ln*=1.08
      half=max(ln*(0.13 if RAISED else 0.12),1.6)
      ca,sa=math.cos(ang),math.sin(ang)
      pts=[]
      curve((rx-sa*half,ry+ca*half),(rx+ca*ln*0.55-sa*half*1.4,ry+sa*ln*0.55+ca*half*1.4),(rx+ca*ln,ry+sa*ln),pts)
      curve((rx+ca*ln,ry+sa*ln),(rx+ca*ln*0.5+sa*half*0.6,ry+sa*ln*0.5-ca*half*0.6),(rx+sa*half,ry-ca*half),pts)
      feathers.append(dict(pts=[T(q) for q in pts],root=T((rx,ry)),tip=T((rx+ca*ln,ry+sa*ln)),order=i))
  bone=[T(b) for b in ((0,0),(wx,wy),(wx+math.cos(-0.35)*L*0.22,wy+math.sin(-0.35)*L*0.22))]
  feathers.sort(key=lambda f:-f['order'])
  return feathers,bone,bright
def inside(pts,x,y):
    hit=False;j=len(pts)-1
    for i in range(len(pts)):
        xi,yi=pts[i];xj,yj=pts[j]
        if (yi>y)!=(yj>y) and x<(xj-xi)*(y-yi)/(yj-yi)+xi: hit=not hit
        j=i
    return hit
frames=[frame(s) for s in range(STEPS)]
# el mismo recuadro para todos los cuadros, así el hombro no se mueve de lugar
xs=[p[0] for fe,bo,_ in frames for f in fe for p in f['pts']]+[b[0] for fe,bo,_ in frames for b in bo]
ys=[p[1] for fe,bo,_ in frames for f in fe for p in f['pts']]+[b[1] for fe,bo,_ in frames for b in bo]
ox=math.floor(min(xs))-2; oy=math.floor(min(ys))-2; w=math.ceil(max(xs))-ox+3; h=math.ceil(max(ys))-oy+3
def render(feathers,bone,bright):
    edge=EDGE if bright else dim(EDGE); bonec=BONE if bright else dim(BONE)
    label=[[-1]*w for _ in range(h)]
    for py in range(h):
        for px in range(w):
            x,y=px+ox+0.5,py+oy+0.5
            for fi in range(len(feathers)-1,-1,-1):
                if inside(feathers[fi]['pts'],x,y): label[py][px]=fi;break
    img=Image.new('RGBA',(w,h),(0,0,0,0)); P=img.load()
    for py in range(h):
        for px in range(w):
            f=label[py][px]
            if f<0: continue
            n=[label[py+dy][px+dx] if 0<=px+dx<w and 0<=py+dy<h else -1 for dx,dy in ((1,0),(-1,0),(0,1),(0,-1))]
            if n[3]==-1: P[px,py]=edge+(255,);continue
            if -1 in n: P[px,py]=OUTLINE+(255,);continue
            if any(m!=f for m in n): P[px,py]=GAP+(255,);continue
            r,t=feathers[f]['root'],feathers[f]['tip'];vx,vy=t[0]-r[0],t[1]-r[1]
            al=((px+ox+0.5-r[0])*vx+(py+oy+0.5-r[1])*vy)/(vx*vx+vy*vy)
            P[px,py]=FILL[max(0,min(len(FILL)-1,int(al*len(FILL))))]+(255,)
    def line(a,b,fn):
        st=max(1,math.ceil(max(abs(b[0]-a[0]),abs(b[1]-a[1]))))
        for i in range(st+1): fn(math.floor(a[0]+(b[0]-a[0])*i/st)-ox,math.floor(a[1]+(b[1]-a[1])*i/st)-oy)
    def put(x,y,c):
        if 0<=x<w and 0<=y<h: P[x,y]=c+(255,)
    for p,q in ((bone[0],bone[1]),(bone[1],bone[2])):
        line(p,q,lambda x,y:(put(x,y,BONED),put(x+1,y,BONED),put(x,y+1,BONED)))
    for p,q in ((bone[0],bone[1]),(bone[1],bone[2])):
        line(p,q,lambda x,y:put(x,y,bonec))
    img=img.transpose(Image.FLIP_LEFT_RIGHT)  # apunta a la izquierda; el hombro queda a la derecha
    if len(sys.argv) > 4 and sys.argv[4] == 'right': img=img.transpose(Image.FLIP_LEFT_RIGHT)  # ala derecha: apunta a la derecha
    return img
sheet=Image.new('RGBA',(w*STEPS,h),(0,0,0,0))
for i,fr in enumerate(frames): sheet.paste(render(*fr),(i*w,0))
print('frame',w,h,'frames',STEPS,'shoulder_x',-ox,'of',w,'(antes de espejar)','shoulder_y',-oy)
sheet.save(sys.argv[2] if len(sys.argv)>2 else 'public/assets/icons/logo-wing.png', optimize=True)
