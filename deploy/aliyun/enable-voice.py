"""Prepare a local coturn relay for the existing Linux Compose deployment."""

import ipaddress
import json
import os
from pathlib import Path
import secrets
import socket
import sys
import tempfile


def replace_file(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=str(path.parent), delete=False, mode="w") as tmp:
        tmp.write(data)
        os.chmod(tmp.name, mode)
    os.replace(tmp.name, path)


def configure(public_ip):
    if not Path("compose.yaml").is_file():
        sys.exit("请在服务器的 ktv-demo 部署目录运行。")
    relay_dir = Path(".ktv-turn")
    override = Path("compose.override.yaml")
    generated = relay_dir / "compose.yaml"
    if os.path.lexists(str(override)) and override.resolve() != generated.resolve():
        sys.exit("已有自定义 compose.override.yaml，请先合并现有配置。")

    # A UDP connect chooses the default interface without sending a packet.
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as route:
        route.connect(("1.1.1.1", 53))
        local_ip = route.getsockname()[0]

    relay_dir.mkdir(mode=0o700, exist_ok=True)
    relay_dir.chmod(0o700)
    secret_path = relay_dir / "secret"
    if not secret_path.exists():
        replace_file(secret_path, secrets.token_hex(32), 0o600)
    secret = secret_path.read_text().strip()
    if len(secret) != 64 or any(c not in "0123456789abcdef" for c in secret):
        sys.exit("中继密钥文件格式异常。")
    conf = [
        "listening-port=3478", "min-port=49160", "max-port=49200",
        "listening-ip=" + local_ip, "relay-ip=" + local_ip,
        "external-ip=" + public_ip + "/" + local_ip, "realm=" + public_ip,
        "use-auth-secret", "static-auth-secret=" + secret, "fingerprint",
        "no-tls", "no-dtls", "no-tcp-relay", "no-multicast-peers",
        "total-quota=40", "log-file=stdout", "pidfile=/tmp/turnserver.pid",
    ]
    # The relay is on the host network. Only permit public IPv4 media peers.
    for network in ("0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8",
                    "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16",
                    "224.0.0.0/4", "240.0.0.0/4"):
        block = ipaddress.ip_network(network)
        conf.append("denied-peer-ip={}-{}".format(block.network_address, block.broadcast_address))
    # Accessible to the container's unprivileged user through the file mount;
    # host users need permission on the private parent directory.
    replace_file(relay_dir / "turnserver.conf", "\n".join(conf) + "\n", 0o644)
    turn_url = "turn:" + public_ip + ":3478?transport="
    services = {
        "app": {"environment": {
            "STUN_URLS": "stun:" + public_ip + ":3478",
            "TURN_URLS": turn_url + "udp," + turn_url + "tcp",
            "TURN_SECRET": secret,
            "TURN_FORCE_RELAY": "${TURN_FORCE_RELAY:-0}",
        }},
        "turn": {
            "image": "coturn/coturn:4.19.2-r0",
            "restart": "unless-stopped",
            "network_mode": "host",
            "command": ["-c", "/etc/coturn/ktv.conf"],
            "volumes": ["./.ktv-turn/turnserver.conf:/etc/coturn/ktv.conf:ro"],
        },
    }
    # Compose accepts JSON as YAML. Keep credentials out of console output.
    replace_file(generated, json.dumps({"services": services}, indent=2) + "\n", 0o600)
    if not override.is_symlink():
        override.symlink_to(generated)
    print("语音中继配置已生成。运行 docker compose up -d turn app 启用。")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("用法：python3 enable-voice.py 服务器公网IPv4")
    configure(str(ipaddress.IPv4Address(sys.argv[1])))
