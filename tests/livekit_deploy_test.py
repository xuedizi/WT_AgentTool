import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class LivekitDeployTest(unittest.TestCase):
    def setUp(self):
        self.deploy = Path(__file__).resolve().parents[1] / 'deploy/aliyun'
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        for name in ('compose.yaml', 'Caddyfile.ip'):
            (self.root / name).write_bytes((self.deploy / name).read_bytes())
        self.override = self.root / 'compose.override.yaml'

    def generate(self, mode='livekit', check=True):
        return subprocess.run([sys.executable, str(self.deploy / 'enable-livekit.py'),
                               '1.1.1.1', 'Caddyfile.ip', mode],
                              cwd=self.root, capture_output=True, check=check)

    def test_private_control_and_turn_rollback(self):
        turn = self.root / '.ktv-turn/compose.yaml'
        turn.parent.mkdir()
        turn.write_text(json.dumps({'services': {'turn': {'image': 'existing'},
                                                 'app': {'environment': {'TURN_SECRET': 'previous'}}}}))
        self.override.symlink_to(turn)
        result = self.generate()
        services = json.loads(self.override.read_text())['services']
        self.assertEqual(self.override.stat().st_mode & 0o777, 0o600)
        config = json.loads(services['livekit']['environment']['LIVEKIT_CONFIG'])
        self.assertTrue(config['token_revocation']['enabled'])
        self.assertEqual(services['livekit']['ports'], ['7881:7881/tcp','7882:7882/udp'])
        creds = services['app']['environment']
        self.assertEqual(config['keys'][creds['LIVEKIT_API_KEY']], creds['LIVEKIT_API_SECRET'])
        self.assertNotIn(creds['LIVEKIT_API_SECRET'].encode(), result.stdout + result.stderr)
        proxy = (self.root / '.ktv-livekit/Caddyfile').read_text()
        self.assertIn('header_up -Cookie', proxy)
        self.assertIn('/rtc/v1', proxy)
        self.assertNotIn('twirp', proxy)
        self.generate('mesh')
        restored = json.loads(self.override.read_text())['services']
        self.assertNotIn('livekit',restored)
        self.assertEqual(restored['app']['environment'],{'KTV_VOICE_TRANSPORT':'mesh','TURN_SECRET':'previous'})
        self.assertEqual(restored['turn'],services['turn'])
        self.generate()
        self.assertEqual(json.loads(self.override.read_text())['services'],services)

    def test_custom_override_untouched(self):
        self.override.write_text('custom')
        self.assertNotEqual(self.generate(check=False).returncode,0)
        self.assertEqual(self.override.read_text(),'custom')
