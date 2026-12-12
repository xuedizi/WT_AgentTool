# 阿里云轻量应用服务器部署指南

## 从发布用 Mac 更新现有实例

在项目根目录运行 `npm run deploy:aliyun`。有「未发布」条目时，命令会先运行语法检查和测试，再调用现有打包脚本升版。上传中断后，直接重跑命令即可复用本次部署包。服务器会校验包的 SHA-256，启动临时容器验证新版本，备份 SQLite 后切换应用。如果应用或反向代理检查失败，会恢复上一版应用。房间数据、HTTPS 和语音中继使用现有配置。

- `npm run deploy:aliyun -- status` 查询正在运行的应用版本。
- `npm run deploy:aliyun -- verify` 核对线上版本及公网文件与现有部署包是否一致。
- 换用新 Mac 时，在确认 SSH 主机指纹后执行一次 `npm run deploy:aliyun -- setup`，用管理员账户授权。它生成本机专用密钥 `~/.ssh/ktv-aliyun-release`，在服务器上把此密钥限制为查询版本和发布 KTV 应用。日常发布直接使用该密钥。接收脚本升级后，重新执行一次 `setup` 安装。

## 首次部署实例

1. 在阿里云选择一台带公网 IP 的 Linux 轻量应用服务器，安装 Docker Engine 和 Compose v2。已有阿里云 ECS 也可以使用同一部署包。[Ubuntu 安装 Docker](https://docs.docker.com/engine/install/ubuntu/)
2. 使用域名时，将体验子域名的 A 记录指向实例公网 IPv4。也可以使用下方的「公网 IP 体验地址」。中国内地实例通过域名或 IP 对外提供网站服务都需满足备案要求。[阿里云域名解析与备案说明](https://help.aliyun.com/zh/simple-application-server/user-guide/register-and-resolve-domain-names) · [阿里云网站访问说明](https://help.aliyun.com/zh/ecs/support/what-do-i-do-if-i-cannot-access-a-website-hosted-on-an-instance)
3. 在轻量实例的「防火墙」中检查 TCP 80、443 入站规则。使用 ECS 时在实例关联的安全组中检查入方向规则。操作系统防火墙也需允许这两个端口，供 Caddy 签发证书及处理 HTTPS 和 WebSocket 流量。[阿里云轻量服务器防火墙](https://help.aliyun.com/zh/simple-application-server/user-guide/manage-the-firewall-of-a-server)

发布前，先在项目根目录的 `CHANGELOG.md` 中写好「未发布」功能条目。以下打包命令成功时，补丁版本号会自动加一。上传时将 SSH 目标替换为实际实例；如需重新上传同一版本，直接复用已生成的部署包。

```sh
sh deploy/aliyun/package.sh
scp work/releases/ktv-demo.tar.gz 用户名@服务器公网IP:~/
```

登录实例后执行以下命令。首次启动前将 `KTV_DOMAIN` 设为实际域名，例如 `ktv.example.com`，仅填写主机名。后续更新保留原有的 `.env`。如已有可用的 TURN 服务，可在同一文件中设置 `TURN_URLS`、`TURN_SECRET` 和 `STUN_URLS`，供手机跨网络通话使用。

```sh
cd ~
tar -xzf ktv-demo.tar.gz
cd ktv-demo
test -f .env || (umask 077 && echo 'KTV_DOMAIN=ktv.example.com' > .env)
nano .env
docker compose up -d --build
docker compose ps
```

用浏览器打开 `https://实际域名/`，登记测试邮箱、选择造型、创建房间。将房内生成的邀请链接用另一个浏览器或手机打开，确认两端能看到同一房间的成员。体验首页可重复分享，房间邀请有效期为 24 小时。跨网络语音用 Wi-Fi 和移动数据两端分别开麦验证。

Caddy 自动申请和续期 HTTPS 证书，同时代理页面、API 和 WebSocket。证书签发问题可用 `docker compose logs caddy` 检查。应用运行单个 Node 进程，SQLite 和证书分别保存在 Docker 命名卷。更新时在原目录解压新包并运行 `docker compose up -d --build`，保留数据卷。[Caddy HTTPS 配置条件](https://caddyserver.com/docs/automatic-https)

## Wi-Fi 与移动网络之间的真人语音

使用现有 TURN 服务时，在 `.env` 设置其地址和共享密钥即可。要在同一台 Linux 实例自建中继，在阿里云安全组或轻量防火墙以及启用的系统防火墙放行入站 UDP 3478、TCP 3478 和 UDP 49160–49200。3478 供客户端连接，后一段 UDP 端口供中继传输音频。公网 IPv4 应映射到脚本检测到的默认出口网卡，且保留中继端口号。[coturn 网络配置](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf)

在部署目录运行以下命令，将参数换成实例公网 IPv4。已有部署可以从 Mac 单独上传 `enable-voice.py`。脚本在服务器本地生成共享密钥，并写入 Compose 自动读取的覆盖文件。应用重建容器时，当前房间的 WebSocket 会短暂重连。

```sh
python3 enable-voice.py 实例公网IPv4
docker compose config --quiet && docker compose up -d turn app
docker compose ps
```

两台设备通过同一邀请链接进入包厢，一台连 Wi-Fi，一台用移动网络，双方点「声音设置 → 开麦」并授权。验收中继时，在部署目录执行 `TURN_FORCE_RELAY=1 docker compose up -d app`，刷新两端并确认双向能听见；结束后执行 `TURN_FORCE_RELAY=0 docker compose up -d app` 恢复允许直连。故障时用 `docker compose logs --tail=40 turn` 检查服务。共享密钥保存在部署目录的私有子目录 `.ktv-turn`，由应用向已进房玩家签发临时凭据。

## 公网 IP 体验地址

已有部署可以仅更新 `compose.yaml` 和 `Caddyfile.ip`。在部署目录的 `.env` 中将 `KTV_DOMAIN` 改成实例的真实公网 IPv4，再添加一行 `KTV_CADDYFILE=./Caddyfile.ip`。保留现有 TURN 等配置。用普通用户登录时，按需在 Docker 命令前加 `sudo`。

```sh
docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose up -d
docker compose logs --tail=60 caddy
```

若校验提示无法识别 `profile`，运行 `docker compose pull caddy` 后重新校验。Caddy 使用 Let's Encrypt 的短期 IP 证书并自动续期，需保持公网 TCP 80、443 可达。签发成功后，用手机移动网络打开 `https://实际公网IPv4/` 验证登录和建房。[Let's Encrypt IP 证书](https://letsencrypt.org/2026/01/15/6day-and-ip-general-availability)
