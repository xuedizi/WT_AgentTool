"""Project-authored adult face/hair/clothes recipes over the pinned CC0 source data."""
import math
from luna_face import face_targets

RECIPES={
 'luna':dict(hair='long01',style='straight',hairColor=(.13,.13,.15),dress='toigo_camisole_dress_with_full_skirt',dressColor=(.70,.55,.36),face={}),
 'iris':dict(hair='bob02',style='collarbone',hairColor=(.055,.045,.042),dress='toigo_halter_dress_midi',dressColor=(.23,.33,.42),face={'head/head-oval':.58,'chin/chin-bones-decr':.59,'chin/chin-width-decr':.20,'nose/nose-width3-decr':.20}),
 'coco':dict(hair='long01',style='shortwaves',hairColor=(.32,.17,.10),dress='toigo_halter_dress_knee_length',dressColor=(.28,.035,.065),face={'head/head-oval':.06,'head/head-round':.42,'head/head-scale-horiz-decr':.08,'chin/chin-height-decr':.24,'chin/chin-width-decr':.12,'cheek/l-cheek-inner-incr':.18,'cheek/r-cheek-inner-incr':.18}),
}

def merged_face_targets(character):
    result=dict(face_targets());result.update(RECIPES[character]['face']);return list(result.items())

def style_hair(obj,weights,config,scale,floor,head_joint):
    """Shape fitted hair in metres; roots are retained, loose cards follow the head."""
    style=config['style']
    for i,point in enumerate(obj['vertices']):
        x,y,z=point[0]*scale,(point[1]-floor)*scale,point[2]*scale
        original_y=y
        if style=='shortwaves':
            # Wavy lengths below the jaw; an eased root prevents a scalp/temple step.
            blend=max(0.,min(1.,(1.56-y)/.20));blend=blend*blend*(3-2*blend)
            y=1.50+(y-1.50)*.48 if y<1.50 else y
            phase=(1.56-y)*42
            x+=(1 if x>=0 else -1)*.013*math.sin(phase)*blend
            z+=.018*math.sin(phase+abs(x)*14)*blend
        elif style=='collarbone' and y<1.57:y=1.57+(y-1.57)*1.55
        point[:]=[x/scale,y/scale+floor,z/scale]
        if original_y<1.56:weights[i]={head_joint:1.}
