# Прави истински GS1 DataMatrix кодове за тестовете (с начален знак FNC1, както са по кутиите).
import sys, json, os, numpy as np, cv2
from reportlab.graphics.barcode import ecc200datamatrix as _e
ECC200datamatrix=getattr(_e,"ECC200DataMatrix",None) or _e.ECC200datamatrix
SIZES=[(18,1,18,14),(20,1,22,18),(22,1,30,20),(24,1,36,24),(26,1,44,28),(32,2,62,36)]
def cw(s,fnc1=True):
    o=[232] if fnc1 else []; i=0
    while i<len(s):
        if s[i:i+2].isdigit() and len(s[i:i+2])==2: o.append(130+int(s[i:i+2])); i+=2
        elif s[i]=='\x1d': o.append(232); i+=1
        else: o.append(ord(s[i])+1); i+=1
    return o
def dm(s,fnc1=True):
    d=cw(s,fnc1); n,reg,cap,ecc=next(x for x in SIZES if x[2]>=len(d))
    b=ECC200datamatrix(value='x'); b.row_modules=b.col_modules=n; b.row_regions=b.col_regions=reg; b.cw_data=cap; b.cw_ecc=ecc
    b.row_usable_modules=b.col_usable_modules=n-2*reg
    if len(d)<cap:
        d.append(129)
        while len(d)<cap:
            v=129+((149*(len(d)+1))%253)+1; d.append(v if v<=254 else v-254)
    m=b._merge_data_regions(b._wrap_data_regions_with_finders(b._create_data_regions(b._create_matrix(d+b._get_reed_solomon_code(d,ecc)))))
    return np.array(m,dtype=np.uint8)
def img(s,px=8,**k):
    m=np.pad(1-dm(s,**k),3,constant_values=1)*255
    return np.kron(m,np.ones((px,px),np.uint8)).astype(np.uint8)
