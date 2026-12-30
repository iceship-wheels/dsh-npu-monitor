# NPU 占用监控（DSH 插件）

主区域里的独立 Ascend NPU 看板：经 SSH 在节点上采集 `npu-smi info`，按集群分组显示每张卡的 AICore 占用与 HBM 用量；同时在页面底部提供 `/server_info`、`/metrics`、`/flush_cache` 三个只读/运维查询。打开看板会自动采集，每张节点卡片也可以单独刷新。

每张卡片有独立的 **10 分钟监控租期**：超过 10 分钟没有操作（点该卡片的刷新）就不再轮询它；所有卡片都停止后没有任何后台请求。Host 侧不挂任何定时器。各卡片的截止时间和末次快照会持久化到浏览器 `localStorage`，插件重载或页面刷新后接着剩余时间继续，不会把 10 分钟重新计时。

## 安装

本插件是 DSH 的本地 bundle 插件（Host + Client 两半，通过 `cordis.patch.yml` 注册）：

1. 把本目录放到 profile 能解析的位置，任选其一：
   - 在 profile 的 `package.json` 里加一条 `"@local/npu-monitor": "link:<本目录绝对路径>"`，然后重新安装依赖；
   - 或直接把目录拷进 profile 的 `node_modules/@local/npu-monitor`。
2. 把 `@local/npu-monitor` 加进 profile 的 `dsh.profile.bundles`。
3. 复制 `nodes.example.json` 为 `nodes.json` 并填入自己的节点（见下文），然后重启 DSH。

Client 半边依赖 DSH 的 `sidebar.panellist` 与根作用域 `main` slot；Host 半边优先使用 Connection Fetch 注册路由，没有该服务时回退到 `ctx.webServer`。

> 发布到 registry 时建议把包名改成不带 `@local/` 作用域的名字，并同步 profile 里的依赖与 bundle 条目。

## 使用

- 在左侧导航的插件入口中点击「NPU 占用」，在主区域打开看板。
- 页头显示页面标题与仅在全部停止时出现的停止原因/时间，以及「全部刷新」按钮（全部停止时高亮为主按钮，方便一键恢复全部节点监控）；首次采集时展示与卡片布局一致的静态骨架屏。首次打开看板（没有已保存的租期）会给全部卡片各开启 10 分钟监控；插件重载或页面刷新后沿用已保存的租期（见下文「持久化」）；从其它主页面切回来时，如果所有卡片都已停止，会重新开启全部卡片。
- 每张节点卡片都有单节点刷新图标按钮，悬停可查看目标及作用，刷新期间禁用并通过 `aria-busy` 提示状态。点击后只采集该节点并合并结果，不覆盖其它卡片，同时只重置**该卡片自己**的 10 分钟计时，不影响其它卡片。轮询请求与单节点请求按序号双向合并，任何较旧响应都不会覆盖较新的卡片结果。
- 单节点请求失败时，错误显示在对应卡片上，不影响其它节点；没有卡片可用的全局采集错误会提供「重试」入口。
- 打开看板时立即采集全部节点，之后固定每 8 秒自动刷新仍在 10 分钟窗口内的卡片；某张卡片超过 10 分钟无操作就不再被轮询（请求里不再包含它），保留末次快照。模型信息缓存 10 秒。
- 某张卡片到期后保留末次快照（柱图、HBM、均值与工作负载都继续完整可读），并以低饱和灰化区分实时与历史数据（不改变字重，避免布局抖动），同时保持卡片右上角的刷新按钮清晰可点。仅当部分卡片仍在运行而个别卡片已暂停时，才在该卡片旁显示「已暂停」例外提示；全部停止时由页头统一提示一次。点该卡片「刷新」只恢复这一张卡片，点页头「全部刷新」可一次性恢复全部节点。切换到其它主页面不会中断计时；到期或插件卸载会取消相应在途请求并清理计时器。
- 看板宽度随主区域自适应，内容最大宽度 1440px。节点卡片使用响应式网格：空间足够时并排，空间不足时单列；芯片柱图和文字均允许收缩、换行。
- 每张节点卡片顶部显示机器名、平均 AICore/HBM（以字号和字重建立层级）和单节点刷新图标；中部为直角矩形芯片柱图，柱高对应 AICore，柱下细条按比例显示每张芯片的 HBM 占用（≥90% 转为暖琥珀色提醒），悬停可查看每芯片精确数据。卡片间距和图柱高度保持紧凑，便于在笔记本屏同时浏览全部节点。
- 单卡刷新时仅高亮该卡片的 1px 边框并旋转刷新图标，不使用炫光渐变或装饰性动效。系统开启“减少动态效果”时禁用过渡与旋转动画。
- 有在跑的 sglang 时，卡片底部以单条细分割线列出无嵌套边框的权重名、容器名、等宽 PID、运行时长和复制按钮。宿主侧的 `docker exec ... python3 -m sglang.launch_server ...` 包装进程会重复容器内的命令行，采集时会被过滤掉，只统计容器内真实的服务进程（避免同一服务显示成两条）。**权重名取 `--model-path` 对应的宿主机目录名**：容器里的路径往往是 bind 挂载点，采集时会读 `docker inspect` 的挂载表把它还原成宿主机路径，显示末级目录名；进程不在容器里或挂载对不上时，退回 `--model-path` 自身的末级目录名。悬停该标签会显示 `served_model_name` 与完整的宿主机路径。采集通过 `ssh` 执行只读命令，不在节点上放脚本或写文件。
- 某台机器解析失败时只在该卡片上显示原因，不影响其它节点。

