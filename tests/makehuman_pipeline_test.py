import sys, unittest, tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'/'art'))
from makehuman_glb import read_obj, fit_vertex, top_weights

class MakeHumanPipelineTests(unittest.TestCase):
    def test_clothes_follow_barycentric_mapping_and_scaled_offsets(self):
        vertices=[[0,0,0],[2,0,0],[0,2,0]]
        result=fit_vertex([0,1,2,.2,.3,.5,.1,.2,.3],vertices,[2,2,2])
        for a,b in zip(result,[.8,1.4,.6]): self.assertAlmostEqual(a,b)
    def test_skin_weights_keep_strongest_four_and_normalize(self):
        joints,weights=top_weights({0:.1,1:.2,2:.3,3:.4,4:.5})
        self.assertEqual(joints,[4,3,2,1]);self.assertAlmostEqual(sum(weights),1)
        with self.assertRaises(ValueError):top_weights({})
    def test_obj_preserves_groups_and_uv_seams(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'mesh.obj'
            path.write_text('v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nvt .5 .5\ng body\nf 1/1 2/2 3/3\ng helper\nf 1/4 3/3 2/2\n')
            obj=read_obj(path)
            self.assertEqual(obj['faces'][0]['group'],'body');self.assertEqual(obj['faces'][1]['corners'][0],(0,3))


class DeleteMaskTests(unittest.TestCase):
    def test_makeclothes_spaced_vertex_ranges(self):
        from makehuman_glb import read_mhclo
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'test.mhclo';path.write_text('obj_file x.obj\nverts 0\n0\ndelete_verts\n4 - 7\n10 12\n')
            self.assertEqual(read_mhclo(path)[2],{4,5,6,7,10,12})

class MetadataPlacementTests(unittest.TestCase):
    def test_mhclo_material_can_follow_verts_marker(self):
        from makehuman_glb import read_mhclo
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'test.mhclo';path.write_text('obj_file x.obj\nverts 0\nmaterial hair.mhmat\n0\n')
            header,mapping,_=read_mhclo(path);self.assertEqual(header['material'],['hair.mhmat']);self.assertEqual(mapping,[[0.]])

class FacialAttachmentTests(unittest.TestCase):
    def test_eyelash_target_inherits_face_deformation(self):
        from makehuman_glb import fit_morph
        vertices=[[0,0,0],[1,0,0],[0,1,0]]
        mapping=[[0,1,2,.5,.25,.25,.1,0,0]]
        delta=fit_morph(mapping,vertices,{0:[0,-.04,0]},[1,1,1])
        self.assertAlmostEqual(delta[0][1],-.02)
        self.assertAlmostEqual(delta[0][0],0)


class GarmentMaskTests(unittest.TestCase):
    def test_neckline_boundary_keeps_partially_exposed_skin_faces(self):
        from makehuman_glb import mesh_arrays
        obj={'vertices':[[0,0,0],[1,0,0],[0,1,0]],'uvs':[[0,0]],'faces':[{'group':'body','corners':[(0,0),(1,0),(2,0)]}]}
        weights=[{0:1}]*3
        self.assertEqual(len(mesh_arrays(obj,weights,1,0,deleted={0})['indices']),3)
        self.assertEqual(len(mesh_arrays(obj,weights,1,0,deleted={0,1,2})['indices']),0)

class HeadMaterialTests(unittest.TestCase):
    def test_partition_preserves_normals_weights_and_expression_at_boundary(self):
        from luna_face import split_head_material
        data={'POSITION':[0,1.6,0,1,1.6,0,0,1.6,1,0,1,0],
              'NORMAL':[0,.8,.6]*4,'TEXCOORD_0':[.7,.3,.8,.3,.7,.4,.2,.2],
              'JOINTS_0':[0]*16,'WEIGHTS_0':[1,0,0,0]*4,
              'morphs':[[.01,.02,.03]*4],'indices':[0,1,2,0,2,3]}
        body,head=split_head_material(data)
        self.assertEqual(len(body['indices'])+len(head['indices']),6)
        self.assertEqual(head['NORMAL'][:3],body['NORMAL'][:3])
        self.assertEqual(head['WEIGHTS_0'][:4],body['WEIGHTS_0'][:4])
        self.assertEqual(head['morphs'][0][:3],body['morphs'][0][:3])
        self.assertTrue(all(0<=v<=1 for v in head['TEXCOORD_0']))

if __name__=='__main__':unittest.main()
