# Проверка на екраните в браузър. Кодовете идват като от скенер (клавиатура).
import sys, json, os, http.server, threading, functools
from playwright.sync_api import sync_playwright
D=os.path.dirname(os.path.abspath(__file__)); WWW=sys.argv[2] if len(sys.argv)>2 else os.path.join(D,'../www'); VEN=os.path.exists(WWW+'/vendor/zxing'); OUT=sys.argv[1]; os.makedirs(OUT,exist_ok=True)
class HH(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a): pass
H=functools.partial(HH,directory=WWW)
S=http.server.ThreadingHTTPServer(('127.0.0.1',0),H); threading.Thread(target=S.serve_forever,daemon=True).start(); U=f'http://127.0.0.1:{S.server_port}/'
def mk(b):
    s=str(b).zfill(13); return s+str((10-sum(int(c)*(3 if i%2==0 else 1) for i,c in enumerate(s))%10)%10)
G=[mk(380012345000+i) for i in range(1,152)]; A=G[0]
def code(g,sn,exp='270200',lot='L2041'): return f'01{g}17{exp}10{lot}\x1d21{sn}'
rows=['Наименование;Баркод;Количество;Склад',f'Лекарство А 500 мг;{A[1:]};8;Склад',f'Лекарство А 500 мг;{A[1:]};4;Отпред']+[f'Лекарство {i:03d};{g[1:]};1;Склад' for i,g in enumerate(G[1:150],2)]
open('/tmp/spisak.csv','w',encoding='cp1251').write('\n'.join(rows))
errs=[]
import time
def wf(pg,js): # CSP на страницата забранява eval, затова питаме отвън
    for _ in range(80):
        try:
            if pg.evaluate(js): return
        except Exception: pass
        time.sleep(.1)
    raise AssertionError('не се случи: '+js)
