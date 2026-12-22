# Рисува кутии с истински кодове: ясни, завъртяни, размазани. Ползва се от тестовете с камера.
import sys, os, json, base64, cv2, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_codes import img
def mk(b):
    s=str(b).zfill(13); return s+str((10-sum(int(c)*(3 if i%2==0 else 1) for i,c in enumerate(s))%10)%10)
A,B,C=mk(380012345001),mk(380012345002),mk(380012345003)
def code(g,sn,exp='270200',lot='L2041'): return f'01{g}17{exp}10{lot}\x1d21{sn}'
def ean(s,w=3,h=90):
    L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011']; P=['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'][int(s[0])]
    inv=lambda x:x.translate(str.maketrans('01','10')); b='101'+''.join(L[int(d)] if p=='L' else inv(L[int(d)])[::-1] for d,p in zip(s[1:7],P))+'01010'+''.join(inv(L[int(d)]) for d in s[7:])+'101'
    r=np.array([255]*12+[0 if x=='1' else 255 for x in b]+[255]*12,np.uint8); return np.kron(np.tile(r,(h,1)),np.ones((1,w),np.uint8))
def scene(dm=None,bar=None,angle=0,blur=0,px=6,W=1280,H=720,gain=1.0):
    f=np.full((H,W),120,np.uint8); cv2.rectangle(f,(120,200),(1160,520),232,-1)
    if dm: m=img(dm,px); y,x=360-m.shape[0]//2,640-m.shape[1]//2; f[y:y+m.shape[0],x:x+m.shape[1]]=m
    if bar: m=ean(bar); y,x=(315,830) if dm else (315,480); f[y:y+m.shape[0],x:x+m.shape[1]]=m
    if angle: f=cv2.warpAffine(f,cv2.getRotationMatrix2D((W/2,H/2),angle,1),(W,H),borderValue=120)
    if blur: f=cv2.GaussianBlur(f,(0,0),blur)
    if gain!=1: f=cv2.convertScaleAbs(f,alpha=gain,beta=30)
    n=np.zeros_like(f); cv2.randn(n,8,5); return cv2.cvtColor(cv2.add(f,n),cv2.COLOR_GRAY2BGR)
CASES=[('право',{}),('завъртян 25',{'angle':25}),('обърнат 180',{'angle':180}),('наклон 90',{'angle':90}),('размазан',{'blur':1.6}),('дребен',{'px':3}),('слаба светлина',{'gain':.35}),('завъртян и размазан',{'angle':-37,'blur':1.2})]
if __name__=='__main__':
    enc=lambda f:'data:image/jpeg;base64,'+base64.b64encode(cv2.imencode('.jpg',f,[1,88])[1]).decode()
    json.dump({'A':enc(scene(code(A,'730411'),A[1:])),'B':enc(scene(code(B,'9XK2','281231','B77'),B[1:],angle=20)),'none':enc(scene()),'gA':A,'gB':B},open(sys.argv[1],'w'))
