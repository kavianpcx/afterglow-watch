"""Generate an original landscape frame for the synthetic playback QA fixture."""
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import math, random, sys
random.seed(915)
w,h=1120,630
im=Image.new("RGB",(w,h))
points=[(0,(22,16,34)),(.45,(101,37,56)),(.65,(199,77,64)),(.82,(87,37,49)),(1,(24,18,30))]
p=im.load()
for y in range(h):
 f=y/h
 for (lo,a),(hi,b) in zip(points,points[1:]):
  if lo<=f<=hi: break
 t=(f-lo)/(hi-lo)
 for x in range(w):
  fade=.67+.33*math.sin(math.pi*x/w)
  noise=random.gauss(0,1.35)
  p[x,y]=tuple(max(0,min(255,int((m+(n-m)*t)*fade+noise))) for m,n in zip(a,b))
glow=Image.new("RGBA",(w,h)); d=ImageDraw.Draw(glow)
d.ellipse((657,190,1031,559),fill=(234,111,75,180))
im=Image.alpha_composite(im.convert("RGBA"),glow.filter(ImageFilter.GaussianBlur(105)))
d=ImageDraw.Draw(im)
d.ellipse((745,242,922,419), fill=(249,152,103))
for k,(level, amp, color) in enumerate([(412,55,"#713344"),(451,55,"#552a3e"),(484,46,"#3c2234"),(505,43,"#2c1c2d"),(556,49,"#1b1524")]):
 phase=random.random()*14
 pts=[]
 for x in range(0,w+20,10):
  y=level+amp*(math.sin(x/95+phase)*.6+math.sin(x/247+phase)*.5+math.sin(x/37+phase)*.18)
  pts.append((x,int(y)))
 d.polygon(pts+[(w,h),(0,h)], fill=color)
for i in range(54):
 x=random.randrange(w); y=random.randrange(150)
 c=random.randint(55,125)
 d.ellipse((x,y,x+1,y+1),fill=(c,c-5,c+6))
try:
 title=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',61)
 label=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',16)
except OSError:
 title=ImageFont.load_default(size=61); label=ImageFont.load_default(size=16)
d.text((75,83),"A N   A F T E R G L O W   O R I G I N A L",font=label,fill="#ffd0b5")
d.text((72,128),"EMBER\nHORIZON",font=title,fill="#fff1e0",spacing=0)
d.text((75,290),"A SYNTHETIC PLAYBACK TEST",font=label,fill="#f3c6b7")
im.convert("RGB").save(sys.argv[1])
