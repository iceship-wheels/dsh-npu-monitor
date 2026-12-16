# NPU 占用监控（DSH 插件）

主区域里的独立 Ascend NPU 看板：经 SSH 在节点上采集 `npu-smi info`，按集群分组显示每张卡的 AICore 占用与 HBM 用量；同时在页面底部提供 `/server_info`、`/metrics`、`/flush_cache` 三个只读/运维查询。默认手动「开启监控」，也可以打开「打开时自动扫描」，让每次进入看板自动采集一轮。

轮询只在 **10 分钟监控租期**内进行，到点自动停止，之后没有任何后台请求；Host 侧不挂任何定时器。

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
- 页头是单行布局：左侧页面标题，右侧依次是「监控状态（运行中带绿点 / 剩余时间）」「刷新速率」「停止/开启监控」三个同高的控制项，一条细分隔线后是「打开时自动扫描」开关；全部在 32px 同一基线上对齐。窄屏时标题与操作区分两行，操作区两端对齐。
- 「打开时自动扫描」开关（`role="switch"`）默认关闭，状态存在浏览器 `localStorage`，刷新或重启 GUI 后保持不变。
  - 打开后：每次进入看板（首次点击加载，或从其它主页面切回来）都会重新开启一轮 10 分钟监控并立即采集；已经在计时的那一轮不会被重新计时。
  - 关闭后：进入看板不会自动采集，需要手动点「开启监控」。
  - 切换开关本身只决定下次进入时的行为，不启动或停止当前这一轮。
- 点「开启监控」立即采集。前 1 分钟每 2 秒刷新，1–5 分钟每 4 秒，5–10 分钟每 8 秒，10 分钟到点停止；模型信息缓存 10 秒。
- 状态区显示剩余时间和当前速率。点击速率按钮会重置 10 分钟计时并立即刷新。
- 10 分钟到点自动停止并保留末次快照。切换到其它主页面不会中断监控，回来后接着显示剩余时间和最新快照；手动停止、倒计时结束或插件卸载会取消在途请求并清理计时器。完整刷新 GUI 会重置监控会话。
- 看板宽度随主区域自适应，内容最大宽度 1440px。节点卡片使用响应式网格：空间足够时并排，空间不足时单列；芯片柱图和文字均允许收缩、换行。
- 每张节点卡片顶部显示机器名及平均 AICore/HBM；中部为芯片柱图，柱高对应 AICore，柱下色条表示 HBM 是否超过 20%，悬停可查看每芯片精确数据。
- 有在跑的 sglang 时，卡片下方显示 `容器名 · 权重名`、PID、运行时长和复制按钮。**权重名取 `--model-path` 对应的宿主机目录名**：容器里的路径往往是 bind 挂载点，采集时会读 `docker inspect` 的挂载表把它还原成宿主机路径，显示末级目录名；进程不在容器里或挂载对不上时，退回 `--model-path` 自身的末级目录名。悬停该标签会显示 `served_model_name` 与完整的宿主机路径。采集通过 `ssh` 执行只读命令，不在节点上放脚本或写文件。
- 某台机器解析失败时只在该卡片上显示原因，不影响其它节点。

### 输出缓冲区：`/server_info`、`/metrics`、`/flush_cache`

页面底部是常驻的输出缓冲区，标题右侧是「IP / 端口」输入框、「管理密钥」输入框和三个按钮；悬停按钮会显示实际执行的 SSH + curl 命令，随当前 IP/端口实时变化。

- **目标留空时用第一个节点**：`nodes.json` 的第一条记录即默认目标，端口默认 `8000`；输入框也会记住最近用过的 `IP:port` 作为下一次的初值。
- **查询经 SSH 在节点上执行**：DSH 宿主机可能没有到节点网段的直连路由，所以 Host 先把 IP 按 `nodes.json` 映射到 SSH 别名（`label` / `id` → `ssh`），再在节点上执行 `curl http://<IP>:<端口>/…`。未配置别名的 IP 回退为 `root@<IP>`，只有当本机 `ssh` 配置能路由它时才可用。
- **结果是累积的历史记录**：每次查询在缓冲区顶部新增一条（新的在上），最多保留 20 条；右上角「清空」才会一次性清空。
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