with sync_playwright() as p:
    b=p.chromium.launch(args=['--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
    def page(w,h,**k):
        c=b.new_context(viewport={'width':w,'height':h},locale='bg-BG',accept_downloads=True,**k); q=c.new_page(); q.on('pageerror',lambda e:errs.append(str(e)) if VEN or 'vendor' not in str(e) else None); q.on('requestfailed',lambda r:errs.append('req '+r.url) if 'vendor' not in r.url else None); q.goto(U); wf(q,'window.__ready'); return q
    q=page(1180,787)
    def scan(s,pg=None):
        (pg or q).evaluate("s=>{const w=document.getElementById('wedge');w.value=s;w.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))}",s)
    def shot(n,pg=None): (pg or q).wait_for_timeout(150); (pg or q).screenshot(path=f'{OUT}/{n}.png')
    cnt=lambda pg=None:(pg or q).inner_text('.cnt b').replace('\xa0','')
    shot('1-nachalo'); q.click('#go'); q.wait_for_selector('#scan.on')
    q.set_input_files('#file','/tmp/spisak.csv'); q.wait_for_selector('#dlg[open]'); assert '150 продукта, общо 161' in q.inner_text('#db'),q.inner_text('#db'); shot('2-spisak'); q.click('text=Използвай списъка')
    wf(q,"document.getElementById('prog').textContent.includes('150')")
    for i in range(7): scan(code(A,f'7304{i:02d}'))
    q.select_option('#zone','Отпред')
    for i in range(3): scan(code(A,f'7305{i:02d}'))
    scan(code(A,'730411')); wf(q,"document.querySelector('.cnt b')?.textContent=='11'"); shot('3-skanirai')
    assert not q.is_visible('#load')
    scan(code(A,'730400')); q.wait_for_selector('.flash.warn'); assert cnt()=='11'; shot('4-povtorna')
    # без разделител → пак същата кутия
    scan(code(A,'730401').replace('\x1d','')); q.wait_for_timeout(200); assert cnt()=='11'
    scan(A[1:]); q.wait_for_selector('.flash.err'); assert cnt()=='11'
    q.select_option('#zone','Склад')
    for i,g in enumerate(G[1:149]): scan(code(g,f'X{i}','281200','B7'))
    scan(G[149][1:]); q.wait_for_selector('#plus')
    scan(code(G[150],'U1','281200','Z1')); wf(q,"document.querySelector('.pe').textContent.includes('Не е в списъка')"); shot('5-nepoznat')
    q.click('#undo'); wf(q,"!document.querySelector('.pe').textContent.includes('Не е в списъка')")
    q.click('#ready'); q.wait_for_selector('#check.on'); shot('6-proverka'); t=q.inner_text('#issues'); assert 'Липсва 1' in t and 'Склад 7 от 8' in t and 'Провери първо: Склад' in t and 'Вече сканирана' in t,t
    q.click('nav [data-go=result]'); shot('7-rezultat'); assert '149' in q.inner_text('#res')
    q.reload(); wf(q,'window.__ready'); assert '149' in q.inner_text('#res')
    q.click('nav [data-go=check]'); q.click('.card >> nth=0 >> button'); q.wait_for_selector('#dlg[open]'); shot('8-lipsva'); q.click('text=Въведи брой'); shot('9-broi'); assert 'Отпред' in q.inner_text('#db') or 'Склад' in q.inner_text('#db'); q.click('#p'); q.click('#db .solid'); q.wait_for_timeout(200); assert 'Липсва' not in q.inner_text('#issues')
    while q.locator('[data-i]').count(): q.locator('[data-i]').first.click(); q.locator('#db .acts button').last.click(); q.wait_for_timeout(120)
    q.click('nav [data-go=result]'); q.wait_for_selector('#result.on'); q.wait_for_timeout(100); assert 'Краен отчет' in q.inner_text('#res'),(q.inner_text('#res'),q.inner_text('#issues')); shot('10-kraen')
    with q.expect_download() as d: q.click('#save')
    d.value.save_as(OUT+'/otchet.xlsx')
    import openpyxl; wb=openpyxl.load_workbook(OUT+'/otchet.xlsx'); ws=wb['Сверка']; assert ws['A8'].value=='Лекарство А 500 мг' and ws['D8'].value==12 and ws['F8'].value=='Съвпада' and ws['B8'].value==A[1:],[c.value for c in ws[8]]
    # повреда в записа се открива
    q.evaluate("""()=>new Promise(r=>{const o=indexedDB.open('barzo-broene');o.onsuccess=()=>{const t=o.result.transaction('events','readwrite'),s=t.objectStore('events'),c=s.openCursor();c.onsuccess=()=>{const x=c.result;if(x.value.t=='scan'){const v=x.value;v.serial='ФАЛШ';x.update(v)}else x.continue()};t.oncomplete=r}})"""); q.reload(); wf(q,'window.__ready'); assert 'променен' in q.inner_text('#res')
    q.click('nav [data-go=help]'); shot('11-instrukcii')
    q.click('nav [data-go=home]'); q.click('#fresh'); q.click('text=Започни ново'); q.wait_for_selector('.info.empty')
    # ръчно с баркод, без списък, грешна цифра
    q.click('#manual'); q.fill('#q',A[1:-1]+str((int(A[-1])+1)%10)); assert 'грешна' in q.inner_text('#pk'); q.fill('#q',A[1:]); q.click('[data-g]'); q.fill('#nm','Сироп'); q.fill('#v','60'); q.click('#db .solid'); assert q.is_visible('#ve'); q.click('#db .solid'); wf(q,"document.querySelector('.cnt b')?.textContent=='60'"); assert 'Сироп' in q.inner_text('.pn')
    # истински клавиши: скенер с Enter, докато фокусът е върху бутон; Enter не бива да го натисне
    q.focus('#ready'); q.keyboard.type(code(A,'KB1').replace('\x1d',''),delay=4); q.keyboard.press('Enter'); wf(q,"document.querySelector('.cnt b')?.textContent=='61'"); assert q.is_visible('#scan')
    q.focus('#ready'); q.keyboard.type('01'+A+'17270200'+'10L1',delay=4); q.keyboard.press('Control+]'); q.keyboard.type('21KB2',delay=4); wf(q,"document.querySelector('.cnt b')?.textContent=='62'"); assert 'KB2' in q.inner_text('.pm')
    q.click('#manual'); q.evaluate("document.activeElement.blur()"); q.keyboard.type(code(A,'KB3').replace('\x1d',''),delay=4); q.keyboard.press('Enter'); q.wait_for_timeout(900); q.keyboard.press('Escape'); assert cnt()=='62'
    q.click('nav [data-go=home]'); q.wait_for_selector('#old',state='visible')
    for n,w,h in [('telefon',393,786),('terminal',360,592),('legnal',800,360)]:
        m=page(w,h,has_touch=True,device_scale_factor=2); m.click('#go'); shot(f'{n}-0',m); m.evaluate("document.getElementById('camoff').click()") if False else None
        scan(code(A,'730411'),m); m.wait_for_selector('.cnt b'); shot(f'{n}-1',m)
        over=m.evaluate("()=>{const s=document.querySelector('.scanm');return [s.scrollHeight-s.clientHeight,document.documentElement.scrollWidth-innerWidth]}"); print(n,over)
        m.click('#ready'); m.wait_for_selector('#check.on'); shot(f'{n}-2',m); m.click('nav [data-go=home]'); shot(f'{n}-3',m)
    b.close()
print('ГРЕШКИ' if errs else 'Без грешки в страницата', errs[:5]); sys.exit(1 if errs else 0)
