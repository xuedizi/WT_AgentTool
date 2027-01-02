"""Prepare a private single-node LiveKit service alongside the current Compose project."""
import ipaddress
import json
import os
from pathlib import Path
import secrets
import sys
import tempfile


def write_private(path, data):
    with tempfile.NamedTemporaryFile(dir=str(path.parent), delete=False, mode='w') as out:
        out.write(data)
        os.chmod(out.name, 0o600)
    os.replace(out.name, path)


def configure(address, caddyfile, mode):
    ip = ipaddress.IPv4Address(address)
    if not ip.is_global or caddyfile not in ('Caddyfile', 'Caddyfile.ip') or mode not in ('livekit','mesh'):
        raise ValueError('Expected a public IPv4, Caddyfile or Caddyfile.ip, and livekit or mesh')
    if not Path('compose.yaml').is_file():
        sys.exit('Run in the deployment directory')
    private = Path('.ktv-livekit')
    generated = private / 'compose.yaml'
    turn = Path('.ktv-turn/compose.yaml')
    override = Path('compose.override.yaml')
    if os.path.lexists(str(override)) and (not override.is_symlink() or
            override.resolve() not in (generated.resolve(), turn.resolve())):
        sys.exit('Refusing to overwrite a custom Compose override')
    private.mkdir(exist_ok=True, mode=0o700)
    private.chmod(0o700)
    source = Path(caddyfile).read_text()
    upstream = '    reverse_proxy app:4173'
    if source.count(upstream) != 1 or '/rtc' in source:
        sys.exit('Check existing proxy rules before merging')
    # Retain the original TURN override and original proxy files for rollback.
    if not generated.exists():
        write_private(private / 'turn-enabled', '1' if override.resolve()==turn.resolve() else '0')
    base = json.loads(turn.read_text()) if (private / 'turn-enabled').read_text()=='1' else {'services':{}}
    services = base['services']
    if not set(services).issubset({'app','turn'}):
        sys.exit('Unexpected services in TURN override')
    app = services.setdefault('app',{}).setdefault('environment',{})
    app['KTV_VOICE_TRANSPORT'] = mode
    if mode == 'livekit':
        credentials = private / 'keys.json'
        if not credentials.is_file():
            write_private(credentials,json.dumps({'ktv_'+secrets.token_hex(12):secrets.token_hex(32)}))
        keys = json.loads(credentials.read_text())
        (key,secret), = keys.items()
        config = {'port':7880,'keys':keys,'token_revocation':{'enabled':True},
                  'rtc':{'node_ip':str(ip),'use_external_ip':False,'udp_port':7882,'tcp_port':7881},
                  'room':{'max_participants':10,'empty_timeout':60,'departure_timeout':20},
                  'logging':{'level':'warn'}}
        services['livekit'] = {
            'image':'livekit/livekit-server:v1.14.1', 'restart':'unless-stopped',
            'ports':['7881:7881/tcp','7882:7882/udp'],
            'environment':{'LIVEKIT_CONFIG':json.dumps(config,separators=(',',':'))},
            'logging':{'driver':'none'}
        }
        app.update({'LIVEKIT_URL':'wss://${KTV_DOMAIN:?Set KTV_DOMAIN in .env}',
                    'LIVEKIT_API_URL':'http://livekit:7880','LIVEKIT_API_KEY':key,'LIVEKIT_API_SECRET':secret})
        proxy = """    @signal path /rtc /rtc/v1 /rtc/validate /rtc/v1/validate
    reverse_proxy @signal livekit:7880 {
        header_up -Cookie
    }
"""
        write_private(private / 'Caddyfile',source.replace(upstream,proxy+upstream))
        services['caddy'] = {'volumes':['./.ktv-livekit/Caddyfile:/etc/caddy/Caddyfile:ro']}
    write_private(generated,json.dumps(base,indent=2)+'\n')
    pending = private / 'override-link'
    if pending.is_symlink():
        pending.unlink()
    pending.symlink_to(generated)
    os.replace(pending,override)
    print('Prepared '+mode+'. Validate Compose before recreating services.')


if __name__ == '__main__':
    if len(sys.argv)!=4:
        sys.exit('Usage: python3 enable-livekit.py PUBLIC_IPV4 Caddyfile.ip livekit|mesh')
    configure(*sys.argv[1:])
