# Пълният път: камера → разчитане → броене, с истинския четец на кодове.
import sys, os, functools, http.server, threading, time, cv2
from playwright.sync_api import sync_playwright
from scene import *
DIST=sys.argv[1]
fr=[('A',scene(code(A,'730411'),A[1:])),('-',scene()),('B',scene(code(B,'9XK2','281231','B77'),B[1:],angle=20)),('-',scene()),('C',scene(None,C[1:])),('-',scene())]
with open('/tmp/cam.mjpeg','wb') as f:
    for _,x in fr: f.write(cv2.imencode('.jpg',x,[1,85])[1].tobytes()*70)
class HH(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
S=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(HH,directory=DIST)); threading.Thread(target=S.serve_forever,daemon=True).start(); U=f'http://127.0.0.1:{S.server_port}/'
EV="""()=>new Promise(r=>{const o=indexedDB.open('barzo-broene');o.onsuccess=()=>{const q=o.result.transaction('events').objectStore('events').getAll();q.onsuccess=()=>r(q.result)}})"""
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--use-file-for-fake-video-capture=/tmp/cam.mjpeg'])
    ctx=b.new_context(viewport={'width':1180,'height':787},permissions=['camera']); q=ctx.new_page(); errs=[]; q.on('pageerror',lambda e:errs.append(str(e))); ext=[]; ctx.on('request',lambda r:ext.append(r.url) if not r.url.startswith((U,'blob:','data:')) else None)
    q.goto(U); time.sleep(1); q.click('#go')
    # отделни трудни кадри направо през четеца
    import base64, json
    ok=0; tim=[]
    for n,k in CASES:
        d='data:image/png;base64,'+base64.b64encode(cv2.imencode('.png',scene(code(A,'S1'),**k))[1]).decode()
        r=q.evaluate("""async d=>{window.W??=new Worker('decode-worker.js');const i=new Image();i.src=d;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);const im=x.getImageData(0,0,c.width,c.height),t=performance.now();return new Promise(r=>{W.onmessage=e=>e.data.codes&&r([e.data.codes,performance.now()-t,e.data.err]);W.postMessage({id:1,image:im})})}""",d)
        g=len(r[0])==1 and r[0][0]['text']==code(A,'S1'); ok+=g; tim.append(r[1]); print(f'  {"да" if g else "НЕ"}  {n}  {r[1]:.0f} ms  {"" if g else r}')
    t0=time.time(); n=0
    while time.time()-t0<45:
        ev=q.evaluate(EV); n=len(ev)
        if any(e['t']=='dup' for e in ev) and sum(e['t']=='scan' for e in ev)>=3: break
        time.sleep(.5)
    time.sleep(6); ev=q.evaluate(EV); q.screenshot(path=sys.argv[2]+'/kamera.png')
    packs=[(e['gtin'],e['serial'],e['exp'],e['batch']) for e in ev if e['t']=='scan' and e['kind']=='pack']; pl=[e['gtin'] for e in ev if e['t']=='scan' and e['kind']=='plain']
    print('кутии:',packs,'баркодове:',pl,'повторни:',sum(e['t']=='dup' for e in ev),'грешки:',errs,'външни заявки:',ext)
    assert sorted(packs)==sorted([(A,'730411','2027-02-28','L2041'),(B,'9XK2','2028-12-31','B77')]); assert set(pl)=={C}; assert not errs and not ext; assert ok>=len(CASES)-1
print('Камера: наред')
