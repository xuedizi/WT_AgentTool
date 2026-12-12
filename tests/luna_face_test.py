import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts/art'))
from luna_face import face_targets,sculpt_face
from makehuman_glb import read_obj,deform
ROOT=Path(__file__).resolve().parents[1]

class LunaFaceTests(unittest.TestCase):
    @unittest.skipUnless((ROOT/'tools/mpfb/data/3dobjs/base.obj').exists(),'原始建模数据仅存放在本机美术源目录；CI 检查导出的 GLB')
    def test_local_sculpt_changes_face_without_reshaping_body(self):
        obj=read_obj(ROOT/'tools/mpfb/data/3dobjs/base.obj');original=obj['vertices']
        sculpted=sculpt_face(original,ROOT/'tools/mpfb/data/targets')
        deltas=[sum((b-a)**2 for a,b in zip(v,w))**.5 for v,w in zip(original,sculpted)]
        self.assertTrue(all(sum(x*x for x in v)**.5<100 for v in sculpted))
        self.assertGreater(max(deltas),.02)
        # Modeling targets can contain sub-millimeter rounding noise on unrelated vertices.
        below_neck=[d for v,d in zip(original,deltas) if v[1]<5]
        self.assertLess(max(below_neck),.006)
        self.assertLess(max(deltas),.55,'局部塑形应保留成人自然比例')

if __name__=='__main__':unittest.main()
