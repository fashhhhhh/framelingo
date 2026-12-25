from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from pathlib import Path
import math, random
import io, subprocess, sys, fitz
W,H=640,360
ink='172531';mut='586977';faint='687782';g='10665F';gm='13796F';pale='E6F3EE';paper='F8F9F7';white='FFFFFF';rule='DCE3E4';gold='95510F';am='FFF2DA';dgreen='0D403D'
cl=lambda u: HexColor('#'+u)
def fill(u): c.setFillColor(cl(u))
def stroke(u,w): c.setStrokeColor(cl(u)); c.setLineWidth(w)
def box(x,y,w,h,u=white,a=0,bd=None,lw=1):
    if u: fill(u)
    if bd: stroke(bd,lw)
    c.roundRect(x,H-y-h,w,h,a,stroke=int(bool(bd)),fill=int(bool(u)))
def oval(x,y,rx,ry,u,bd=None,lw=1):
    if u: fill(u)
    if bd: stroke(bd,lw)
    c.ellipse(x-rx,H-y-ry,x+rx,H-y+ry,fill=int(bool(u)),stroke=int(bool(bd)))
def line(x,y,x1,y1,u=rule,w=1):
    stroke(u,w); c.line(x,H-y,x1,H-y1)
def shape(points,u=None,bd=None,lw=1,close=True):
    p=c.beginPath();p.moveTo(points[0][0],H-points[0][1])
    for v in points[1:]:
        if len(v)==2:p.lineTo(v[0],H-v[1])
        else:p.curveTo(v[0],H-v[1],v[2],H-v[3],v[4],H-v[5])
    if close:p.close()
    if u:fill(u)
    if bd:stroke(bd,lw)
    c.drawPath(p,fill=int(bool(u)),stroke=int(bool(bd)))
def curve(points,u,w=1):shape(points,None,u,w,False)
def gradient(x,y,w,h,a,b,diag=0,r=0):
    c.saveState();p=c.beginPath();p.roundRect(x,H-y-h,w,h,r);c.clipPath(p,stroke=0,fill=0)
    c.linearGradient(x,H-y,x+w*diag,H-y-h,[cl(a),cl(b)]);c.restoreState()
def at(x,y,sc=1,sy=None):
    c.saveState();c.translate(x,H-y);c.scale(sc,sc if sy==None else sy);c.translate(0,-H)
