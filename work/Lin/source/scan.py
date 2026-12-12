import numpy as np,cv2,mediapipe as mp,sys
from pathlib import Path
video=sys.argv[1]
cap=cv2.VideoCapture(video)
mesh=mp.solutions.face_mesh.FaceMesh(static_image_mode=True,max_num_faces=1,refine_landmarks=True,min_detection_confidence=.55)
output=[];ids=[];metrics=[]
for i in range(624):
 if not cap.grab():break
 if i%2:continue
 _,frame=cap.retrieve()
 img=frame[80:540,40:500]
 detected=mesh.process(cv2.cvtColor(img,cv2.COLOR_BGR2RGB))
 if not detected.multi_face_landmarks:continue
 pts=np.array([[p.x,p.y,p.z] for p in detected.multi_face_landmarks[0].landmark])*460+[40,80,0]
 span=pts[263,0]-pts[33,0]
 yaw=(pts[263,2]-pts[33,2])/span
 tilt=(pts[263,1]-pts[33,1])/span
 lips=(pts[14,1]-pts[13,1])/span
 pitch=(pts[152,2]-pts[10,2])/span
 eyes=(pts[145,1]-pts[159,1]+pts[374,1]-pts[386,1])/span
 size=(pts[291,0]-pts[61,0])/span
 blur=cv2.Laplacian(img[182:296,142:269],cv2.CV_64F).var()
 ids.append(i);output.append(pts);metrics.append([yaw,tilt,lips,pitch,eyes,size,blur])
np.savez('/tmp/linmarks.npz',pts=output,ids=ids,m=metrics)
m=np.array(metrics);yaw,tilt,lips,pitch,eyes,size,blur=m.T
print('range',np.percentile(m,[10,50,90],axis=0))
for group in (0,1,2):
 score=abs(yaw)*1.4+abs(tilt)*.25+abs(lips-[0,.056,.12][group])*4+abs(pitch-.19)*.3-eyes*.5-.03*np.log(blur)
 for n in np.argsort(score)[:10]:
    print(ids[n],round(ids[n]/30,3),m[n].round(3))
