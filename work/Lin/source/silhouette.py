import cv2,numpy as np,sys
cap=cv2.VideoCapture(sys.argv[1])
for i in [0,60,125,180,239,350,416,480,540,600]:
 cap.set(1,i);_,im=cap.read()
 b,g,r=im.astype(float).transpose(2,0,1);fabric=(b-r>6)&(b>35)&(r<135)&(b-g>3)
 print(i)
 for y in [464,520,582,620,680,710,750,810,870,920]:
    sel=np.nonzero(fabric[y-4:y+4].sum(0)>4)[0]
    if len(sel):print(y,sel.min(),sel.max(),len(sel),end=' / ')
 print()