### 持久化

- 保存在浏览器 `localStorage` 的 `npu-monitor:leases` 里：每张卡片的**绝对截止时间**（epoch 毫秒）、已知卡片 id 列表和**末次快照**。
- 插件重载、页面刷新或完整刷新 GUI 后：仍在窗口内的卡片按**剩余时间**继续轮询并立即刷新一次；已过期的卡片保持停止、不重新计时，但立刻显示上次快照；如果所有卡片都已过期，则保持停止状态，直到点某张卡片的「刷新」。
- 卸载期间时间照常流逝：重载时按保存的绝对截止时间判断，不会因为重新加载而续期。
- 只有在没有已保存租期（首次使用、清空站点数据或换了 origin）时，打开看板才会给全部卡片各开启一轮 10 分钟监控。
- 刷新中的请求、错误横幅和底部输出缓冲区的查询历史不持久化；SSH 采集本身仍由 Host 在请求到来时执行，Host 不挂定时器。

### SGLang 服务：`/server_info`、`/metrics`、`/flush_cache`

页面底部是扁平无外框的 SGLang 服务区，结构与上方集群一致：标题行左侧为标题、右侧为「清空输出」按钮；下方一行左对齐放置「服务器」「管理密钥」输入框和「查询配置 / 查询指标 / 清空缓存」三个明确动作按钮（有副作用的「清空缓存」使用克制的琥珀色文字与边框区分）。悬停按钮会显示实际执行的 SSH + curl 命令，随当前 IP/端口实时变化。

- **目标留空时用第一个节点**：`nodes.json` 的第一条记录即默认目标，端口默认 `8000`；下拉列表除记住最近用过的 `IP:port` 外，还会自动列出当前在线节点（优先展示运行中 SGLang 服务的节点及其模型名）。
- **查询经 SSH 在节点上执行**：DSH 宿主机可能没有到节点网段的直连路由，所以 Host 先把 IP 按 `nodes.json` 映射到 SSH 别名（`label` / `id` → `ssh`），再在节点上执行 `curl http://<IP>:<端口>/…`。未配置别名的 IP 回退为 `root@<IP>`，只有当本机 `ssh` 配置能路由它时才可用。
- **结果默认展示最近 3 条**：最多保留 20 条，超出部分可通过「显示更多」展开；右上角「清空输出」可一次性清空。空值的 `/server_info` 字段与空分组会自动隐藏，并以无边框双列网格排布；`/metrics` 的关键指标以无边框多列网格展示，原始指标超出 160 行时支持点击「显示更多」展开。
- 管理密钥可选：留空时使用 Host 侧的占位默认值（`123`，仅示例）。真实部署请填入自己的 `--api-key`；密钥只经 stdin 传给远端命令，不进 argv、不落盘。
- 连接失败、端口无服务（`E_NO_SERVER`）、HTTP 非 200、解析失败都会在缓冲区内显示具体原因。

#### `/server_info`

每条结果按 8 个分组展示：

| 分组 | 字段 |
| --- | --- |
| 模型与部署 | `model_path`、`tokenizer_path`、`served_model_name`、`quantization`、`dtype`、`kv_cache_dtype`、`context_length`、`device`、`host:port`、`weight_version`、uptime |
| 并行配置 | `tp_size`/`pp_size`/`dp_size`、`ep_size`、`attn_dp_size`、`world_size` |
| 内存与批处理 | `mem_fraction_static`、`max_running_requests`、`max_total_tokens`、`chunked_prefill_size`、`max_prefill_tokens`、`page_size` |
| 后端与优化 | `attention_backend`、`sampling_backend`、`grammar_backend`、`disable_cuda_graph`、`trust_remote_code` |
| 投机解码 | `speculative_algorithm`、`speculative_num_steps`、`speculative_num_draft_tokens`、`speculative_draft_model_path` |
| 分层缓存 | `enable_hierarchical_cache`、`hicache_ratio`、`hicache_io_backend`、`hicache_mem_layout` |
| PD 分离 | `disaggregation_mode`、`disaggregation_transfer_backend`、`disaggregation_bootstrap_port` |
| 运行时 | `internal_states`（rank 数）、0 卡摘要（吞吐/并发/KV 显存/权重显存/剩余显存/容量）、`startup_time` 各阶段耗时、`enable_metrics`、`watchdog_timeout` |

