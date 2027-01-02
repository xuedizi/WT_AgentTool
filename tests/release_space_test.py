import importlib.util
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('receiver', Path(__file__).resolve().parents[1] / 'deploy/aliyun/receive.py')
receiver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(receiver)


class ReleaseSpaceTest(unittest.TestCase):
    def test_reserved_blocks_do_not_count_as_available_to_sqlite(self):
        disk = SimpleNamespace(f_frsize=4096, f_bavail=131072, f_bfree=999999)
        with patch.object(receiver.os, 'statvfs', return_value=disk):
            receiver.check_space('/root')
            with self.assertRaisesRegex(RuntimeError, '空间不足'):
                receiver.check_space('/root', 1)

    def test_build_refused_before_docker_or_live_switch(self):
        with tempfile.TemporaryDirectory() as folder:
            bundle = Path(folder)
            app = bundle / 'app'
            app.mkdir()
            (app / 'package.json').write_text('{"version":"0.1.13"}')
            (app / 'Dockerfile').write_text('FROM test')
            (bundle / 'CHANGELOG.md').write_text('## 0.1.13')
            with patch.object(receiver, 'LIVE', bundle), patch.object(receiver, 'running_app', return_value=('app','0.1.12')), \
                    patch.object(receiver, 'output', return_value='old'), \
                    patch.object(receiver, 'check_space', side_effect=RuntimeError('空间不足')), \
                    patch.object(receiver.subprocess, 'check_call') as run:
                with self.assertRaisesRegex(RuntimeError, '空间不足'):
                    receiver.deploy(bundle, 'abc')
                run.assert_not_called()