## 配置节点：`nodes.json`

`nodes.json` 与 `index.js` 同目录，**每次请求都会重新读取**，改完不需要重启。真实清单不入库（见 `.gitignore`），仓库里只有占位示例：

```bash
cp nodes.example.json nodes.json
```

```json
[
  { "id": "node-1", "label": "192.0.2.10",   "ssh": "npu-1", "cluster": "a3", "command": "timeout 10 npu-smi info" },
  { "id": "node-2", "label": "192.0.2.11",   "ssh": "npu-2", "cluster": "a3", "command": "timeout 10 npu-smi info" },
  { "id": "node-3", "label": "198.51.100.5", "ssh": "npu-3", "cluster": "a5", "command": "timeout 10 npu-smi info" },
  { "id": "node-4", "label": "198.51.100.6", "ssh": "npu-4", "cluster": "a5", "command": "timeout 10 npu-smi info" }
]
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

- 正常时每组标题右侧显示 `N/M 在线`，组内是各节点卡片。
- 某个组**全部失败**时不铺开红色错误卡，只留一行 `VPN 未连接` 加提示（"当前路由此侧不可达；切换后点刷新。"），把可达的那组留在视野里。
- 部分成功时仍逐个显示卡片，失败的那台单独报错。

切换路由后点一次「刷新」即可，不需要重开插件。

### npu-smi 输出格式

同一份解析同时支持两种布局：

- **A3 / 910C**：`NPU ID` 列是 `NPU-ID Die-ID`（`0 0`、`0 1`），占用率与 HBM 在**下一行**；卡片号按 Phy-ID = `NPU × 每 NPU die 数 + die` 计算。
- **A5 / Ascend950**：每张卡占两行，第一行是 `NPU ID | Name | Health | Power/Temp/Hugepages`，下一行 NPU ID 留空、给出 `NPU Util / Memory / HBM`；`NPU N` 就是一张卡。

A5 的 `NPU Util` 在空闲时为 0，因此「AICore 0%」是正常的，HBM 仍会照常显示。

## 实现

- Host（`index.js`）：注册 `GET /api/npu-monitor/snapshot`、`/server-info`、`/metrics`、`POST /flush-cache`，仅在请求到来时执行。快照经 SSH 并发采集各节点的 `npu-smi info` 与 sglang 模型/容器/进程信息（`@PS` 进程、`@DC` 容器、`@CG` pid→容器、`@DM` 容器挂载表，用于把模型路径还原成宿主机权重目录）；服务配置查询按 IP 解析 SSH 别名后，在节点上 `curl http://<ip>:<port>/server_info` 并同时读服务进程 uptime，解析并裁剪模型/并行/内存/后端/运行时字段与 0 卡摘要。Host 侧没有定时器。
- Client（`client.js`）：通过 `sidebar.panellist` 注册启动入口，通过 `main` keyed slot 注册独立看板；Client 管理采集周期、倒计时、请求取消和卸载清理。底部常驻的「输出缓冲区」提供 IP/端口输入与三个查询按钮，把结果渲染成字段列表、指标块或状态行。可见文字走 `ctx.locale`，界面使用 DSH 主题令牌。
- 自动扫描：看板挂载时开启一轮（开关打开时）；页面若被宿主隐藏而不是卸载，则用 `IntersectionObserver` 在重新可见时再开启一轮。命中时若已有监控在计时则跳过。开关值存在 `localStorage` 的 `npu-monitor:auto-start`，不进 profile 配置。

## 注意

- 只在 DSH 宿主机运行；依赖本机 `ssh` 能直连节点别名（可配合 `ProxyCommand`/隧道），不需要在节点上安装任何东西。
- 10 分钟上限与 2s/4s/8s 分档是产品约束，不是配置项；需要更长时间就再点「重新开启」。
- `DEFAULT_ADMIN_KEY = '123'` 只是占位示例值，请按自己的部署修改或用界面上的输入框覆盖。

## 许可证

[MIT](LICENSE) © 2026 iceship-wheels