- uptime 优先取 `/server_info` 的 `uptime_seconds`；该字段为 0 或缺失时，回退到服务进程的 `ps -o etimes=`，来源会在结果中标注（`server_info` / `process`）。

#### `/metrics`

- 与 `/server_info` 同一个目标、同一条 SSH 通道，在节点上 `curl http://<IP>:<端口>/metrics`；该端点不是 admin 路由，不需要管理密钥。
- 结果分两块：

  | 区块 | 内容 |
  | --- | --- |
  | 运行时指标 | 生成吞吐、token 占用、运行中/排队请求、前缀缓存命中率、已用 token、prompt/生成 token 累计、请求累计、被撤回请求、首 token / token 间隔 / 端到端时延均值 |
  | 全部指标 | 折叠的原始暴露内容（`名字{标签} 值`，等宽字体，最多 160 行，超出显示剩余行数） |

- 聚合规则：计数器与 gauge **按标签累加**；比率类（`token_usage`、`cache_hit_rate`）取**最大值**并按百分比显示；直方图没有单值样本，其均值由 `_sum / _count` 得出。
- 服务端未开启指标时 `/metrics` 返回 404，界面会提示「启动时需加 `--enable-metrics`」（`E_NO_METRICS`）。
- `NaN` / `+Inf` / `-Inf` 原样保留，不做数值化。

#### `/flush_cache`

- `POST /flush_cache` 清 radix cache。`targets` 支持逗号分隔的 `ip:port` 列表，一次刷新 PD 分离的 prefill 与 decode 两端；每个目标独立报告结果。
- 需要正确的管理密钥；403 会提示「管理密钥不正确或未配置」。密钥走 POST body，不进 URL。

- 看板支持可选的 `proxyHealthUrl`（放在 `nodes.json` 对象形式的顶层，或通过环境变量 `NPU_MONITOR_PROXY_HEALTH_URL` 设置）：采集前快速探测本地代理健康状态与路由，区分 **VPN 未连接**（`E_ROUTE`）、**本地代理异常/连接池已满**（`E_PROXY`）、**认证/主机密钥失败**（`E_AUTH`）和普通 **SSH 超时/故障**，避免把代理故障误报成「VPN 未连接」。
- 每个集群标题右侧提供一键「刷新」按钮，一次请求（`/snapshot?nodes=...`）刷新该集群全部节点并重置它们的 10 分钟租期。
- 查询 `/server_info`、`/metrics`、`/flush_cache` 改为单次 `curl -w` 获取正文与 HTTP 状态码，减少远端重复请求；失败详情直接显示在卡片下方，不再只藏在 tooltip 里。

## 配置节点：`nodes.json`

`nodes.json` 与 `index.js` 同目录，**每次请求都会重新读取**，改完不需要重启。真实清单不入库（见 `.gitignore`），仓库里只有占位示例：

```bash
cp nodes.example.json nodes.json
```

支持数组形式，也支持带可选 `proxyHealthUrl` 的对象形式：