def scene(x,y,w,r=16):
    at(x,y,w/640)
    c.saveState();p=c.beginPath();p.roundRect(0,H-360,640,360,r);c.clipPath(p,stroke=0,fill=0)
    gradient(0,0,640,360,'F1DDC1','CA9E79',.6)
    box(0,0,195,241,'496861');box(0,0,170,220,'99ABA0')
    oval(80,138,132,118,'BAC6AB');oval(89,91,53,53,'F4D59C')
    box(0,0,10,233,'294540');box(137,0,17,234,'294540');box(0,153,160,14,'294540')
    for i in range(5):shape([(162+i*65,0),(185+i*65,0),(41+i*65,232),(18+i*65,232)],'F7E6CC' if i>1 else 'E2C8A9')
    box(0,218,640,142,'B67C53')
    shape([(0,228),(640,222),(640,311),(0,343)],'DCA776')
    shape([(41,218),(373,218),(123,334),(-75,342)],'F1C795')
    shape([(410,218),(640,218),(640,261),(542,282),(210,313)],'E8B787')
    for yy,xx in [(254,424),(285,177),(327,508),(349,101)]:line(xx-75,yy,xx+60,yy-5,'C69268',1.2)
    # Celadon vase and leafy stems
    oval(81,254,76,11,'B47E59')
    shape([(53,135),(80,135),(80,164),(82,176,116,187,112,214),(110,236,108,256,68,256),(36,256,20,240,20,216),(19,189,51,178,53,160)],'597E71')
    shape([(53,140),(62,140),(64,173,55,184,49,198),(42,216,51,244,61,255),(25,251,14,226,24,201),(30,186,54,174,53,161)],'8AAA92')
    oval(66.5,136,13.5,4,'24483E')
    c.setLineCap(1);curve([(68,135),(61,86,47,61,4,30)],'26493D',3);curve([(63,136),(72,93,108,34,144,5)],'355344',3)
    for xx,yy,dx,dy,col in [(43,71,-49,-12,'24483E'),(54,91,1,-57,'49715A'),(60,111,-54,-8,'416C55'),(73,99,46,-11,'1C493C'),(82,79,5,-65,'274940'),(99,54,63,-23,'52785B'),(106,45,-4,-49,'305243'),(27,50,-24,-48,'456E52')]:
        shape([(xx,yy),(xx+dx*.28-dy*.31,yy+dy*.28+dx*.31,xx+dx*.76-dy*.22,yy+dy*.76+dx*.22,xx+dx,yy+dy),(xx+dx*.82+dy*.28,yy+dy*.82-dx*.28,xx+dx*.31+dy*.3,yy+dy*.31-dx*.3,xx,yy)],col)

    # Third-wave coffee service
    oval(343,277,155,25,'BD845C');oval(312,274,129,24,'EBD4AA');oval(312,272,117,18,'C9A77A')
    curve([(380,176),(456,151,456,249,384,242)],'203839',12);curve([(383,175),(449,158,447,241,386,238)],'5A6457',3)
    shape([(238,156),(377,156),(380,181),(406,235),(421,272,373,282,315,282),(249,282,214,267,227,236),(252,177)],'D9E4D9','F8FAE6',3)
    shape([(245,214),(387,214),(402,241),(416,270,353,277,315,277),(247,277,218,263,234,236)],'482B20')
    oval(316,214,71,9,'89502D');oval(316,215,63,7,'633621')
    curve([(262,185),(242,231),(233,249,247,259,263,261)],'FBEDC9',5)
    line(380,204,398,242,'AFA990',3)
    for yy in (224,236,248):line(338,yy,354,yy,'DBC698',1.5)
    box(233,152,156,17,'253F3D',6);oval(311,153,78,6,'537266')
    curve([(387,82),(449,60,437,136,361,127)],'F9F1D9',10)
    shape([(208,74),(412,74),(349,151),(273,151)],'F9F1D9')
    shape([(327,77),(412,74),(349,151),(311,151)],'E4D6BB')
    for xx in range(225,402,18):line(xx,82,310+(xx-310)*.37,144,'D1BFA4',2.4)
    oval(310,74,102,14,'FFF5DF');oval(310,74,90,10,'C9A67C');oval(310,76,67,7,'533325');oval(310,75,30,5,'985D33')
    curve([(311,75),(313,35,333,25,377,22)],'F9F3D6',3.5)
    curve([(310,75),(308,38,333,23,366,20)],'F2C996',1)
    shape([(343,25),(389,18,404,66,463,57),(534,47),(522,-13),(476,-7),(467,17,425,24,398,14),(373,5,358,10,343,25)],'1D3334')
    curve([(363,15),(390,10,405,48,473,39)],'576D63',3)
    shape([(475,-14),(650,-14),(650,136),(557,129),(503,125,475,80,475,-14)],'263E3E')
    shape([(516,-8),(581,-10),(574,55,600,112,628,124),(543,108,514,67,516,-8)],'395350')
    # Cup
    oval(536,282,80,14,'A66C47')
    curve([(581,219),(639,206,628,267,578,259)],'2B544C',10)
    shape([(472,214),(597,214),(592,268,575,283,535,283),(490,283,476,268,472,214)],'2D554B')
    shape([(478,218),(503,220),(506,256,512,267,522,281),(489,277,482,255,478,218)],'547D65')
    oval(534,214,63,12,'F8E8CE');oval(534,214,56,9,'976035');oval(534,215,51,8,'533125')
    random.seed(10)
    for i in range(12):
        xx=random.randint(124,202);yy=random.randint(266,309)
        oval(xx,yy,6,4,'563625');line(xx-3,yy+2,xx+3,yy-2,'AC7352',1)

    # Steam above the filled cup and ripples from pouring
    for i in range(3):
        px=516+i*19
        phase=t*math.pi/2+i*1.8
        c.saveState()
        c.setStrokeAlpha(.34+.22*math.sin(phase))
        curve([(px,204),(px+16*math.sin(phase),191,px-14*math.cos(phase),178,px+10*math.cos(phase),152+9*math.sin(phase))],"FFF9E1",2.6)
        c.restoreState()
    for i in range(2):
        u=(1.5*t+.5*i)%1
        c.saveState()
        c.setStrokeAlpha(.9*(1-u))
        oval(310,75,34*u,6*u,None,'F5DBB0',1)
        c.restoreState()
    u=t*3%1
    oval(310,171+40*u*u,2.2,3.7,"723815")
    c.restoreState();c.restoreState()

# Rebuild the original silent demonstration asset with ReportLab, PyMuPDF and FFmpeg.
if __name__ == "__main__":
    out=Path("public")
    out.mkdir(exist_ok=True)
    with subprocess.Popen([sys.argv[1],"-v","error","-f","rawvideo","-pix_fmt","rgb24","-s","1280x720","-r","24","-i","pipe:0","-an","-c:v","libx264","-crf","17","-g","24","-pix_fmt","yuv420p","-movflags","+faststart","-y",str(out/"demo.mp4")],stdin=subprocess.PIPE) as proc:
        for frame in range(24*72):
            t=frame/24
            buf=io.BytesIO()
            c=canvas.Canvas(buf,pagesize=(W,H))
            scene(0,0,640,0)
            c.save()
            with fitz.open(stream=buf.getvalue(),filetype="pdf") as pdf:
                pix=pdf[0].get_pixmap(matrix=fitz.Matrix(2,2))
                if not frame: pix.save(str(out/"demo.png"))
                proc.stdin.write(pix.samples)
        proc.stdin.close()
        assert proc.wait()==0
