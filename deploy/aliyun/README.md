# 阿里云轻量应用服务器部署指南

## 从发布用 Mac 更新现有实例

在项目根目录运行 `npm run deploy:aliyun`。有「未发布」条目时，命令会先运行语法检查和测试，再调用现有打包脚本升版。上传中断后，直接重跑命令即可复用本次部署包。服务器会校验包的 SHA-256，启动临时容器验证新版本，备份 SQLite 后切换应用。如果应用或反向代理检查失败，会恢复上一版应用。房间数据、HTTPS 和语音中继使用现有配置。

- `npm run deploy:aliyun -- status` 查询正在运行的应用版本。
- `npm run deploy:aliyun -- verify` 核对线上版本及公网文件与现有部署包是否一致。
- 换用新 Mac 时，在确认 SSH 主机指纹后执行一次 `npm run deploy:aliyun -- setup`，用管理员账户授权。它生成本机专用密钥 `~/.ssh/ktv-aliyun-release`，在服务器上把此密钥限制为查询版本和发布 KTV 应用。日常发布直接使用该密钥。接收脚本升级后，重新执行一次 `setup` 安装。

### 本地部署包保留规则

`npm run deploy:aliyun` 在确认线上版本和公网文件与本次部署包一致后，自动清理本机 `work/releases/` 下版本号更低的 `ktv-demo-主版本.次版本.补丁版本.tar.gz` 普通文件。最新包的固定名称 `ktv-demo.tar.gz` 和带版本号的名称通过硬链接共用一份磁盘空间。若只剩与项目版本匹配的版本包，脚本可直接复用，发布成功后会恢复固定名称。

单独打包、查询、验证或发布失败都不会触发清理。清理会跳过符号链接、目录和其他文件，不影响服务器回滚文件或数据库备份。若部署期间固定包名被替换，或同版本文件已指向另一份包，脚本会保留旧包并告警。线上发布结果不受本地清理失败影响。排除冲突后可重新运行发布命令，同版本通过校验后也会清理。

### 发布空间检查

接收端按应用用户可用空间计算，上传、展开文件、构建和切换前为运行服务预留至少 512 MiB，构建前另留待构建文件总量三倍的空间。上传包校验解包后即移除临时压缩包。该检查适用于应用、Docker 和房间数据共用系统盘的部署。若空间不足，先检查磁盘、容器日志及 SQLite 完整性，再决定扩容或清理。禁止用删除数据卷或覆盖数据库的方式腾出空间。若历史备份静态文件已做硬链接去重，恢复时先复制到独立目录，不原地改写备份。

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

## LiveKit 自托管切换