```json
{
  "proxyHealthUrl": "http://127.0.0.1:10809/status",
  "hosts": [
    { "id": "node-1", "label": "192.0.2.10",   "ssh": "npu-1", "cluster": "a3", "command": "timeout 10 npu-smi info" },
    { "id": "node-2", "label": "192.0.2.11",   "ssh": "npu-2", "cluster": "a3", "command": "timeout 10 npu-smi info" },
    { "id": "node-3", "label": "198.51.100.5", "ssh": "npu-3", "cluster": "a5", "command": "timeout 10 npu-smi info" },
    { "id": "node-4", "label": "198.51.100.6", "ssh": "npu-4", "cluster": "a5", "command": "timeout 10 npu-smi info" }
  ]
}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 唯一标识，卡片内部使用 |
| `label` | 卡片显示名，缺省用 `ssh`；写成 IP 才能被 `/server_info` 的 IP 反查命中 |
| `ssh` | 本机 OpenSSH 主机别名（`ssh <别名>` 能免密登录）；**必填** |
| `command` | 远端采集命令，缺省 `npu-smi info`；建议保留 `timeout 10` 包裹 |
| `cluster` | 可选，看板的分组键（如 `a3` / `a5`）；缺省 `other`。**分组只看这个字段**，不再从 IP 推断 |

新增节点前请确认隧道/VPN 已连通、`ssh <别名> 'npu-smi info'` 能直接返回，且输出是标准表格或 `| NPU-ID | AICore(%) | HBM-Usage(MB) |` 转换表。

`nodes.json` 写错、为空或缺失时，看板顶部会显示「nodes.json 配置有误」并给出对应提示，不会静默显示旧列表；节点列表为空时看板没有卡片，但仍可以手动用输出缓冲区查询。

### 集群分组与互斥路由

同一份配置可以包含多组节点（`cluster` 相同即一组），用于"两条路由同一时刻只能通一条"的场景（例如两个网段各走一个 VPN）：

- 正常时每组标题右侧显示 `N/M 在线` 与一键「刷新」按钮，组内是各节点卡片。
- 某个组全部因路由不可达（`E_ROUTE`）失败时显示 `VPN 未连接`、路由提示和紧凑的节点胶囊列表（可单独点击尝试刷新），避免纵向堆叠大量重复的错误卡片。
- 某个组因本地代理不可用或连接池已满（`E_PROXY`）失败时显示 `本地代理异常` 和具体原因，不会误报为 VPN 未连接。
- 某个组因其它 SSH/认证/超时问题全部失败时显示 `0/M 在线` 并保留每张卡片的具体错误详情。
- 部分成功时仍逐个显示卡片，失败的那台单独报错。

切换路由后点集群「刷新」或单张卡片「刷新」即可，不需要重开插件。

### npu-smi 输出格式

同一份解析同时支持两种布局：

- **A3 / 910C**：`NPU ID` 列是 `NPU-ID Die-ID`（`0 0`、`0 1`），占用率与 HBM 在**下一行**；卡片号按 Phy-ID = `NPU × 每 NPU die 数 + die` 计算。
- **A5 / Ascend950**：每张卡占两行，第一行是 `NPU ID | Name | Health | Power/Temp/Hugepages`，下一行 NPU ID 留空、给出 `NPU Util / Memory / HBM`；`NPU N` 就是一张卡。

A5 的 `NPU Util` 在空闲时为 0，因此「AICore 0%」是正常的，HBM 仍会照常显示。

## 实现

- Host（`index.js`）：注册 `GET /api/npu-monitor/snapshot`、`/server-info`、`/metrics`、`POST /flush-cache`，仅在请求到来时执行。快照经 SSH 并发采集各节点的 `npu-smi info` 与 sglang 模型/容器/进程信息（`@PS` 进程、`@DC` 容器、`@CG` pid→容器、`@DM` 容器挂载表，用于把模型路径还原成宿主机权重目录）；`/snapshot?node=<id>` 只采集一张卡片，`/snapshot?nodes=<id1>,<id2>` 只采集这些卡片（不在参数里的节点不会被 SSH 采集）；响应始终带 `allNodeIds`，供 Client 识别被移出 `nodes.json` 的卡片。服务配置查询按 IP 解析 SSH 别名后，在节点上 `curl http://<ip>:<port>/server_info` 并同时读服务进程 uptime，解析并裁剪模型/并行/内存/后端/运行时字段与 0 卡摘要。Host 侧没有定时器。
- Client（`client.js`）：通过 `sidebar.panellist` 注册启动入口，通过 `main` keyed slot 注册独立看板；Client 为每张卡片维护独立的 10 分钟租期，自动轮询只请求仍在窗口内的节点（`/snapshot?nodes=id1,id2`），并管理采集周期、单节点结果合并、请求取消和卸载清理。租期截止时间与末次快照持久化在 `localStorage` 的 `npu-monitor:leases`，store 创建时恢复、面板挂载时按剩余时间继续；`ctx.effect` 清理时只停掉内存里的计时器和在途请求，不删除保存的租期。底部常驻的「输出缓冲区」提供 IP/端口输入与三个查询按钮，把结果渲染成字段列表、指标块或状态行。可见文字走 `ctx.locale`，界面使用 DSH 主题令牌。
- 自动扫描：看板挂载时开启一轮（有已保存租期时改为恢复并继续）；页面若被宿主隐藏而不是卸载，则用 `IntersectionObserver` 在重新可见且上一轮已结束时再开启一轮。已有监控在计时时跳过，不再提供自动扫描开关或对应的 `localStorage` 状态。

## 注意

- 只在 DSH 宿主机运行；依赖本机 `ssh` 能直连节点别名（可配合 `ProxyCommand`/隧道），不需要在节点上安装任何东西。
- 10 分钟上限与固定 8 秒轮询是产品约束，不是配置项；需要某张卡片继续轮询就点它的「刷新」。
- 租期状态按浏览器 origin 存在 `localStorage`：如果 DSH 的 Web GUI 端口变化、换浏览器或清空站点数据，会被视为没有已保存租期的新会话（打开看板即全部重新计时）。
- `DEFAULT_ADMIN_KEY = '123'` 只是占位示例值，请按自己的部署修改或用界面上的输入框覆盖。

## 许可证

[MIT](LICENSE) © 2026 iceship-wheels