当前应用的生产模式默认使用 LiveKit。仅有应用发布密钥时不能更改 Compose、代理和云防火墙。需先由有管理权限的会话在现有实例准备基础设施，保留原应用和数据库。使用服务器自己的公网 IPv4 和现用的 Caddyfile 名称。管理端口 7880 仅在 Docker 内网使用，公网只代理同源 HTTPS/WSS 下的 RTC 信令。开放 TCP 7881、UDP 7882 作为媒体端口，保留现有 HTTPS、SSH 和 TURN 规则。参阅 [LiveKit 端口表](https://docs.livekit.io/transport/self-hosting/ports-firewall/)及 [1.14.1 配置](https://github.com/livekit/livekit/blob/v1.14.1/config-sample.yaml)。

1. 在部署目录备份当前 Compose 覆盖文件及其链接目标，核对磁盘、容器、端口占用和防火墙。提前拉取 livekit/livekit-server:v1.14.1。将本版 enable-livekit.py 通过管理会话放入该目录。脚本支持无覆盖文件或项目生成的 TURN 覆盖链接，遇到自定义配置会拒绝覆盖。
2. 使用下列命令生成密钥、验证配置并启动 SFU 与代理。域名配置使用 Caddyfile 代替 Caddyfile.ip。保持现有应用运行。生成器复用原 TURN 设置，后续变更须合并到覆盖文件。不要输出展开后的 Compose 配置或容器环境。私有目录 .ktv-livekit 不进入应用包、源码库或站点。

```sh
python3 enable-livekit.py 实例公网IPv4 Caddyfile.ip livekit
docker compose config --quiet
docker compose up -d --no-deps livekit
docker compose run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose up -d --no-deps --force-recreate caddy
```

3. 确认网站可用，公网 /rtc 拒绝无凭据请求。使用模拟身份验证公网双向媒体后从发布机执行 npm run deploy:aliyun。接收器只更新应用，临时容器不继承线上配置。正式应用启动时会用一次性媒体房间验证授权和撤权，失败会使应用健康检查失败。切换后刷新所有旧页面，主动点击收听或开麦。核对 /v2/voice-transport.js、/vendor/livekit-2.26.3.js 与线上版本，检查拒麦、离房、换页、双向收发和旧授权拒绝。
4. 回退时先限制新的语音加入，结束本实例的 SFU，生成 Mesh 配置，再重建代理和应用。不要覆盖 SQLite。回退后所有成员刷新页面。重新启用前，在没有活跃 SFU 的状态下将 .ktv-livekit/keys.json 移到受控的私有备份目录再生成新密钥，避免重启后旧授权复用。

```sh
docker compose stop livekit
python3 enable-livekit.py 实例公网IPv4 Caddyfile.ip mesh
docker compose config --quiet
docker compose up -d --no-deps --force-recreate caddy app
```

运行时 KTV_VOICE_TRANSPORT 取 livekit 或 mesh。LIVEKIT_URL 为浏览器端 WSS 根地址，LIVEKIT_API_URL 为同实例的内网管理地址，LIVEKIT_API_KEY、LIVEKIT_API_SECRET 只注入服务端。应用与 SFU 时钟须同步。不要对 /rtc 记录含查询参数的请求或转发 Cookie。无需 Redis、录制、转码或机器人。单实例重启会中断媒体，业务断连会停麦。默认回退以整实例为单位。切换期间不要同时运行第二份使用同一业务数据库的应用。

## 可选的百炼 AI 语音

只使用北京地域的 `qwen3.8-omni-flash-realtime`。[核对免费额度](https://help.aliyun.com/zh/model-studio/new-free-quota/)并确认目标模型「免费额度用完即停」已开启且配置已生效后，才在服务端私有环境配置以下四个必填项和可选的备用密钥。

| 变量 | 服务端用途 |
|---|---|
| KTV_SOFA_CHAT | 默认 `preset`，选择 `bailian` 后可在网页切换两种模式 |
| KTV_BAILIAN_WORKSPACE | 北京地域业务空间 ID，仅 ID，不填网址 |
| DASHSCOPE_API_KEY | 对应空间的私有 API Key |
| KTV_FREE_TIER_VERIFIED | 管理员确认上述保护已生效后填写完整模型 ID `qwen3.8-omni-flash-realtime` |
| KTV_BAILIAN_FALLBACKS | 可选，按顺序填写 `业务空间ID:密钥`，多组用英文逗号分隔。仅接受北京业务空间 ID，不填 URL。逐空间核实免费保护、模型权限和语音处理授权 |
| DASHSCOPE_FALLBACK_KEYS | 兼容旧版，同一主空间的备用密钥。仅在 KTV_BAILIAN_FALLBACKS 为空时读取 |

从 0.1.38 迁移时，把备用密钥逐一配对后从原变量移除，保留首选配置。无效配对跳过，重复密钥采用首个有效配对。退回旧版时只保留同空间密钥，禁止向其他空间试发凭据。更新后在独立进程模拟额度耗尽，核对每次握手的空间与密钥配对，不打印鉴权头。

应用无法代查或改变云端计费开关。任一必填项缺失则仅预设。配置变更需重建应用容器才能生效。既有接收脚本仅替换 app，需单独核对在线 Compose 的 app.environment 传入以上变量，保留现有语音、数据库和代理配置。密钥不入发布包，禁止输出完整容器环境。退出试用时改回 `preset` 并撤去密钥及确认值。
