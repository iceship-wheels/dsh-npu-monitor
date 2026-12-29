/**
 * @local/npu-monitor — Client half.
 *
 * A standalone dashboard in the layout's root-scoped `main` slot. Opening the
 * page immediately collects every node and gives each card its own ten-minute
 * polling lease. A card is polled every 8s until its lease expires; refreshing
 * one card renews only that card. The leases survive main-panel unmounts;
 * expiry and plugin disposal cancel the corresponding requests and timers.
 */
window.__ModuleLoader__.load({
  id: '@local/npu-monitor',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'npu-monitor'
    const PANEL_ID = 'npu-monitor'
    // Service-query defaults. The target field starts from the last used
    // IP:port; when it stays empty the host half queries the first node in
    // nodes.json, so no deployment-specific address is baked into the bundle.
    const DEFAULT_SERVICE_PORT = '8000'
    // Placeholder admin key, used when the field is empty. Point it at the
    // SGLang `--api-key` of your deployment, or type the key in the UI.
    const DEFAULT_ADMIN_KEY = '123'
    // Keep the most recent queries; older ones drop off the end.
    const SERVICE_HISTORY_LIMIT = 20
    // Remember the last few distinct IP:port targets for the suggestion list.
    const TARGET_RECENT_LIMIT = 8
    const TARGET_RECENT_KEY = 'npu-monitor:target-recents'
    const ADMIN_KEY_RECENT_KEY = 'npu-monitor:admin-key-recents'
    // Per-card lease deadlines and the last snapshot, so a client-plugin reload
    // or a full page refresh resumes the remaining leases instead of restarting
    // everyone's ten-minute window.
    const LEASE_STORAGE_KEY = 'npu-monitor:leases'
    const LEASE_MS = 10 * 60 * 1000
    // Startup always fetches immediately; subsequent polls use the slowest rate.
    const POLL_MS = 8000
    const FETCH_TIMEOUT_MS = 16000
    const ROUTE = 'api/npu-monitor/snapshot'
    const METRICS_ROUTE = 'api/npu-monitor/metrics'
    /** A /metrics exposition is long; show this many lines, then a count. */
    const METRICS_MAX_LINES = 160
    const ERROR_KEYS = {
      E_SPAWN: 'errSpawn',
      E_TIMEOUT: 'errTimeout',
      E_CANCEL: 'errCancel',
      E_OUTPUT: 'errOutput',
      E_SSH: 'errSsh',
      E_PARSE: 'errParse',
      E_PROXY: 'errProxy',
      E_ROUTE: 'errRoute',
      E_AUTH: 'errAuth',
    }

    const EN = {
      title: 'NPU usage',
      stop: 'Stop',
      refreshAll: 'Refresh all',
      refreshAllTitle: 'Refresh all nodes and restart every 10-minute timer',
      refreshingNode: 'Refreshing…',
      refreshNodeTitle: 'Refresh {host} only and restart its 10-minute timer',
      retry: 'Retry',
      retryTitle: 'Retry collection',
      started: 'Monitoring',
      loading: 'Collecting…',
      paused: 'Paused',
      updatedAt: 'Updated {time}',
      lastUpdatedAt: 'Last updated {time}',
      stoppedManual: 'Stopped manually',
      stoppedTimeout: 'Stopped automatically after 10 minutes without activity',
      copyPid: 'Copy PID',
      copied: 'Copied',
      uptime: 'up {time}',
      error: 'Collection failed',
      hostError: 'Connection failed',
      errSpawn: 'Could not start ssh; check that Windows OpenSSH is available',
      errTimeout: 'SSH collection timed out',
      errCancel: 'Collection cancelled',
      errOutput: 'npu-smi output is too large',
      errSsh: 'SSH connection failed',
      errParse: 'Could not parse npu-smi output; adjust command in nodes.json',
      errProxy: 'Local proxy unavailable or saturated',
      errRoute: 'Not reachable from the current VPN route',
      errAuth: 'SSH authentication or host key verification failed',
      nodesWarning: 'nodes.json is invalid; using the built-in node list',
      clusterA3: 'A3',
      clusterA5: 'A5',
      clusterOther: 'Other',
      clusterA3Title: 'A3 cluster',
      clusterA5Title: 'A5 cluster',
      clusterOnline: '{ok}/{total} online',
      clusterOffline: 'VPN not connected',
      clusterProxyError: 'Proxy error',
      clusterError: '{ok}/{total} online',
      clusterPaused: '{state} · Paused',
      refreshCluster: 'Refresh',
      refreshClusterTitle: 'Refresh all {cluster} nodes and restart their 10-minute timers',
      clusterHintA3: 'Not reachable from the current route; switch to the A3 side and refresh.',
      clusterHintA5: 'Not reachable from the current route; switch to the A5 side and refresh.',
      aicore: 'AICore',
      hbm: 'HBM',
      chip: 'chip {chip}',
      workloadUnknown: 'Model info unavailable',
      // Service config query (/server_info) and its output buffer.
      svcQuery: 'Service config',
      svcBusy: 'Querying…',
      svcQueryTitle: 'Query GET /server_info of the card-0 SGLang server (read-only)',
      svcTitleSsh: 'Run over SSH on the node:',
      svcLoading: 'Querying /server_info…',
      svcEmpty: 'No output yet.',
      svcBufferTitle: 'Output buffer',
      svcClear: 'Clear',
      svcErr: 'Query failed',
      svcVersion: 'version',
      svcUptime: 'uptime',
      svcModelPath: 'model_path',
      svcTokenizerPath: 'tokenizer_path',
      svcTp: 'tp_size',
      svcPp: 'pp_size',
      svcDp: 'dp_size',
      svcMemFrac: 'mem_fraction_static',
      svcMaxRunning: 'max_running_requests',
      svcMaxTotalTokens: 'max_total_tokens',
      svcChunked: 'chunked_prefill_size',
      svcAttn: 'attention_backend',
      svcSampling: 'sampling_backend',
      svcCudaGraph: 'disable_cuda_graph',
      svcInternal: 'internal_states',
      svcCard0: 'card 0',
      svcParallel: 'parallel',
      svcParallelTitle: 'tp_size (tensor parallel) · pp_size (pipeline parallel) · dp_size (data parallel)',
      svcRefreshed: 'Queried at {time}',
      svcDash: '—',
      svcTargetLabel: 'Server',
      svcTargetPlaceholder: 'IP:port (empty = first node in nodes.json)',
      svcRecentTitle: 'Recently used',
      svcActiveNodes: 'Active nodes',
      svcRecentEmpty: 'No history yet',
      svcNoFields: 'No populated fields.',
      svcRecentKeysTitle: 'Recent admin keys',
      svcAdminKeyLabel: 'Admin key',
      svcAdminKeyPlaceholder: 'SGLANG_ADMIN_API_KEY (optional)',
      svcFlushTitle: 'POST /flush_cache on this target (needs the admin key)',
      svcFlushing: 'Flushing…',
      svcFlushFailed: 'Cache flush failed',
      svcFlushed: 'Cache flushed',
      svcHistoryCount: '{count} result(s)',
      svcSecModel: 'Model & deployment',
      svcSecParallel: 'Parallelism',
      svcSecMem: 'Memory & batching',
      svcSecBackend: 'Backends & optimisation',
      svcSecSpec: 'Speculative decoding',
      svcSecCache: 'Hierarchical cache',
      svcSecPd: 'PD disaggregation',
      svcSecRuntime: 'Runtime',
      svcServedName: 'served_model_name',
      svcQuant: 'quantization',
      svcDtype: 'dtype',
      svcKvDtype: 'kv_cache_dtype',
      svcContextLen: 'context_length',
      svcDevice: 'device',
      svcHostPort: 'host:port',
      svcWeightVer: 'weight_version',
      svcEp: 'ep_size',
      svcAttnDp: 'attn_dp_size',
      svcWorld: 'world_size',
      svcMaxPrefill: 'max_prefill_tokens',
      svcPageSize: 'page_size',
      svcGrammar: 'grammar_backend',
      svcTrustRemote: 'trust_remote_code',
      svcSpecAlgo: 'speculative_algorithm',
      svcSpecSteps: 'speculative_num_steps',
      svcSpecTokens: 'speculative_num_draft_tokens',
      svcSpecPath: 'speculative_draft_model_path',
      svcHiCache: 'enable_hierarchical_cache',
      svcHiRatio: 'hicache_ratio',
      svcHiIo: 'hicache_io_backend',
      svcHiLayout: 'hicache_mem_layout',
      svcPdMode: 'disaggregation_mode',
      svcPdBackend: 'disaggregation_transfer_backend',
      svcPdBootstrap: 'disaggregation_bootstrap_port',
      svcStartup: 'startup_time',
      svcMetrics: 'enable_metrics',
      svcWatchdog: 'watchdog_timeout',
      // /metrics (Prometheus) query.
      svcMetricsTitle: 'Query GET /metrics of this server (Prometheus text, read-only)',
      svcMetricsLoading: 'Querying /metrics…',
      svcMetricsRuntime: 'Runtime metrics',
      svcMetricsAll: 'All metrics · {count} names',
      svcMetricsMore: '{count} more lines hidden',
      svcMetricsSamples: '{count} samples',
      mThroughput: 'gen throughput',
      mTokenUsage: 'token usage',
      mRunning: 'running reqs',
      mQueue: 'queued reqs',
      mCacheHit: 'cache hit rate',
      mUsedTokens: 'used tokens',
      mPromptTokens: 'prompt tokens',
      mGenTokens: 'generation tokens',
      mRequests: 'requests',
      mRetracted: 'retracted reqs',
      mTtft: 'TTFT mean',
      mItl: 'ITL mean',
      mE2e: 'e2e latency mean',
    }

    const ZH = {
      title: 'NPU 占用',
      stop: '停止',
      refreshAll: '全部刷新',
      refreshAllTitle: '刷新全部节点并重置所有卡片的 10 分钟计时',
      refreshingNode: '刷新中…',
      refreshNodeTitle: '只刷新 {host} 并重置该卡片的 10 分钟计时',
      retry: '重试',
      retryTitle: '重新采集',
      started: '监控中',
      loading: '正在采集…',
      paused: '已暂停',
      updatedAt: '更新于 {time}',
      lastUpdatedAt: '最后更新 {time}',
      stoppedManual: '已手动停止',
      stoppedTimeout: '10 分钟无操作，已自动停止',
      copyPid: '复制 PID',
      copied: '已复制',
      uptime: '已运行 {time}',
      error: '采集失败',
      hostError: '连接失败',
      errSpawn: '无法启动 ssh，请确认 Windows OpenSSH 可用',
      errTimeout: 'SSH 采集超时',
      errCancel: '采集已取消',
      errOutput: 'npu-smi 输出过大',
      errSsh: 'SSH 连接失败',
      errParse: '无法解析 npu-smi 输出，可在 nodes.json 中修改 command',
      errProxy: '本地代理异常或连接池已满',
      errRoute: '当前 VPN 路由不可达',
      errAuth: 'SSH 认证或主机密钥校验失败',
      nodesWarning: 'nodes.json 配置有误，当前使用内置节点列表',
      clusterA3: 'A3',
      clusterA5: 'A5',
      clusterOther: '其他',
      clusterA3Title: 'A3 集群',
      clusterA5Title: 'A5 集群',
      clusterOnline: '{ok}/{total} 在线',
      clusterOffline: 'VPN 未连接',
      clusterProxyError: '本地代理异常',
      clusterError: '{ok}/{total} 在线',
      clusterPaused: '{state} · 已暂停',
      refreshCluster: '刷新',
      refreshClusterTitle: '刷新 {cluster} 全部节点并重置它们的 10 分钟计时',
      clusterHintA3: '当前路由此侧不可达：切到 A3 侧后点刷新。',
      clusterHintA5: '当前路由此侧不可达：切到 A5 侧后点刷新。',
      aicore: 'AICore',
      hbm: 'HBM',
      chip: '芯片 {chip}',
      workloadUnknown: '模型信息不可用',
      // 服务配置查询（/server_info）及其输出缓冲区
      svcQuery: '服务配置',
      svcBusy: '查询中…',
      svcQueryTitle: '查询 0 卡 sglang 服务的 GET /server_info（只读）',
      svcTitleSsh: '在节点上经 SSH 执行：',
      svcLoading: '正在查询 /server_info…',
      svcEmpty: '暂无输出。',
      svcBufferTitle: '输出缓冲区',
      svcClear: '清空',
      svcErr: '查询失败',
      svcVersion: 'version',
      svcUptime: 'uptime',
      svcModelPath: 'model_path',
      svcTokenizerPath: 'tokenizer_path',
      svcTp: 'tp_size',
      svcPp: 'pp_size',
      svcDp: 'dp_size',
      svcMemFrac: 'mem_fraction_static',
      svcMaxRunning: 'max_running_requests',
      svcMaxTotalTokens: 'max_total_tokens',
      svcChunked: 'chunked_prefill_size',
      svcAttn: 'attention_backend',
      svcSampling: 'sampling_backend',
      svcCudaGraph: 'disable_cuda_graph',
      svcInternal: 'internal_states',
      svcCard0: '0 卡',
      svcParallel: '并行配置',
      svcParallelTitle: 'tp_size（张量并行）· pp_size（流水线并行）· dp_size（数据并行）',
      svcRefreshed: '查询于 {time}',
      svcDash: '—',
      svcTargetLabel: '服务器',
      svcTargetPlaceholder: 'IP:端口（留空则用 nodes.json 第一个节点）',
      svcRecentTitle: '最近使用',
      svcActiveNodes: '当前节点',
      svcRecentEmpty: '暂无历史记录',
      svcNoFields: '暂无有效字段。',
      svcRecentKeysTitle: '最近的管理密钥',
      svcAdminKeyLabel: '管理密钥',
      svcAdminKeyPlaceholder: 'SGLANG_ADMIN_API_KEY（可选）',
      svcFlushTitle: '对该目标执行 POST /flush_cache（需要管理密钥）',
      svcFlushing: '正在清缓存…',
      svcFlushFailed: '清缓存失败',
      svcFlushed: '缓存已清空',
      svcHistoryCount: '{count} 条结果',
      svcSecModel: '模型与部署',
      svcSecParallel: '并行配置',
      svcSecMem: '内存与批处理',
      svcSecBackend: '后端与优化',
      svcSecSpec: '投机解码',
      svcSecCache: '分层缓存',
      svcSecPd: 'PD 分离',
      svcSecRuntime: '运行时',
      svcServedName: 'served_model_name',
      svcQuant: 'quantization',
      svcDtype: 'dtype',
      svcKvDtype: 'kv_cache_dtype',
      svcContextLen: 'context_length',
      svcDevice: 'device',
      svcHostPort: 'host:port',
      svcWeightVer: 'weight_version',
      svcEp: 'ep_size',
      svcAttnDp: 'attn_dp_size',
      svcWorld: 'world_size',
      svcMaxPrefill: 'max_prefill_tokens',
      svcPageSize: 'page_size',
      svcGrammar: 'grammar_backend',
      svcTrustRemote: 'trust_remote_code',
      svcSpecAlgo: 'speculative_algorithm',
      svcSpecSteps: 'speculative_num_steps',
      svcSpecTokens: 'speculative_num_draft_tokens',
      svcSpecPath: 'speculative_draft_model_path',
      svcHiCache: 'enable_hierarchical_cache',
      svcHiRatio: 'hicache_ratio',
      svcHiIo: 'hicache_io_backend',
      svcHiLayout: 'hicache_mem_layout',
      svcPdMode: 'disaggregation_mode',
      svcPdBackend: 'disaggregation_transfer_backend',
      svcPdBootstrap: 'disaggregation_bootstrap_port',
      svcStartup: 'startup_time',
      svcMetrics: 'enable_metrics',
      svcWatchdog: 'watchdog_timeout',
      // /metrics（Prometheus）查询
      svcMetricsTitle: '查询该服务的 GET /metrics（Prometheus 文本，只读）',
      svcMetricsLoading: '正在查询 /metrics…',
      svcMetricsRuntime: '运行时指标',
      svcMetricsAll: '全部指标 · {count} 项',
      svcMetricsMore: '另有 {count} 行未显示',
      svcMetricsSamples: '{count} 个样本',
      mThroughput: '生成吞吐',
      mTokenUsage: 'token 占用',
      mRunning: '运行中请求',
      mQueue: '排队请求',
      mCacheHit: '前缀缓存命中率',
      mUsedTokens: '已用 token',
      mPromptTokens: 'prompt token 累计',
      mGenTokens: '生成 token 累计',
      mRequests: '请求累计',
      mRetracted: '被撤回请求',
      mTtft: '首 token 时延均值',
      mItl: 'token 间隔均值',
      mE2e: '端到端时延均值',
    }

    const CSS = `
.npu-mon { box-sizing: border-box; display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; padding: clamp(14px, 2vw, 24px) clamp(16px, 3vw, 40px) 0; color: var(--dsw-alias-label-primary); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.45; --npu-blue: oklch(66% 0.08 250); --npu-blue-deep: oklch(48% 0.1 250); --npu-blue-hover: oklch(54% 0.1 250); --npu-accent-text: oklch(45% 0.12 250); --npu-on-blue: oklch(96% 0.01 250); --npu-green: oklch(65% 0.09 150); --npu-green-text: oklch(44% 0.11 150); --npu-hbm: oklch(60% 0.1 170); --npu-amber: oklch(66% 0.14 70); --npu-amber-text: oklch(48% 0.12 65); --npu-red: oklch(60% 0.12 25); --npu-metric-lo: oklch(45% 0.06 250); --npu-metric-hi: oklch(40% 0.12 250); --npu-head-h: 32px; }
body[data-ds-dark-theme] .npu-mon { --npu-accent-text: oklch(76% 0.1 250); --npu-green-text: oklch(72% 0.11 150); --npu-hbm: oklch(68% 0.09 170); --npu-amber: oklch(74% 0.13 75); --npu-amber-text: oklch(78% 0.11 75); --npu-metric-lo: oklch(70% 0.05 250); --npu-metric-hi: oklch(80% 0.1 250); }
.npu-mon *, .npu-mon *::before { box-sizing: border-box; }
/* The page header stays quiet; per-node refresh actions stay on their cards. */
.npu-head { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; width: 100%; max-width: 1440px; min-height: var(--npu-head-h); margin: 0 auto; padding-bottom: 12px; }
.npu-head-main { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; }
.npu-title { flex: 0 1 auto; min-width: 0; margin: 0; overflow: hidden; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: calc(var(--dsh-content-font-size-secondary, 13px) + 2px); font-weight: 600; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
.npu-head-tools { flex: none; display: inline-flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.npu-head-dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--npu-green); }
.npu-head-dot.paused { background: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.npu-session-state { flex: none; display: inline-flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.npu-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 30px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-button-elevated-fill); color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-md, 8px); padding: 4px 11px; font: inherit; font-size: inherit; line-height: 1.3; cursor: pointer; }
.npu-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-btn.primary { background: var(--npu-blue-deep); border-color: transparent; color: var(--npu-on-blue); }
.npu-btn.primary:hover { background: var(--npu-blue-hover); }
.npu-btn:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.npu-refresh-all { min-height: 28px; padding: 4px 10px; font-size: 12px; }
.npu-refresh-all:disabled { cursor: progress; opacity: .65; }
.npu-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--npu-green); }
.npu-dot.err { background: var(--npu-red); }
.npu-body { flex: 1 1 auto; min-height: 0; width: 100%; overflow: auto; scrollbar-gutter: stable; }
.npu-body-inner { width: 100%; max-width: 1440px; min-height: 100%; margin: 0 auto; padding-bottom: 24px; }
.npu-warn { margin: 0 auto 10px; max-width: 1440px; color: var(--npu-amber-text); }
.npu-err { color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.npu-global-err { width: 100%; max-width: 1440px; margin: -4px auto 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.npu-error-retry { flex: none; }
.npu-loading { padding: 18px 2px; color: var(--dsw-alias-label-secondary); }
.npu-hosts { display: flex; flex-direction: column; gap: 16px; }
.npu-cluster { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.npu-cluster-head { display: flex; align-items: center; gap: 10px; min-width: 0; padding-bottom: 6px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.npu-cluster-name { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.npu-cluster-state { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); }
.npu-cluster-state.online { color: var(--npu-green-text); }
.npu-cluster-state.warn { color: var(--npu-amber-text); }
.npu-cluster-state.err { color: var(--dsw-alias-state-error-primary); }
.npu-cluster-refresh { margin-left: auto; min-height: 24px; padding: 2px 8px; font-size: 12px; border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.npu-cluster-refresh:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-cluster-refresh:disabled { cursor: progress; opacity: .6; }
.npu-cluster-refresh svg, .npu-refresh-all svg { display: block; width: 14px; height: 14px; flex: none; }
.npu-cluster-hosts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 430px), 1fr)); align-items: stretch; gap: 12px; }
.npu-cluster-hint { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); background: color-mix(in oklch, var(--dsw-alias-bg-layer-1) 50%, var(--dsw-alias-card-fill)); color: var(--dsw-alias-label-secondary); }
.npu-cluster-hint.err { border-color: color-mix(in oklch, var(--dsw-alias-state-error-primary) 45%, var(--dsw-alias-border-l2)); color: var(--dsw-alias-state-error-primary); }
.npu-offline-hosts { display: flex; flex-wrap: wrap; gap: 6px; }
.npu-offline-pill { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px; background: var(--dsw-alias-card-fill); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11.5px; font-variant-numeric: tabular-nums; cursor: pointer; }
.npu-offline-pill:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-offline-pill:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.npu-offline-pill:disabled { cursor: progress; opacity: .6; }
.npu-cluster.offline .npu-cluster-name { opacity: .7; }
.npu-host { position: relative; min-width: 0; display: flex; flex-direction: column; gap: 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-card-fill); padding: clamp(12px, 1.5vw, 16px); transition: background .2s ease, border-color .2s ease; }
.npu-host.loading::after {
  content: ''; position: absolute; inset: -1px; border-radius: inherit; padding: 1px;
  background: conic-gradient(from var(--npu-angle, 0deg),
    transparent 0deg,
    transparent 275deg,
    color-mix(in oklch, var(--npu-blue) 35%, transparent) 315deg,
    var(--npu-blue) 350deg,
    var(--npu-blue-deep) 360deg);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
  animation: npu-trace var(--npu-refresh-duration, 2400ms) linear infinite;
}
.npu-host.refreshing::after { animation-duration: 1150ms; }
/* Timed-out / paused cards: visually recessed and desaturated while keeping
   all last-known bars, metrics, workloads, and errors readable. Refresh stays crisp. */
.npu-host.stale { background: color-mix(in oklch, var(--dsw-alias-bg-layer-1) 72%, var(--dsw-alias-card-fill)); border-color: var(--dsw-alias-border-l1); }
.npu-host.stale .npu-dot { background: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.npu-host.stale .npu-name { color: var(--dsw-alias-label-secondary); }
.npu-host.stale .npu-metrics > span { color: var(--dsw-alias-label-secondary) !important; font-weight: 500 !important; }
.npu-host.stale .npu-bars { filter: grayscale(1); opacity: .74; }
.npu-host.stale .npu-tags { filter: grayscale(1); opacity: .82; }
.npu-host.stale .npu-tag { border-left-color: var(--dsw-alias-border-l2); background: color-mix(in oklch, var(--dsw-alias-bg-layer-1) 65%, transparent); }
.npu-host.stale .npu-tag-name { color: var(--dsw-alias-label-secondary); }
.npu-host.stale .npu-host-err { color: var(--dsw-alias-label-secondary); }
.npu-host.stale .npu-node-refresh { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-button-elevated-fill); color: var(--dsw-alias-label-primary); }
.npu-host.stale .npu-node-refresh:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-stale-badge { flex: none; padding: 1px 6px; border-radius: 999px; background: color-mix(in oklch, var(--dsw-alias-border-l2) 55%, transparent); color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 500; line-height: 1.4; white-space: nowrap; }
.npu-cluster.stale .npu-cluster-state { color: var(--dsw-alias-label-secondary); }
.npu-cluster.stale .npu-cluster-refresh { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-button-elevated-fill); color: var(--dsw-alias-label-primary); }
.npu-cluster.stale .npu-cluster-refresh:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-cluster.stale .npu-cluster-hint { opacity: .8; filter: grayscale(0.8); }
.npu-host-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 12px; min-width: 0; }
.npu-host-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.npu-name { min-width: 0; font-size: calc(var(--dsh-content-font-size, 15px) + 1px); font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.npu-host-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 6px 10px; min-width: 0; }
.npu-metrics { display: flex; flex-wrap: wrap; gap: 4px 12px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.npu-node-refresh { width: 28px; min-height: 28px; padding: 0; border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); }
.npu-node-refresh:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-node-refresh svg { display: block; width: 15px; height: 15px; }
.npu-node-refresh:disabled { cursor: progress; opacity: .65; }
@keyframes npu-spin { to { transform: rotate(360deg); } }
.npu-node-refresh[aria-busy="true"] svg, .npu-cluster-refresh[aria-busy="true"] svg, .npu-refresh-all[aria-busy="true"] svg { animation: npu-spin .9s linear infinite; }
.npu-bars { display: grid; grid-template-columns: repeat(auto-fit, minmax(16px, 1fr)); align-items: end; gap: clamp(4px, .65vw, 7px); min-width: 0; padding-top: 2px; }
.npu-chip { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.npu-chip-id { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.2; text-align: center; font-variant-numeric: tabular-nums; }
.npu-chip:hover .npu-chip-id { color: var(--dsw-alias-label-primary); }
.npu-chip:hover .npu-track { background: color-mix(in oklch, var(--dsw-alias-border-l2) 55%, var(--dsw-alias-card-fill)); }
.npu-track { position: relative; height: clamp(56px, 8vh, 84px); background: color-mix(in oklch, var(--dsw-alias-border-l2) 38%, var(--dsw-alias-card-fill)); border-radius: 5px 5px 3px 3px; overflow: hidden; }
.npu-track > i { position: absolute; left: 0; right: 0; bottom: 0; display: block; border-radius: 5px 5px 3px 3px; transition: height .45s cubic-bezier(.2, .8, .2, 1); }
.npu-hbm { position: relative; height: 5px; border-radius: 3px; background: color-mix(in oklch, var(--dsw-alias-border-l2) 45%, var(--dsw-alias-card-fill)); overflow: hidden; }
.npu-hbm > i { position: absolute; left: 0; top: 0; bottom: 0; display: block; border-radius: 3px; background: var(--npu-hbm); transition: width .45s cubic-bezier(.2, .8, .2, 1); }
.npu-hbm > i.high { background: var(--npu-amber); }
@media (prefers-reduced-motion: reduce) { .npu-track > i, .npu-hbm > i, .npu-host { transition: none; } .npu-node-refresh[aria-busy="true"] svg, .npu-cluster-refresh[aria-busy="true"] svg, .npu-refresh-all[aria-busy="true"] svg { animation: none; } }
.npu-tags { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; min-width: 0; }
.npu-tag { flex: 1 1 210px; min-width: 0; max-width: 100%; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l2); border-left: 2px solid color-mix(in oklch, var(--npu-blue) 65%, var(--dsw-alias-border-l2)); border-radius: 7px; background: color-mix(in oklch, var(--npu-blue) 6%, var(--dsw-alias-card-fill)); color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.npu-tag-name { color: var(--dsw-alias-label-primary); font-weight: 500; line-height: 1.35; }
.npu-tag.warn { color: var(--npu-amber-text); border-left-color: color-mix(in oklch, var(--npu-amber) 70%, var(--dsw-alias-border-l2)); }
.npu-pid { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; margin-top: 4px; font-size: 11.5px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-variant-numeric: tabular-nums; }
.npu-copy { display: inline-flex; align-items: center; padding: 2px 4px; border: 0; border-radius: 4px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.npu-copy:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-copy:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.npu-copy.done { color: var(--npu-green-text); }
.npu-host-err { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.npu-host-err-detail { margin-top: 4px; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.npu-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
/* Service-config query buttons */
.npu-svc { position: relative; flex: none; display: inline-flex; align-items: center; justify-content: center; min-height: 30px; border: 1px solid color-mix(in oklch, var(--npu-blue) 45%, var(--dsw-alias-border-l2)); background: color-mix(in oklch, var(--npu-blue) 8%, var(--dsw-alias-button-elevated-fill)); color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-md, 8px); padding: 4px 12px; font: inherit; font-size: 12.5px; line-height: 1.3; cursor: pointer; font-variant-numeric: tabular-nums; }
.npu-svc:hover { background: color-mix(in oklch, var(--npu-blue) 16%, var(--dsw-alias-interactive-bg-hover)); }
.npu-svc.warn { border-color: color-mix(in oklch, var(--npu-amber) 50%, var(--dsw-alias-border-l2)); background: color-mix(in oklch, var(--npu-amber) 10%, var(--dsw-alias-button-elevated-fill)); color: var(--npu-amber-text); }
.npu-svc.warn:hover { background: color-mix(in oklch, var(--npu-amber) 18%, var(--dsw-alias-interactive-bg-hover)); }
.npu-svc:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.npu-svc:disabled { cursor: progress; color: var(--dsw-alias-label-secondary); border-color: var(--dsw-alias-border-l1); background: var(--dsw-alias-button-elevated-fill); }
.npu-svc.loading::after {
  content: ''; position: absolute; inset: -1px; border-radius: inherit; padding: 1px;
  background: conic-gradient(from var(--npu-angle, 0deg),
    transparent 0deg,
    transparent 250deg,
    color-mix(in oklch, var(--npu-blue) 55%, transparent) 300deg,
    var(--npu-blue) 345deg,
    var(--npu-blue) 360deg);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
  animation: npu-trace 1.15s linear infinite;
}
.npu-svc.warn.loading::after {
  background: conic-gradient(from var(--npu-angle, 0deg),
    transparent 0deg,
    transparent 250deg,
    color-mix(in oklch, var(--npu-amber) 55%, transparent) 300deg,
    var(--npu-amber) 345deg,
    var(--npu-amber) 360deg);
}
@property --npu-angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
@keyframes npu-trace { to { --npu-angle: 360deg; } }
@supports not (background: conic-gradient(from var(--npu-angle, 0deg), red, blue)) {
  .npu-svc.loading::after { animation: npu-trace-fallback 1.15s linear infinite; }
  .npu-host.loading::after { animation: none; opacity: .65; }
  @keyframes npu-trace-fallback { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
}
@media (prefers-reduced-motion: reduce) {
  .npu-svc.loading::after {
    animation: none;
    background: color-mix(in oklch, var(--npu-blue) 45%, transparent);
    opacity: .85;
  }
  .npu-svc.warn.loading::after {
    background: color-mix(in oklch, var(--npu-amber) 45%, transparent);
  }
  .npu-host.loading::after {
    animation: none;
    background: color-mix(in oklch, var(--npu-blue) 45%, transparent);
    opacity: .7;
  }
}
/* Output buffer below the host cards */
.npu-buffer { width: 100%; max-width: 1440px; margin: 16px auto 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); background: color-mix(in oklch, var(--dsw-alias-bg-layer-1) 96%, var(--npu-blue)); }
.npu-buffer-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 14px; padding: 9px 14px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-card-fill); border-radius: var(--dsw-radius-lg, 12px) var(--dsw-radius-lg, 12px) 0 0; }
.npu-buffer-head-left { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; min-width: 0; }
.npu-buffer-title { display: inline-flex; align-items: center; gap: 7px; margin: 0; color: var(--dsw-alias-label-primary); font-size: inherit; font-weight: 600; }
.npu-buffer-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; font-variant-numeric: tabular-nums; }
.npu-svc-bar { position: relative; z-index: 2; padding: 9px 14px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: color-mix(in oklch, var(--dsw-alias-card-fill) 65%, var(--dsw-alias-bg-layer-1)); }
.npu-buffer-body { display: flex; flex-direction: column; gap: 12px; padding: 12px 14px; border-radius: 0 0 var(--dsw-radius-lg, 12px) var(--dsw-radius-lg, 12px); }
.npu-buffer-empty { padding: 4px 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
.npu-buffer-group { min-width: 0; display: flex; flex-direction: column; gap: 8px; padding-bottom: 4px; }
.npu-buffer-group + .npu-buffer-group { padding-top: 14px; border-top: 1px dashed var(--dsw-alias-border-l2); }
.npu-buffer-sections { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 10px 12px; align-items: start; }
.npu-buffer-sec { min-width: 0; }
.npu-buffer-sec-title { padding: 2px 2px 4px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; }
.npu-buffer-host { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; padding: 2px 2px; color: var(--dsw-alias-label-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
.npu-buffer-host-main { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; min-width: 0; }
.npu-buffer-host-meta { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; color: var(--dsw-alias-label-secondary); font-weight: 400; font-size: 11.5px; font-variant-numeric: tabular-nums; }
.npu-method-badge { display: inline-flex; align-items: center; padding: 1px 6px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 5px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-family: var(--dsw-font-family-mono, ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace); font-size: 11px; font-weight: 500; }
.npu-buffer-node-err { padding: 5px 8px 7px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.npu-buffer-ok { padding: 5px 8px 7px; color: var(--npu-green-text); overflow-wrap: anywhere; }
.npu-buffer-kv { display: grid; grid-template-columns: max-content 1fr; gap: 2px 14px; margin: 0; padding: 8px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); font-size: 12.5px; line-height: 1.55; }
.npu-buffer-kv > dt { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.npu-buffer-kv > dd { margin: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.npu-buffer-kv > dd.mono { font-family: var(--dsw-font-family-mono, ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace); font-size: 12px; }
.npu-buffer-kv > dd.sec { color: var(--npu-accent-text); font-weight: 600; }
.npu-metrics-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; }
.npu-metric-tile { display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.npu-metric-k { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.npu-metric-v { color: var(--dsw-alias-label-primary); font-size: 15px; font-weight: 600; line-height: 1.35; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
/* Full /metrics exposition: folded by default, monospace, capped height. */
.npu-metrics-all { margin-top: 4px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.npu-metrics-all > summary { padding: 6px 12px; color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; user-select: none; }
.npu-metrics-all > summary:hover { color: var(--dsw-alias-label-primary); }
.npu-metrics-all > summary:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: -2px; border-radius: 8px; }
.npu-metrics-raw { max-height: 260px; margin: 0 12px; padding: 0 0 8px; overflow: auto; color: var(--dsw-alias-label-secondary); font-family: var(--dsw-font-family-mono, ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace); font-size: 11.5px; line-height: 1.5; white-space: pre; font-variant-numeric: tabular-nums; }
.npu-metrics-more { padding: 0 12px 8px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11.5px; }
.npu-svc-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; min-width: 0; }
.npu-svc-actions { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.npu-svc-field { position: relative; display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.npu-svc-label { flex: none; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-size: 12.5px; }
.npu-combo { position: relative; display: inline-flex; align-items: center; min-width: 0; }
.npu-svc-input { width: 224px; min-height: 30px; padding: 4px 30px 4px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; font-variant-numeric: tabular-nums; }
.npu-svc-input-key { width: 176px; }
.npu-svc-input::placeholder { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.npu-svc-input:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; border-color: transparent; }
.npu-combo-toggle { position: absolute; right: 3px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.npu-combo-toggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-combo-toggle:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.npu-combo-toggle.open svg { transform: rotate(180deg); }
.npu-combo-toggle svg { transition: transform .15s ease; }
@media (prefers-reduced-motion: reduce) { .npu-combo-toggle svg { transition: none; } }
.npu-menu { position: absolute; z-index: 200; top: calc(100% + 3px); left: 0; min-width: 100%; max-width: min(360px, 85vw); max-height: 240px; overflow: auto; margin: 0; padding: 4px; list-style: none; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); box-shadow: 0 6px 18px oklch(0% 0 0 / 16%); }
.npu-menu-item { margin: 0; padding: 0; }
.npu-menu-group { padding: 5px 8px 3px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; font-weight: 600; letter-spacing: .02em; }
.npu-menu-btn { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; font-variant-numeric: tabular-nums; text-align: left; cursor: pointer; white-space: nowrap; overflow: hidden; }
.npu-menu-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-menu-btn[aria-selected="true"] { color: var(--npu-accent-text); font-weight: 600; }
.npu-menu-sub { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; font-weight: 400; }
.npu-menu-empty { padding: 7px 8px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
@media (max-width: 640px) { .npu-buffer-kv { grid-template-columns: 1fr; } .npu-buffer-sections { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .npu-svc-field { flex: 1 1 100%; } .npu-combo { flex: 1 1 auto; } .npu-svc-input, .npu-svc-input-key { width: 100%; } }
@media (max-width: 640px) { .npu-head { align-items: center; gap: 8px 12px; padding-bottom: 10px; } .npu-title { white-space: normal; } .npu-cluster-hosts { grid-template-columns: minmax(0, 1fr); gap: 10px; } .npu-track { height: 56px; } }
`

    function clampPercent(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return 0
      return Math.min(100, Math.max(0, number))
    }

    function formatPercent(value) {
      return `${Math.round(clampPercent(value))}%`
    }

    function formatPair(used, total) {
      const usedMb = Number(used) || 0
      const totalMb = Number(total) || 0
      if (totalMb <= 0) return '—'
      if (totalMb >= 1024 * 1024) {
        return `${(usedMb / 1048576).toFixed(2)}T/${(totalMb / 1048576).toFixed(2)}T`
      }
      return `${(usedMb / 1024).toFixed(1)}G/${(totalMb / 1024).toFixed(1)}G`
    }

    function formatUptime(minutes) {
      const m = Math.max(0, Math.floor(Number(minutes) || 0))
      return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
    }

    function formatClockTime(value) {
      if (value === null || value === undefined || value === '') return ''
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      return date.toLocaleTimeString()
    }

    // Seconds -> "3h 12m 5s" / "12m 5s" / "5s" for /server_info uptime.
    function formatDurationSeconds(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0))
      const h = Math.floor(total / 3600)
      const m = Math.floor((total % 3600) / 60)
      const s = total % 60
      if (h > 0) return `${h}h ${m}m ${s}s`
      if (m > 0) return `${m}m ${s}s`
      return `${s}s`
    }

    // Display one /server_info value: null/missing -> "—", arrows/callables -> text.
    function displayValue(value) {
      if (value === null || value === undefined || value === '') return '—'
      if (typeof value === 'boolean') return value ? 'true' : 'false'
      if (typeof value === 'number') return String(value)
      if (typeof value === 'string') return value
      if (Array.isArray(value)) return value.length === 0 ? '[]' : JSON.stringify(value)
      if (typeof value === 'object') {
        const keys = Object.keys(value)
        return keys.length === 0 ? '{}' : JSON.stringify(value)
      }
      return String(value)
    }

    // One Prometheus gauge as text. Ratios arrive as 0..1, counters can be huge.
    function formatMetricNumber(value, digits) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null
      const abs = Math.abs(value)
      if (abs >= 1e6) return `${(value / 1e6).toFixed(2)}M`
      if (abs >= 1e4) return `${Math.round(value / 1e3)}k`
      return digits === undefined ? String(Math.round(value)) : value.toFixed(digits)
    }

    function formatMetricPercent(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null
      // SGLang reports token_usage and cache_hit_rate as fractions.
      return `${(value <= 1 ? value * 100 : value).toFixed(1)}%`
    }

    function formatMetricLatency(seconds) {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return null
      return seconds < 1 ? `${(seconds * 1000).toFixed(1)}ms` : `${seconds.toFixed(2)}s`
    }

    // Compact summary of internal_states: rank count plus any active_requests.
    function summarizeInternalStates(states) {
      if (!Array.isArray(states)) return null
      if (states.length === 0) return '0 rank(s)'
      let active = 0
      let seen = false
      for (const entry of states) {
        if (entry && typeof entry === 'object' && Number.isFinite(Number(entry.active_requests))) {
          active += Number(entry.active_requests)
          seen = true
        }
      }
      const base = `${states.length} rank(s)`
      return seen ? `${base}, active=${active}` : base
    }

    // Shared JSON fetch helper that surfaces server-provided error strings.
    async function fetchJson(url, options) {
      const response = await fetch(url, options)
      if (!response.ok) {
        let detail = ''
        try {
          const body = await response.json()
          detail = body && body.error ? String(body.error) : ''
        } catch {
          /* non-JSON error responses fall through to HTTP status */
        }
        throw new Error(detail || `HTTP ${response.status}`)
      }
      return response.json()
    }

    // Close a dropdown when clicking outside its wrapper or pressing Escape.
    function useDismissable(open, wrapRef, setOpen) {
      React.useEffect(() => {
        if (!open) return undefined
        const onDocDown = (event) => {
          const root = wrapRef.current
          if (root && event.target instanceof Node && root.contains(event.target)) return
          setOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('mousedown', onDocDown, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDocDown, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])
    }

    // "IP" or "IP:port" (also tolerates "http://IP:port/") -> { ip, port }.
    // Missing or invalid port falls back to the default; empty IP stays empty
    // so the caller can decide on its own fallback.
    function parseTarget(text) {
      let value = String(text || '').trim()
      if (value === '') return { ip: '', port: DEFAULT_SERVICE_PORT }
      value = value.replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '').replace(/\/.*$/, '')
      // Bracketed IPv6, optionally with a port.
      const v6 = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(value)
      if (v6) return { ip: v6[1], port: normalisePort(v6[2]) }
      const colon = value.lastIndexOf(':')
      if (colon > 0 && !value.slice(0, colon).includes(':')) {
        return { ip: value.slice(0, colon), port: normalisePort(value.slice(colon + 1)) }
      }
      return { ip: value, port: DEFAULT_SERVICE_PORT }
    }

    function normalisePort(value) {
      const n = Number(value)
      if (Number.isInteger(n) && n >= 1 && n <= 65535) return String(n)
      return DEFAULT_SERVICE_PORT
    }

    function readTargetRecents() {
      try {
        const raw = window.localStorage.getItem(TARGET_RECENT_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (!Array.isArray(parsed)) return []
        return parsed.filter((item) => typeof item === 'string' && item !== '').slice(0, TARGET_RECENT_LIMIT)
      } catch {
        return []
      }
    }

    function writeTargetRecents(list) {
      try {
        window.localStorage.setItem(TARGET_RECENT_KEY, JSON.stringify(list.slice(0, TARGET_RECENT_LIMIT)))
      } catch {
        /* storage can be unavailable; recents then last for this page only */
      }
    }

    // Recent admin keys share the same shape and storage rules as targets.
    function readKeyRecents() {
      try {
        const raw = window.localStorage.getItem(ADMIN_KEY_RECENT_KEY)
        const parsed = raw ? JSON.parse(raw) : null
        if (!Array.isArray(parsed)) return []
        return parsed.filter((item) => typeof item === 'string' && item !== '').slice(0, TARGET_RECENT_LIMIT)
      } catch {
        return []
      }
    }

    function writeKeyRecents(list) {
      try {
        window.localStorage.setItem(ADMIN_KEY_RECENT_KEY, JSON.stringify(list.slice(0, TARGET_RECENT_LIMIT)))
      } catch {
        /* storage can be unavailable */
      }
    }

    // Sequential magnitude ramp: one hue, monotonic OKLCH lightness/chroma.
    // Semantic red/green stay reserved for real failure/ok states.
    function loadColor(percent) {
      const strength = Math.round(45 + clampPercent(percent) * 0.55)
      return `color-mix(in oklch, var(--npu-blue) ${strength}%, var(--dsw-alias-bg-layer-1))`
    }

    // Percentages are bold and shift along a theme-safe blue ramp with load.
    function metricStyle(percent) {
      const p = Math.round(clampPercent(percent))
      return {
        color: `color-mix(in oklch, var(--npu-metric-hi) ${p}%, var(--npu-metric-lo))`,
        fontWeight: 600,
      }
    }

    function summarizeChips(chips) {
      let aicoreSum = 0
      let aicoreMax = 0
      let hbmUsed = 0
      let hbmTotal = 0
      for (const chip of chips) {
        const aicore = clampPercent(chip.aicore)
        aicoreSum += aicore
        aicoreMax = Math.max(aicoreMax, aicore)
        hbmUsed += Number(chip.hbmUsed) || 0
        hbmTotal += Number(chip.hbmTotal) || 0
      }
      return {
        chips: chips.length,
        aicoreAvg: chips.length > 0 ? aicoreSum / chips.length : 0,
        aicoreMax,
        hbmUsed,
        hbmTotal,
        hbmPct: hbmTotal > 0 ? (hbmUsed * 100) / hbmTotal : 0,
      }
    }

    function hostErrorText(t, host) {
      const key = ERROR_KEYS[host && host.code]
      return key ? t(key) : (host && host.error) || t('hostError')
    }

    function TabIcon(size) {
      const dimension = typeof size === 'number' ? size : 16
      return h('svg', {
        width: dimension,
        height: dimension,
        viewBox: '0 0 16 16',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      },
      h('rect', { x: 3.25, y: 3.25, width: 9.5, height: 9.5, rx: 1.8, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }),
      h('path', {
        d: 'M5.25 1.5v1.6M8 1.5v1.6M10.75 1.5v1.6M5.25 12.9v1.6M8 12.9v1.6M10.75 12.9v1.6M1.5 5.25h1.6M1.5 8h1.6M1.5 10.75h1.6M12.9 5.25h1.6M12.9 8h1.6M12.9 10.75h1.6',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.1,
        strokeLinecap: 'round',
      }),
      h('rect', { x: 5.5, y: 8.1, width: 1.2, height: 2.5, rx: 0.6, fill: 'currentColor' }),
      h('rect', { x: 7.4, y: 6.3, width: 1.2, height: 4.3, rx: 0.6, fill: 'currentColor' }),
      h('rect', { x: 9.3, y: 7.2, width: 1.2, height: 3.4, rx: 0.6, fill: 'currentColor' }))
    }

    // Down chevron for the combo box toggle.
    function ChevronIcon() {
      return h('svg', {
        width: 10,
        height: 10,
        viewBox: '0 0 16 16',
        'aria-hidden': 'true',
        focusable: 'false',
        style: { display: 'block' },
      },
      h('path', {
        d: 'M3.5 6l4.5 4.5L12.5 6',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function RefreshIcon() {
      return h('svg', {
        width: 14,
        height: 14,
        viewBox: '0 0 16 16',
        'aria-hidden': 'true',
        focusable: 'false',
      },
      h('path', {
        d: 'M13.2 6.2A5.5 5.5 0 1 0 13 10.2',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
      }),
      h('path', {
        d: 'M10.2 6.2h3V3.2',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.4,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function CopyPid({ pid, t }) {
      const [copied, setCopied] = React.useState(false)
      const timerRef = React.useRef(null)
      React.useEffect(() => () => {
        if (timerRef.current !== null) clearTimeout(timerRef.current)
      }, [])

      async function copy() {
        const text = String(pid)
        try {
          await navigator.clipboard.writeText(text)
        } catch {
          const ta = document.createElement('textarea')
          ta.value = text
          ta.style.position = 'fixed'
          ta.style.opacity = '0'
          document.body.appendChild(ta)
          ta.select()
          try { document.execCommand('copy') } catch { /* clipboard unavailable */ }
          document.body.removeChild(ta)
        }
        setCopied(true)
        if (timerRef.current !== null) clearTimeout(timerRef.current)
        timerRef.current = setTimeout(() => setCopied(false), 1500)
      }

      return h('button', {
        type: 'button',
        className: copied ? 'npu-copy done' : 'npu-copy',
        onClick: copy,
        title: copied ? t('copied') : t('copyPid'),
        'aria-label': copied ? t('copied') : t('copyPid'),
      },
      copied
        ? h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false', style: { display: 'block' } },
          h('path', { d: 'M3 8.5l3.2 3.2L13 5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))
        : h('svg', { width: 12, height: 12, viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false', style: { display: 'block' } },
          h('rect', { x: 5.5, y: 5.5, width: 8, height: 8, rx: 1.5, fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 }),
          h('path', { d: 'M10.5 3.5v-1a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1', fill: 'none', stroke: 'currentColor', strokeWidth: 1.3 })))
    }

    const CLUSTER_ORDER = ['a3', 'a5', 'other']

    /**
     * Display order for the groups a snapshot actually reports: the well-known
     * tags first, then any custom `cluster` value from nodes.json in host order.
     */
    function clusterOrder(hosts) {
      const seen = []
      for (const host of hosts) {
        const tag = host.cluster || 'other'
        if (!seen.includes(tag)) seen.push(tag)
      }
      const known = CLUSTER_ORDER.filter((tag) => seen.includes(tag))
      return known.concat(seen.filter((tag) => !CLUSTER_ORDER.includes(tag)))
    }

    function clusterLabel(t, cluster) {
      if (cluster === 'a3') return t('clusterA3')
      if (cluster === 'a5') return t('clusterA5')
      if (cluster === 'other') return t('clusterOther')
      return cluster
    }

    function clusterTitle(t, cluster) {
      if (cluster === 'a3') return t('clusterA3Title')
      if (cluster === 'a5') return t('clusterA5Title')
      return cluster === 'other' ? '' : cluster
    }

    /**
     * One cluster's node cards. Uses the host's structured cluster status when
     * available (falling back to host error codes) so route loss, proxy faults,
     * and ordinary SSH/auth/timeout errors are never conflated.
     */
    function deriveClusterStatus(hosts, clusterMeta) {
      if (clusterMeta && typeof clusterMeta.status === 'string') return clusterMeta.status
      const total = hosts.length
      const ok = hosts.filter((host) => host.ok).length
      if (ok === total) return 'online'
      if (ok > 0) return 'partial'
      const failed = hosts.filter((host) => !host.ok)
      if (failed.length > 0 && failed.every((host) => host.code === 'E_ROUTE')) return 'vpn_offline'
      if (failed.some((host) => host.code === 'E_PROXY')) return 'proxy_error'
      return 'error'
    }

    function ClusterGroup({ cluster, clusterMeta, hosts, t, scanning, active, refreshing, onRefresh, onRefreshCluster }) {
      const total = hosts.length
      const ok = hosts.filter((host) => host.ok).length
      const status = deriveClusterStatus(hosts, clusterMeta)
      const vpnOffline = status === 'vpn_offline'
      const proxyError = status === 'proxy_error'
      const allError = status === 'error'
      const memberIds = hosts.map((host) => String(host.id))
      const activeCount = scanning && Array.isArray(active)
        ? memberIds.filter((id) => active.includes(id)).length
        : 0
      const anyBusy = memberIds.some((id) => refreshing.includes(id))
      const allStale = memberIds.length > 0 && activeCount === 0 && !anyBusy
      const hint = vpnOffline
        ? (cluster === 'a3' ? t('clusterHintA3') : cluster === 'a5' ? t('clusterHintA5') : (clusterMeta && clusterMeta.reason) || '')
        : proxyError
          ? ((clusterMeta && clusterMeta.reason) || t('errProxy'))
          : ''
      const stateClass = allStale
        ? 'npu-cluster-state'
        : status === 'online'
          ? 'npu-cluster-state online'
          : vpnOffline
            ? 'npu-cluster-state warn'
            : (proxyError || allError)
              ? 'npu-cluster-state err'
              : 'npu-cluster-state'
      const baseStateLabel = vpnOffline
        ? t('clusterOffline')
        : proxyError
          ? t('clusterProxyError')
          : t('clusterOnline', { ok, total })
      const stateLabel = allStale ? t('clusterPaused', { state: baseStateLabel }) : baseStateLabel
      const clusterBusy = memberIds.length > 0 && memberIds.every((id) => refreshing.includes(id))
      const cLabel = clusterLabel(t, cluster)
      const clusterClass = ['npu-cluster', vpnOffline ? 'offline' : '', allStale ? 'stale' : ''].filter(Boolean).join(' ')
      const compactOffline = vpnOffline && hosts.length > 0
      return h('section', { className: clusterClass },
        h('div', { className: 'npu-cluster-head', title: clusterTitle(t, cluster) },
          h('span', { className: 'npu-cluster-name' }, cLabel),
          h('span', { className: stateClass }, stateLabel),
          onRefreshCluster && memberIds.length > 0
            ? h('button', {
              type: 'button',
              className: 'npu-btn npu-cluster-refresh',
              onClick: () => onRefreshCluster(memberIds),
              disabled: clusterBusy,
              'aria-busy': clusterBusy ? 'true' : undefined,
              title: t('refreshClusterTitle', { cluster: cLabel }),
              'aria-label': t('refreshClusterTitle', { cluster: cLabel }),
            }, h(RefreshIcon), t('refreshCluster'))
            : null,
        ),
        hint || compactOffline
          ? h('div', { className: proxyError ? 'npu-cluster-hint err' : 'npu-cluster-hint', role: proxyError ? 'alert' : undefined },
            hint ? h('div', null, hint) : null,
            compactOffline
              ? h('div', { className: 'npu-offline-hosts' },
                hosts.map((host) => {
                  const id = String(host.id)
                  const hostLabel = host.label || id
                  const busy = refreshing.includes(id)
                  return h('button', {
                    key: id,
                    type: 'button',
                    className: 'npu-offline-pill',
                    onClick: () => onRefresh(id),
                    disabled: busy,
                    'aria-busy': busy ? 'true' : undefined,
                    title: t('refreshNodeTitle', { host: hostLabel }),
                  }, hostLabel)
                }))
              : null)
          : null,
        compactOffline
          ? null
          : h('div', { className: 'npu-cluster-hosts' },
            hosts.map((host) => {
              const id = String(host.id)
              const cardScanning = scanning && Array.isArray(active) && active.includes(id)
              const cardBusy = refreshing.includes(id)
              return h(HostCard, {
                key: id,
                host,
                t,
                scanning: cardScanning,
                busy: cardBusy,
                stale: !cardScanning && !cardBusy,
                onRefresh,
              })
            })),
      )
    }

    function HostCard({ host, t, scanning, busy, stale, onRefresh }) {
      const label = host.label || host.id
      const isStale = stale === undefined ? (!scanning && !busy) : Boolean(stale)
      const updatedTime = formatClockTime(host.updatedAt)
      const cardClass = ['npu-host', scanning ? 'loading' : '', busy ? 'refreshing' : '', isStale ? 'stale' : ''].filter(Boolean).join(' ')
      const refreshTitle = t('refreshNodeTitle', { host: label })
      const refreshLabel = busy ? `${t('refreshingNode')} ${label}` : refreshTitle
      const pausedBadge = isStale
        ? h('span', {
          className: 'npu-stale-badge',
          title: updatedTime ? t('lastUpdatedAt', { time: updatedTime }) : t('stoppedTimeout'),
        }, t('paused'))
        : null
      const refreshButton = h('button', {
        type: 'button',
        className: 'npu-btn npu-node-refresh',
        onClick: () => onRefresh(String(host.id)),
        disabled: busy,
        'aria-busy': busy ? 'true' : undefined,
        'aria-label': refreshLabel,
        title: refreshLabel,
      }, h(RefreshIcon))
      if (!host.ok) {
        const headline = hostErrorText(t, host)
        const rawDetail = host && typeof host.error === 'string' ? host.error.trim() : ''
        const showDetail = rawDetail !== '' && rawDetail !== headline
        return h('section', { className: cardClass, 'aria-label': label },
          h('div', { className: 'npu-host-head' },
            h('div', { className: 'npu-host-top' },
              h('span', { className: 'npu-dot err' }),
              h('span', { className: 'npu-name' }, label),
              pausedBadge,
            ),
            refreshButton,
          ),
          h('div', { className: 'npu-err npu-host-err', title: rawDetail }, headline),
          showDetail ? h('div', { className: 'npu-host-err-detail', title: rawDetail }, rawDetail) : null,
        )
      }

      const chips = Array.isArray(host.chips) ? host.chips : []
      const summary = host.summary || summarizeChips(chips)
      const hbmPct = summary.hbmPct === undefined
        ? (summary.hbmTotal > 0 ? (summary.hbmUsed * 100) / summary.hbmTotal : 0)
        : summary.hbmPct
      const workloads = Array.isArray(host.workloads) ? host.workloads : null
      const hostMetaTitle = [
        updatedTime ? t('updatedAt', { time: updatedTime }) : null,
        Number.isFinite(summary.tempMax) ? `${summary.tempMax}°C max` : null,
        Number.isFinite(summary.powerSum) ? `${Math.round(summary.powerSum)}W` : null,
      ].filter(Boolean).join(' · ') || undefined

      return h('section', { className: cardClass, 'aria-label': label },
        h('div', { className: 'npu-host-head' },
          h('div', { className: 'npu-host-top', title: hostMetaTitle },
            h('span', { className: 'npu-dot' }),
            h('span', { className: 'npu-name' }, label),
            pausedBadge,
          ),
          h('div', { className: 'npu-host-actions' },
            h('div', { className: 'npu-metrics' },
              h('span', { style: metricStyle(summary.aicoreAvg) },
                `${t('aicore')} ${formatPercent(summary.aicoreAvg)}`),
              h('span', { style: metricStyle(hbmPct), title: formatPair(summary.hbmUsed, summary.hbmTotal) },
                `${t('hbm')} ${formatPercent(hbmPct)}`),
            ),
            refreshButton,
          ),
        ),
        h('div', { className: 'npu-bars' }, chips.map((chip) => {
          const aicore = clampPercent(chip.aicore)
          const hbmPercent = Number(chip.hbmTotal) > 0
            ? clampPercent((Number(chip.hbmUsed) * 100) / Number(chip.hbmTotal))
            : 0
          // Flat device numbering = Phy-ID: card N's two dies are 2N and 2N+1 (7/0 -> 14).
          const chipLabel = t('chip', { chip: String(chip.chip) })
          const title = `${chipLabel} · ${t('aicore')} ${formatPercent(aicore)} · ${t('hbm')} ${formatPair(chip.hbmUsed, chip.hbmTotal)} (${formatPercent(hbmPercent)})`

          return h('span', {
            key: `${chip.npu === null || chip.npu === undefined ? 'c' : chip.npu}-${chip.chip}`,
            className: 'npu-chip',
            role: 'img',
            'aria-label': title,
            title,
          },
          h('span', { className: 'npu-track', 'aria-hidden': 'true' },
            h('i', {
              style: {
                height: aicore > 0 ? `${aicore}%` : '0%',
                minHeight: aicore > 0 ? '3px' : undefined,
                background: loadColor(aicore),
              },
            }),
          ),
          h('span', { className: 'npu-hbm', 'aria-hidden': 'true' },
            h('i', {
              className: hbmPercent >= 90 ? 'high' : undefined,
              style: {
                width: hbmPercent > 0 ? `${hbmPercent}%` : '0%',
                minWidth: hbmPercent > 0 ? '2px' : undefined,
              },
            }),
          ),
          h('span', { className: 'npu-chip-id', 'aria-hidden': 'true' }, String(chip.chip)))
        })),
        workloads === null
          ? h('div', { className: 'npu-tags' },
            h('div', { className: 'npu-tag warn' }, t('workloadUnknown')))
          : workloads.length > 0
            ? h('div', { className: 'npu-tags' }, workloads.map((w, i) => {
              // `w.model` is the weights directory name (the container path is
              // resolved through its bind mount), which is what identifies the
              // deployment; the tooltip adds the served name and the full path.
              const caption = w.container ? `${w.container} · ${w.model}` : w.model
              const detail = [caption]
              if (w.servedName) detail.push(`${t('svcServedName')} ${w.servedName}`)
              if (w.modelPath) detail.push(w.modelPath)
              return h('div', {
                key: `${w.container || ''}|${w.model}|${i}`,
                className: 'npu-tag',
                title: detail.join(' · '),
              },
              h('div', { className: 'npu-tag-name' }, caption),
              Number.isFinite(w.pid) || Number.isFinite(w.minutes)
                ? h('div', { className: 'npu-pid' },
                  Number.isFinite(w.pid) ? h('span', null, `PID ${w.pid}`) : null,
                  Number.isFinite(w.minutes)
                    ? h('span', null, t('uptime', { time: formatUptime(w.minutes) }))
                    : null,
                  Number.isFinite(w.pid) ? h(CopyPid, { pid: w.pid, t }) : null)
                : null)
            }))
            : null,
      )
    }

    // One field row of the output buffer's definition list.
    function BufferField({ term, value, t, mono }) {
      const display = value === null || value === undefined || value === '' ? t('svcDash') : displayValue(value)
      const label = typeof term === 'string' ? t(term) : term
      return [
        h('dt', { key: `${label}-t` }, label),
        h('dd', { key: `${label}-d`, className: mono ? 'mono' : undefined }, display),
      ]
    }

    // A titled group of definition-list rows inside one buffer entry.
    // Empty fields are omitted so unused sections don't clutter the buffer.
    function BufferSection({ title, fields, t }) {
      const rows = []
      for (const field of fields) {
        if (field.combine) {
          if (field.hasValue === false) continue
          rows.push(h('dt', { key: `${field.key}-l`, className: 'sec', title: field.title }, field.label(t)))
          rows.push(h('dd', { key: `${field.key}-v`, className: 'sec' }, field.combine()))
          continue
        }
        if (field.value === null || field.value === undefined || field.value === '') continue
        rows.push(...BufferField({ term: field.term, value: field.value, t, mono: field.mono }))
      }
      if (rows.length === 0) return null
      return h('div', { className: 'npu-buffer-sec' },
        h('div', { className: 'npu-buffer-sec-title' }, title),
        h('dl', { className: 'npu-buffer-kv' }, rows))
    }

    // Renders the parsed /server_info, /metrics, or /flush_cache result into the output buffer.
    function BufferNode({ result, t }) {
      const label = `${result.ip || '?'}:${result.port == null ? '' : result.port}`
      const when = formatClockTime(result.queryAt)
      const makeHead = (method, meta) => h('div', { className: 'npu-buffer-host', title: label },
        h('div', { className: 'npu-buffer-host-main' },
          h('span', null, label),
          h('span', { className: 'npu-method-badge' }, method)),
        h('div', { className: 'npu-buffer-host-meta' },
          ...(Array.isArray(meta) ? meta.filter(Boolean) : []),
          when ? h('span', null, when) : null))

      // A /metrics entry keeps a compact gauge grid plus the folded exposition.
      if (result.kind === 'metrics') {
        const ok = result.ok === true
        const data = result.data || {}
        const families = Array.isArray(data.families) ? data.families : []
        const summary = data.summary || {}
        const sampleCount = families.reduce(
          (total, family) => total + (Array.isArray(family.samples) ? family.samples.length : 0),
          0,
        )
        const head = makeHead('GET /metrics', [ok ? h('span', null, `${t('svcMetricsSamples', { count: sampleCount })}`) : null])
        if (!ok) {
          return h('div', { className: 'npu-buffer-group' }, head,
            h('div', { className: 'npu-buffer-node-err', role: 'alert' }, result.error))
        }
        const throughput = formatMetricNumber(summary.throughput, 1)
        const keyFields = [
          { term: 'mThroughput', value: throughput === null ? null : `${throughput} tok/s` },
          { term: 'mTokenUsage', value: formatMetricPercent(summary.token_usage) },
          { term: 'mRunning', value: formatMetricNumber(summary.running) },
          { term: 'mQueue', value: formatMetricNumber(summary.queued) },
          { term: 'mCacheHit', value: formatMetricPercent(summary.cache_hit) },
          { term: 'mUsedTokens', value: formatMetricNumber(summary.used_tokens) },
          { term: 'mPromptTokens', value: formatMetricNumber(summary.prompt_tokens) },
          { term: 'mGenTokens', value: formatMetricNumber(summary.generation_tokens) },
          { term: 'mRequests', value: formatMetricNumber(summary.requests) },
          { term: 'mRetracted', value: formatMetricNumber(summary.retracted) },
          { term: 'mTtft', value: formatMetricLatency(summary.ttft_seconds) },
          { term: 'mItl', value: formatMetricLatency(summary.itl_seconds) },
          { term: 'mE2e', value: formatMetricLatency(summary.e2e_seconds) },
        ].filter((field) => field.value !== null && field.value !== undefined && field.value !== '')
        // The full exposition stays available but folded, so the buffer stays short.
        const lines = []
        for (const family of families) {
          for (const sample of Array.isArray(family.samples) ? family.samples : []) {
            const labels = sample.labels || {}
            const names = Object.keys(labels)
            const labelText = names.length === 0
              ? ''
              : `{${names.map((name) => `${name}="${labels[name]}"`).join(',')}}`
            lines.push(`${family.name}${labelText} ${sample.value}`)
          }
        }
        const shown = lines.slice(0, METRICS_MAX_LINES)
        const hidden = lines.length - shown.length
        return h('div', { className: 'npu-buffer-group' },
          head,
          keyFields.length > 0
            ? h('div', { className: 'npu-buffer-sec' },
              h('div', { className: 'npu-buffer-sec-title' }, t('svcMetricsRuntime')),
              h('div', { className: 'npu-metrics-grid' },
                keyFields.map((field) => h('div', { key: field.term, className: 'npu-metric-tile' },
                  h('span', { className: 'npu-metric-k', title: t(field.term) }, t(field.term)),
                  h('span', { className: 'npu-metric-v' }, displayValue(field.value))))))
            : null,
          h('details', { className: 'npu-metrics-all' },
            h('summary', null, t('svcMetricsAll', { count: families.length })),
            h('div', { className: 'npu-metrics-raw' }, shown.join('\n')),
            hidden > 0 ? h('div', { className: 'npu-metrics-more' }, t('svcMetricsMore', { count: hidden })) : null),
        )
      }
      // A /flush_cache entry is reported as a short status line, not a field list.
      if (result.flush === true) {
        const ok = result.ok === true
        return h('div', { className: 'npu-buffer-group' },
          makeHead('POST /flush_cache'),
          h('div', { className: ok ? 'npu-buffer-ok' : 'npu-buffer-node-err', role: ok ? undefined : 'alert' },
            ok ? (result.info && result.info.message ? result.info.message : t('svcFlushed')) : result.error),
        )
      }
      if (!result.ok) {
        const detail = result.error || t('svcErr')
        return h('div', { className: 'npu-buffer-group' },
          makeHead('GET /server_info'),
          h('div', { className: 'npu-buffer-node-err', role: 'alert' }, detail),
        )
      }
      const info = result.info || {}
      const internal = summarizeInternalStates(info.internal_states)
      const card0 = info.internal_state_card0 || null
      const startup = info.startup_time || null
      const card0Text = card0
        ? [
            card0.last_gen_throughput != null ? `gen ${card0.last_gen_throughput} tok/s` : null,
            card0.effective_max_running_requests != null ? `max_req ${card0.effective_max_running_requests}` : null,
            card0.world_size != null ? `world ${card0.world_size}` : null,
            card0.memory_weight != null ? `w ${card0.memory_weight}GB` : null,
            card0.memory_kvcache != null ? `kv ${card0.memory_kvcache}GB` : null,
            card0.memory_startup_available != null ? `free ${card0.memory_startup_available}GB` : null,
            card0.token_capacity != null ? `cap ${card0.token_capacity}` : null,
          ].filter(Boolean).join(' · ') || null
        : null
      const startupText = startup
        ? [
            startup.load_weight != null ? `weights ${startup.load_weight.toFixed(1)}s` : null,
            startup.kv_cache_allocation != null ? `kv ${startup.kv_cache_allocation.toFixed(1)}s` : null,
            startup.scheduler_e2e != null ? `scheduler ${startup.scheduler_e2e.toFixed(1)}s` : null,
            startup.tokenizer_e2e != null ? `tokenizer ${startup.tokenizer_e2e.toFixed(1)}s` : null,
          ].filter(Boolean).join(' · ') || null
        : null
      const hasParallel = info.tp_size != null || info.pp_size != null || info.dp_size != null
      const sections = [
        BufferSection({
          title: t('svcSecModel'),
          t,
          fields: [
            { term: 'svcModelPath', value: info.model_path, mono: true },
            { term: 'svcTokenizerPath', value: info.tokenizer_path, mono: true },
            { term: 'svcServedName', value: info.served_model_name },
            { term: 'svcQuant', value: info.quantization },
            { term: 'svcDtype', value: info.dtype },
            { term: 'svcKvDtype', value: info.kv_cache_dtype },
            { term: 'svcContextLen', value: info.context_length },
            { term: 'svcDevice', value: info.device },
            { term: 'svcHostPort', value: info.host != null || info.port != null ? `${displayValue(info.host)}:${displayValue(info.port)}` : null },
            { term: 'svcWeightVer', value: info.weight_version },
            { term: 'svcUptime', value: info.uptime_seconds == null ? null : formatDurationSeconds(info.uptime_seconds) },
          ],
        }),
        BufferSection({
          title: t('svcSecParallel'),
          t,
          fields: [
            { key: 'parallel', hasValue: hasParallel, label: (tt) => tt('svcParallel'), title: t('svcParallelTitle'), combine: () =>
              `${t('svcTp')}=${displayValue(info.tp_size)}  ${t('svcPp')}=${displayValue(info.pp_size)}  ${t('svcDp')}=${displayValue(info.dp_size)}` },
            { term: 'svcEp', value: info.ep_size },
            { term: 'svcAttnDp', value: info.attn_dp_size },
            { term: 'svcWorld', value: info.world_size },
          ],
        }),
        BufferSection({
          title: t('svcSecMem'),
          t,
          fields: [
            { term: 'svcMemFrac', value: info.mem_fraction_static },
            { term: 'svcMaxRunning', value: info.max_running_requests },
            { term: 'svcMaxTotalTokens', value: info.max_total_tokens },
            { term: 'svcChunked', value: info.chunked_prefill_size },
            { term: 'svcMaxPrefill', value: info.max_prefill_tokens },
            { term: 'svcPageSize', value: info.page_size },
          ],
        }),
        BufferSection({
          title: t('svcSecBackend'),
          t,
          fields: [
            { term: 'svcAttn', value: info.attention_backend },
            { term: 'svcSampling', value: info.sampling_backend },
            { term: 'svcGrammar', value: info.grammar_backend },
            { term: 'svcCudaGraph', value: info.disable_cuda_graph },
            { term: 'svcTrustRemote', value: info.trust_remote_code },
          ],
        }),
        BufferSection({
          title: t('svcSecSpec'),
          t,
          fields: [
            { term: 'svcSpecAlgo', value: info.speculative_algorithm },
            { term: 'svcSpecSteps', value: info.speculative_num_steps },
            { term: 'svcSpecTokens', value: info.speculative_num_draft_tokens },
            { term: 'svcSpecPath', value: info.speculative_draft_model_path, mono: true },
          ],
        }),
        BufferSection({
          title: t('svcSecCache'),
          t,
          fields: [
            { term: 'svcHiCache', value: info.enable_hierarchical_cache },
            { term: 'svcHiRatio', value: info.hicache_ratio },
            { term: 'svcHiIo', value: info.hicache_io_backend },
            { term: 'svcHiLayout', value: info.hicache_mem_layout },
          ],
        }),
        BufferSection({
          title: t('svcSecPd'),
          t,
          fields: [
            { term: 'svcPdMode', value: info.disaggregation_mode },
            { term: 'svcPdBackend', value: info.disaggregation_transfer_backend },
            { term: 'svcPdBootstrap', value: info.disaggregation_bootstrap_port },
          ],
        }),
        BufferSection({
          title: t('svcSecRuntime'),
          t,
          fields: [
            { term: 'svcInternal', value: internal },
            { term: 'svcCard0', value: card0Text },
            { term: 'svcStartup', value: startupText },
            { term: 'svcMetrics', value: info.enable_metrics },
            { term: 'svcWatchdog', value: info.watchdog_timeout },
          ],
        }),
      ].filter(Boolean)

      return h('div', { className: 'npu-buffer-group' },
        makeHead('GET /server_info', [
          info.version != null ? h('span', null, `${t('svcVersion')} ${displayValue(info.version)}`) : null,
        ]),
        sections.length > 0
          ? h('div', { className: 'npu-buffer-sections' }, sections)
          : h('div', { className: 'npu-buffer-empty' }, t('svcNoFields')),
      )
    }

    // The output buffer region pinned below the host cards. It hosts the
    // query controls (host/port inputs + query buttons) and the append-only
    // history of shaped results, newest first.
    function ServiceConfigBuffer({
      state, hosts, target, recents, adminKey, keyRecents, t, onTarget, onAdminKey, onQuery, onMetrics, onFlush, onClear,
    }) {
      const busy = state.phase === 'loading'
      const flushing = state.flushing === true
      const metricsBusy = state.metricsLoading === true
      const [open, setOpen] = React.useState(false)
      const wrapRef = React.useRef(null)
      useDismissable(open, wrapRef, setOpen)

      // Mirror the Host's on-node single-curl command so the tooltip is what runs.
      const parsedTarget = parseTarget(target)
      // An empty IP is resolved on the host to the first configured node.
      const targetHost = parsedTarget.ip || '<node>'
      const queryUrl = `http://${targetHost}:${parsedTarget.port}/server_info`
      const describeQuery = () =>
        [
          `${t('svcTitleSsh')} <node>`,
          `curl -sS -m 8 -w "\\n__NPU_HTTP__%{http_code}" "${queryUrl}"`,
          `ps -o etimes= -p "$(pgrep -f 'sglang.launch_server|sglang serve' | head -1)"`,
        ].join('\n')
      const metricsUrl = `http://${targetHost}:${parsedTarget.port}/metrics`
      const describeMetrics = () =>
        [
          `${t('svcTitleSsh')} <node>`,
          `curl -sS -m 8 -w "\\n__NPU_HTTP__%{http_code}" "${metricsUrl}"`,
        ].join('\n')

      const recentItems = []
      const seenTargets = new Set()
      for (const value of recents) {
        if (typeof value !== 'string' || value === '' || value === target || seenTargets.has(value)) continue
        seenTargets.add(value)
        recentItems.push(value)
      }
      const activeNodeItems = []
      const hostList = Array.isArray(hosts) ? hosts : []
      const onlineHosts = hostList
        .filter((host) => host && host.ok && host.label)
        .sort((a, b) => {
          const aw = Array.isArray(a.workloads) && a.workloads.length > 0 ? 1 : 0
          const bw = Array.isArray(b.workloads) && b.workloads.length > 0 ? 1 : 0
          return bw - aw
        })
      for (const host of onlineHosts) {
        const value = `${host.label}:${DEFAULT_SERVICE_PORT}`
        if (value === target || seenTargets.has(value)) continue
        seenTargets.add(value)
        const firstModel = Array.isArray(host.workloads) && host.workloads.length > 0 ? host.workloads[0].model : ''
        activeNodeItems.push({ value, sub: firstModel })
      }

      const pick = (value) => {
        onTarget(value)
        setOpen(false)
      }
      const hasAnySuggestion = recentItems.length > 0 || activeNodeItems.length > 0
      const dropList = open
        ? h('ul', { className: 'npu-menu', role: 'listbox', 'aria-label': t('svcRecentTitle') },
          !hasAnySuggestion
            ? h('li', { className: 'npu-menu-empty' }, t('svcRecentEmpty'))
            : [
                ...(recentItems.length > 0
                  ? [
                      h('li', { key: 'g-recent', className: 'npu-menu-group', role: 'presentation' }, t('svcRecentTitle')),
                      ...recentItems.map((value) => h('li', { key: `r-${value}`, className: 'npu-menu-item' },
                        h('button', {
                          type: 'button',
                          className: 'npu-menu-btn',
                          role: 'option',
                          'aria-selected': value === target ? 'true' : 'false',
                          onClick: () => pick(value),
                          onMouseDown: (event) => event.preventDefault(),
                        }, h('span', null, value)))),
                    ]
                  : []),
                ...(activeNodeItems.length > 0
                  ? [
                      h('li', { key: 'g-nodes', className: 'npu-menu-group', role: 'presentation' }, t('svcActiveNodes')),
                      ...activeNodeItems.map((item) => h('li', { key: `n-${item.value}`, className: 'npu-menu-item' },
                        h('button', {
                          type: 'button',
                          className: 'npu-menu-btn',
                          role: 'option',
                          'aria-selected': item.value === target ? 'true' : 'false',
                          onClick: () => pick(item.value),
                          onMouseDown: (event) => event.preventDefault(),
                        },
                        h('span', null, item.value),
                        item.sub ? h('span', { className: 'npu-menu-sub', title: item.sub }, item.sub) : null))),
                    ]
                  : []),
              ])
        : null

      // Admin key: optional, with its own dropdown of recent keys.
      const [keyOpen, setKeyOpen] = React.useState(false)
      const keyWrapRef = React.useRef(null)
      useDismissable(keyOpen, keyWrapRef, setKeyOpen)
      const keySuggestions = keyRecents.filter(
        (value) => typeof value === 'string' && value !== '' && value !== adminKey,
      )
      const keyField = h('span', { className: 'npu-svc-field', ref: keyWrapRef },
        h('span', { className: 'npu-svc-label' }, t('svcAdminKeyLabel')),
        h('span', { className: 'npu-combo' },
          h('input', {
            type: 'text',
            className: 'npu-svc-input npu-svc-input-key',
            value: adminKey,
            placeholder: t('svcAdminKeyPlaceholder'),
            onChange: (event) => onAdminKey(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                setKeyOpen(false)
                onQuery()
              } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                setKeyOpen(true)
              }
            },
            onFocus: () => setKeyOpen(true),
            'aria-label': t('svcAdminKeyLabel'),
            'aria-expanded': keyOpen ? 'true' : 'false',
            'aria-haspopup': 'listbox',
            spellcheck: 'false',
            autoComplete: 'off',
          }),
          h('button', {
            type: 'button',
            className: keyOpen ? 'npu-combo-toggle open' : 'npu-combo-toggle',
            onClick: () => setKeyOpen((prev) => !prev),
            title: t('svcRecentKeysTitle'),
            'aria-label': t('svcRecentKeysTitle'),
            'aria-expanded': keyOpen ? 'true' : 'false',
            tabIndex: -1,
          }, ChevronIcon()),
          keyOpen
            ? h('ul', { className: 'npu-menu', role: 'listbox', 'aria-label': t('svcRecentKeysTitle') },
              keySuggestions.length === 0
                ? h('li', { className: 'npu-menu-empty' }, t('svcRecentEmpty'))
                : keySuggestions.map((value) => h('li', { key: value, className: 'npu-menu-item' },
                  h('button', {
                    type: 'button',
                    className: 'npu-menu-btn',
                    role: 'option',
                    onClick: () => {
                      onAdminKey(value)
                      setKeyOpen(false)
                    },
                    onMouseDown: (event) => event.preventDefault(),
                  }, h('span', null, value)))))
            : null))

      const targetField = h('span', { className: 'npu-svc-field', ref: wrapRef },
        h('span', { className: 'npu-svc-label' }, t('svcTargetLabel')),
        h('span', { className: 'npu-combo' },
          h('input', {
            type: 'text',
            className: 'npu-svc-input',
            value: target,
            placeholder: t('svcTargetPlaceholder'),
            onChange: (event) => onTarget(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') {
                setOpen(false)
                onQuery()
              } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                setOpen(true)
              }
            },
            onFocus: () => setOpen(true),
            'aria-label': t('svcTargetLabel'),
            'aria-expanded': open ? 'true' : 'false',
            'aria-haspopup': 'listbox',
            spellcheck: 'false',
            autoComplete: 'off',
          }),
          h('button', {
            type: 'button',
            className: open ? 'npu-combo-toggle open' : 'npu-combo-toggle',
            onClick: () => setOpen((prev) => !prev),
            title: t('svcRecentTitle'),
            'aria-label': t('svcRecentTitle'),
            'aria-expanded': open ? 'true' : 'false',
            tabIndex: -1,
          }, ChevronIcon()),
          dropList))

      const controls = h('div', { className: 'npu-svc-form' },
        targetField,
        keyField,
        h('div', { className: 'npu-svc-actions' },
          h('button', {
            type: 'button',
            className: busy ? 'npu-svc loading' : 'npu-svc',
            onClick: onQuery,
            disabled: busy || metricsBusy,
            'aria-busy': busy ? 'true' : undefined,
            title: describeQuery(),
          }, busy ? t('svcBusy') : '/server_info'),
          h('button', {
            type: 'button',
            className: metricsBusy ? 'npu-svc loading' : 'npu-svc',
            onClick: onMetrics,
            disabled: metricsBusy || busy,
            'aria-busy': metricsBusy ? 'true' : undefined,
            title: describeMetrics(),
          }, metricsBusy ? t('svcBusy') : '/metrics'),
          h('button', {
            type: 'button',
            className: flushing ? 'npu-svc warn loading' : 'npu-svc warn',
            onClick: onFlush,
            disabled: flushing || busy || metricsBusy,
            'aria-busy': flushing ? 'true' : undefined,
            title: t('svcFlushTitle'),
          }, flushing ? t('svcFlushing') : '/flush_cache')),
      )
      const entries = Array.isArray(state.entries) ? state.entries : []
      const body = entries.length === 0
        ? h('div', { className: 'npu-buffer-empty' }, t('svcEmpty'))
        : entries.map((entry, index) => h(BufferNode, { key: entry.key || `${entry.ip}:${entry.port}:${index}`, result: entry, t }))
      return h('section', { className: 'npu-buffer', 'aria-label': t('svcBufferTitle') },
        h('div', { className: 'npu-buffer-head' },
          h('div', { className: 'npu-buffer-head-left' },
            h('span', { className: 'npu-buffer-title' }, t('svcBufferTitle')),
            h('span', { className: 'npu-buffer-hint', 'aria-live': 'polite' },
              busy ? t('svcLoading') : metricsBusy ? t('svcMetricsLoading') : entries.length > 0 ? t('svcHistoryCount', { count: entries.length }) : '')),
          entries.length > 0
            ? h('button', {
              type: 'button',
              className: 'npu-btn',
              onClick: onClear,
              title: t('svcClear'),
              'aria-label': t('svcClear'),
            }, t('svcClear'))
            : null),
        h('div', { className: 'npu-svc-bar' }, controls),
        h('div', { className: 'npu-buffer-body' }, body),
      )
    }

    function snapshotWithClusters(current, data, hosts) {
      const clusters = []
      for (const host of hosts) {
        const tag = host.cluster || 'other'
        let group = clusters.find((item) => item.cluster === tag)
        if (!group) {
          group = { cluster: tag, hosts: [], ok: 0, failed: 0, status: 'online', reason: null }
          clusters.push(group)
        }
        group.hosts.push(host.id)
        if (host.ok) group.ok += 1
        else group.failed += 1
      }
      for (const group of clusters) {
        const members = hosts.filter((host) => (host.cluster || 'other') === group.cluster)
        const failed = members.filter((host) => !host.ok)
        if (group.ok === members.length) {
          group.status = 'online'
          group.reason = null
        } else if (group.ok > 0) {
          group.status = 'partial'
          group.reason = (failed.find((host) => host.error) || {}).error || null
        } else {
          if (failed.length > 0 && failed.every((host) => host.code === 'E_ROUTE')) {
            group.status = 'vpn_offline'
          } else if (failed.some((host) => host.code === 'E_PROXY')) {
            group.status = 'proxy_error'
          } else {
            group.status = 'error'
          }
          group.reason = (failed.find((host) => host.error) || {}).error || null
        }
      }
      return { ...(current || {}), ...data, hosts, clusters }
    }

    // Merge a one-node response into the current all-node snapshot without
    // disturbing cards refreshed by other requests. Cluster totals are derived
    // again so the UI never sees counts belonging only to the filtered response.
    function mergeHostSnapshot(current, data) {
      const hosts = current && Array.isArray(current.hosts) ? [...current.hosts] : []
      const incomingHosts = data && Array.isArray(data.hosts) ? data.hosts : []
      const updatedAt = (data && data.now) || new Date().toISOString()
      for (const incoming of incomingHosts) {
        const stamped = { ...incoming, updatedAt }
        const index = hosts.findIndex((host) => String(host.id) === String(incoming.id))
        if (index === -1) hosts.push(stamped)
        else hosts[index] = stamped
      }
      return snapshotWithClusters(current, data, hosts)
    }

    // A full response may have started before one or more manual card refreshes.
    // Preserve any card whose manual request has a newer sequence, including a
    // manual failure, instead of replacing its fresh state with an older poll.
    // The host reports the complete configured id list, so a poll filtered to
    // active cards neither drops inactive cards nor keeps removed ones.
    function mergeGlobalSnapshot(current, data, version, manualVersions, appliedVersions) {
      const currentHosts = current && Array.isArray(current.hosts) ? current.hosts : []
      const incomingHosts = data && Array.isArray(data.hosts) ? data.hosts : []
      const configured = data && Array.isArray(data.allNodeIds) ? data.allNodeIds.map(String) : null
      const updatedAt = (data && data.now) || new Date().toISOString()
      if (!configured) {
        const hosts = incomingHosts.map((incoming) => {
          const id = String(incoming.id)
          const currentHost = currentHosts.find((host) => String(host.id) === id)
          const hasNewerCard = (manualVersions.get(id) || 0) > version || (appliedVersions.get(id) || 0) > version
          if (currentHost && hasNewerCard) return currentHost
          appliedVersions.set(id, version)
          return { ...incoming, updatedAt }
        })
        for (const currentHost of currentHosts) {
          const id = String(currentHost.id)
          const hasNewerCard = (manualVersions.get(id) || 0) > version || (appliedVersions.get(id) || 0) > version
          if (hasNewerCard && !hosts.some((host) => String(host.id) === id)) {
            hosts.push(currentHost)
          }
        }
        return snapshotWithClusters(current, data, hosts)
      }
      const incomingById = new Map(incomingHosts.map((host) => [String(host.id), host]))
      const currentById = new Map(currentHosts.map((host) => [String(host.id), host]))
      const hosts = []
      for (const id of configured) {
        const incoming = incomingById.get(id)
        const currentHost = currentById.get(id)
        const hasNewerCard = (manualVersions.get(id) || 0) > version || (appliedVersions.get(id) || 0) > version
        if (incoming) {
          if (currentHost && hasNewerCard) {
            hosts.push(currentHost)
          } else {
            appliedVersions.set(id, version)
            hosts.push({ ...incoming, updatedAt })
          }
        } else if (currentHost) {
          // Not part of this poll (its lease expired or it is new): keep the
          // last snapshot until the card is refreshed again.
          hosts.push(currentHost)
        }
      }
      return snapshotWithClusters(current, data, hosts)
    }

    // Every card owns its ten-minute lease. Refreshing one card renews only
    // that card; each poll asks the host for just the cards whose lease is
    // still live. Expired cards keep their last snapshot but are not requested
    // again and stop showing the scanning ring. Timers belong to the plugin
    // store, not the routed page: switching main panels does not interrupt
    // them, while plugin disposal cancels everything.
    function createMonitorStore(t) {
      let state = {
        phase: 'idle',
        snapshot: null,
        error: '',
        refreshing: [],
        active: [],
      }
      let countdownTimer = null
      let pollTimer = null
      let abortController = null
      const nodeControllers = new Map()
      const manualVersions = new Map()
      const appliedVersions = new Map()
      // id -> lease deadline (ms). An id in knownIds without a deadline has
      // expired; a configured id missing from knownIds is newly added.
      const deadlines = new Map()
      const knownIds = new Set()
      let requestVersion = 0
      let alive = true
      let discoverAll = false
      let discoverStartedAt = 0
      // True when this store was created from a persisted lease state; the
      // first start() call (panel mount) must resume that state, not reset it.
      let restored = false
      const listeners = new Set()

      function readSavedLease() {
        try {
          const raw = window.localStorage.getItem(LEASE_STORAGE_KEY)
          if (!raw) return null
          const parsed = JSON.parse(raw)
          if (!parsed || parsed.v !== 1 || typeof parsed !== 'object') return null
          return parsed
        } catch {
          return null
        }
      }

      // Restore persisted leases and the last snapshot. Deadlines are absolute
      // epoch milliseconds, so time spent unloaded still counts against them.
      {
        const saved = readSavedLease()
        if (saved) {
          const now = Date.now()
          if (saved.snapshot && typeof saved.snapshot === 'object') {
            state = { ...state, snapshot: saved.snapshot }
            for (const host of Array.isArray(saved.snapshot.hosts) ? saved.snapshot.hosts : []) {
              if (host && host.id !== undefined && host.id !== null) knownIds.add(String(host.id))
            }
          }
          if (Array.isArray(saved.knownIds)) {
            for (const id of saved.knownIds) knownIds.add(String(id))
          }
          const savedDeadlines = saved.deadlines && typeof saved.deadlines === 'object' ? saved.deadlines : {}
          for (const [id, until] of Object.entries(savedDeadlines)) {
            const key = String(id)
            knownIds.add(key)
            const at = Number(until)
            if (Number.isFinite(at) && at > now) deadlines.set(key, at)
          }
          if (saved.phase === 'running' || saved.phase === 'timeout' || saved.phase === 'manual') {
            restored = true
            const active = activeIds()
            state = { ...state, active, phase: active.length > 0 ? 'running' : 'timeout' }
          }
        }
      }

      function persist() {
        try {
          const savedDeadlines = {}
          for (const [id, until] of deadlines) savedDeadlines[id] = until
          window.localStorage.setItem(LEASE_STORAGE_KEY, JSON.stringify({
            v: 1,
            phase: state.phase,
            deadlines: savedDeadlines,
            knownIds: [...knownIds],
            snapshot: state.snapshot,
          }))
        } catch {
          /* storage can be unavailable; leases then last for this page only */
        }
      }

      function update(patch) {
        state = { ...state, ...patch }
        persist()
        for (const listener of listeners) listener(state)
      }

      function activeIds() {
        const now = Date.now()
        const ids = []
        for (const [id, until] of deadlines) if (until > now) ids.push(id)
        return ids
      }

      function sameIds(a, b) {
        if (a.length !== b.length) return false
        const set = new Set(a)
        return b.every((id) => set.has(id))
      }

      function syncActive(extra) {
        const active = activeIds()
        const patch = extra ? { ...extra } : {}
        if (!sameIds(active, state.active)) patch.active = active
        if (Object.keys(patch).length > 0) update(patch)
      }

      function pruneExpired() {
        const now = Date.now()
        for (const [id, until] of deadlines) if (until <= now) deadlines.delete(id)
      }

      // Give one or more cards a fresh ten-minute lease. The first live card
      // restarts the countdown.
      function renew(ids) {
        const until = Date.now() + LEASE_MS
        for (const id of ids) {
          const key = String(id)
          deadlines.set(key, until)
          knownIds.add(key)
        }
        const patch = {}
        if (state.phase !== 'running') {
          patch.phase = 'running'
          startCountdown()
        }
        syncActive(patch)
      }

      // Learn the complete configured id list reported by the host: drop cards
      // removed from nodes.json, and start the lease of a newly added card.
      function reconcileConfigured(configured, returnedHosts) {
        const now = Date.now()
        if (configured) {
          const wanted = new Set(configured)
          for (const id of [...knownIds]) {
            if (!wanted.has(id)) {
              knownIds.delete(id)
              deadlines.delete(id)
            }
          }
          for (const id of configured) {
            if (!knownIds.has(id)) {
              knownIds.add(id)
              deadlines.set(id, now + LEASE_MS)
            }
          }
        } else {
          for (const host of returnedHosts || []) {
            const id = String(host.id)
            if (!knownIds.has(id)) {
              knownIds.add(id)
              deadlines.set(id, now + LEASE_MS)
            }
          }
        }
        syncActive()
      }

      function clearTimers() {
        if (countdownTimer !== null) {
          clearInterval(countdownTimer)
          countdownTimer = null
        }
        if (pollTimer !== null) {
          clearTimeout(pollTimer)
          pollTimer = null
        }
      }

      function stop(reason) {
        if (!alive || state.phase === 'idle') return
        clearTimers()
        if (abortController) {
          abortController.abort()
          abortController = null
        }
        for (const controller of nodeControllers.values()) controller.abort()
        nodeControllers.clear()
        deadlines.clear()
        discoverAll = false
        update({ phase: reason, refreshing: [], active: [] })
      }

      function schedule(delay) {
        if (pollTimer !== null) clearTimeout(pollTimer)
        pollTimer = setTimeout(() => {
          pollTimer = null
          void poll()
        }, delay)
      }

      async function requestSnapshot(controller, query) {
        const url = query ? `${ROUTE}?${query}` : ROUTE
        return fetchJson(url, {
          signal: controller.signal,
          cache: 'no-store',
          headers: { accept: 'application/json' },
        })
      }

      async function poll() {
        if (!alive || state.phase !== 'running' || abortController) return
        pruneExpired()
        if (!discoverAll && activeIds().length === 0) {
          stop('timeout')
          return
        }
        const startedAt = Date.now()
        const version = ++requestVersion
        const controller = new AbortController()
        abortController = controller
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          controller.abort()
        }, FETCH_TIMEOUT_MS)
        const query = discoverAll
          ? ''
          : `nodes=${activeIds().map(encodeURIComponent).join(',')}`

        try {
          const data = await requestSnapshot(controller, query)
          if (!alive || state.phase !== 'running' || abortController !== controller) return
          if (data && data.ok) {
            const configured = Array.isArray(data.allNodeIds) ? data.allNodeIds.map(String) : null
            reconcileConfigured(configured, data.hosts)
            if (discoverAll && (!configured || configured.length > 0)) discoverAll = false
            update({ snapshot: mergeGlobalSnapshot(state.snapshot, data, version, manualVersions, appliedVersions), error: '' })
          } else {
            update({ error: (data && data.error) || t('error') })
          }
        } catch (failure) {
          if (!alive || state.phase !== 'running' || abortController !== controller) return
          if (failure && failure.name === 'AbortError') {
            if (timedOut) update({ error: t('error') })
            return
          }
          update({ error: String((failure && failure.message) || failure) })
        } finally {
          clearTimeout(timer)
          // An aborted, superseded request owns neither the new controller
          // nor the next schedule; only the latest request may clean up.
          const isCurrent = abortController === controller
          if (isCurrent) abortController = null
          if (isCurrent && alive && state.phase === 'running') {
            schedule(Math.max(0, POLL_MS - (Date.now() - startedAt)))
          }
        }
      }

      function startCountdown() {
        if (countdownTimer !== null) clearInterval(countdownTimer)
        countdownTimer = setInterval(() => {
          if (state.phase !== 'running') return
          pruneExpired()
          const active = activeIds()
          if (active.length === 0) {
            // A first start has no card ids until the host answers; give that
            // discovery request the same ten-minute window.
            if (discoverAll && Date.now() - discoverStartedAt < LEASE_MS) return
            stop('timeout')
            return
          }
          if (!sameIds(active, state.active)) update({ active })
        }, 1000)
      }

      function snapshotHostIds() {
        const hosts = state.snapshot && Array.isArray(state.snapshot.hosts) ? state.snapshot.hosts : []
        return hosts.map((host) => String(host.id))
      }

      function beginFresh() {
        discoverAll = true
        discoverStartedAt = Date.now()
        renew(snapshotHostIds())
        update({ error: '' })
        void poll()
      }

      function start() {
        if (!alive) return
        if (restored) {
          restored = false
          pruneExpired()
          const active = activeIds()
          if (active.length > 0) {
            // Resume the persisted leases exactly where they were.
            update({ phase: 'running', active })
            startCountdown()
            void poll()
          } else if (state.snapshot || knownIds.size > 0) {
            // Every saved lease has already expired: stay stopped.
            update({ phase: 'timeout', active: [] })
          } else {
            beginFresh()
          }
          return
        }
        if (state.phase === 'running') return
        beginFresh()
      }

      function refreshAll() {
        if (!alive) return
        restored = false
        if (abortController) {
          abortController.abort()
          abortController = null
        }
        if (pollTimer !== null) {
          clearTimeout(pollTimer)
          pollTimer = null
        }
        discoverAll = true
        discoverStartedAt = Date.now()
        renew(snapshotHostIds())
        update({ error: '' })
        void poll()
      }

      function setNodeFailure(id, message) {
        const currentHosts = state.snapshot && Array.isArray(state.snapshot.hosts) ? state.snapshot.hosts : []
        const currentHost = currentHosts.find((host) => String(host.id) === id)
        const host = {
          ...(currentHost || { id, label: id, cluster: 'other' }),
          ok: false,
          code: 'E_REQUEST',
          error: message,
        }
        update({ snapshot: mergeHostSnapshot(state.snapshot, { hosts: [host], now: new Date().toISOString() }) })
      }

      function acceptManualResult(id, version) {
        // A full poll that started later may already have applied a newer card.
        // Ignore this older manual completion rather than letting response order
        // decide which success or failure is visible.
        if ((appliedVersions.get(id) || 0) > version) return false
        appliedVersions.set(id, version)
        return true
      }

      async function refreshNode(id) {
        if (!alive || nodeControllers.has(id)) return
        restored = false
        const version = ++requestVersion
        manualVersions.set(id, version)
        renew([id])
        // A refresh after expiry resumes only this card's lease; the clicked
        // card is fetched now, and the next tick covers the other live cards.
        if (pollTimer === null && !abortController) schedule(POLL_MS)
        const controller = new AbortController()
        nodeControllers.set(id, controller)
        update({ refreshing: [...state.refreshing.filter((item) => item !== id), id] })
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          controller.abort()
        }, FETCH_TIMEOUT_MS)

        try {
          const data = await requestSnapshot(controller, `node=${encodeURIComponent(id)}`)
          if (!alive || nodeControllers.get(id) !== controller || !acceptManualResult(id, version)) return
          if (data && data.ok) {
            const configured = Array.isArray(data.allNodeIds) ? data.allNodeIds.map(String) : null
            reconcileConfigured(configured, data.hosts)
            update({ snapshot: mergeHostSnapshot(state.snapshot, data) })
          } else {
            setNodeFailure(id, (data && data.error) || t('error'))
          }
        } catch (failure) {
          if (!alive || nodeControllers.get(id) !== controller || !acceptManualResult(id, version)) return
          if (failure && failure.name === 'AbortError') {
            if (timedOut) setNodeFailure(id, t('errTimeout'))
            return
          }
          setNodeFailure(id, String((failure && failure.message) || failure))
        } finally {
          clearTimeout(timer)
          const isCurrent = nodeControllers.get(id) === controller
          if (isCurrent) nodeControllers.delete(id)
          if (alive && isCurrent) update({ refreshing: state.refreshing.filter((item) => item !== id) })
        }
      }

      async function refreshCluster(ids) {
        const wanted = Array.isArray(ids) ? ids.map(String).filter((id) => id !== '') : []
        if (!alive || wanted.length === 0) return
        const targets = wanted.filter((id) => !nodeControllers.has(id))
        if (targets.length === 0) return
        restored = false
        const version = ++requestVersion
        for (const id of targets) manualVersions.set(id, version)
        renew(targets)
        if (pollTimer === null && !abortController) schedule(POLL_MS)
        const controller = new AbortController()
        for (const id of targets) nodeControllers.set(id, controller)
        const targetSet = new Set(targets)
        update({ refreshing: [...state.refreshing.filter((id) => !targetSet.has(id)), ...targets] })
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          controller.abort()
        }, FETCH_TIMEOUT_MS)

        try {
          const data = await requestSnapshot(controller, `nodes=${targets.map(encodeURIComponent).join(',')}`)
          if (!alive) return
          const activeTargets = targets.filter((id) => nodeControllers.get(id) === controller)
          if (activeTargets.length === 0) return
          if (data && data.ok) {
            const configured = Array.isArray(data.allNodeIds) ? data.allNodeIds.map(String) : null
            reconcileConfigured(configured, data.hosts)
            const acceptedHosts = (Array.isArray(data.hosts) ? data.hosts : []).filter((host) => {
              const id = String(host.id)
              return nodeControllers.get(id) === controller && acceptManualResult(id, version)
            })
            if (acceptedHosts.length > 0) {
              update({ snapshot: mergeHostSnapshot(state.snapshot, { ...data, hosts: acceptedHosts }) })
            }
          } else {
            const message = (data && data.error) || t('error')
            for (const id of activeTargets) {
              if (acceptManualResult(id, version)) setNodeFailure(id, message)
            }
          }
        } catch (failure) {
          if (!alive) return
          const activeTargets = targets.filter((id) => nodeControllers.get(id) === controller)
          if (activeTargets.length === 0) return
          if (failure && failure.name === 'AbortError') {
            if (timedOut) {
              for (const id of activeTargets) {
                if (acceptManualResult(id, version)) setNodeFailure(id, t('errTimeout'))
              }
            }
            return
          }
          const message = String((failure && failure.message) || failure)
          for (const id of activeTargets) {
            if (acceptManualResult(id, version)) setNodeFailure(id, message)
          }
        } finally {
          clearTimeout(timer)
          const released = new Set()
          for (const id of targets) {
            if (nodeControllers.get(id) === controller) {
              nodeControllers.delete(id)
              released.add(id)
            }
          }
          if (alive && released.size > 0) {
            update({ refreshing: state.refreshing.filter((id) => !released.has(id)) })
          }
        }
      }

      return {
        getState: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        start,
        refreshAll,
        refreshNode,
        refreshCluster,
        stop,
        dispose() {
          if (!alive) return
          alive = false
          clearTimers()
          if (abortController) abortController.abort()
          abortController = null
          for (const controller of nodeControllers.values()) controller.abort()
          nodeControllers.clear()
          listeners.clear()
        },
      }
    }

    // Dashboard pages stay mounted per panel key; a host that hides inactive
    // panels keeps that mount inside its layout and the panel still fills the
    // box, so an empty box reliably means "hidden". Mount counts as one entry,
    // and an IntersectionObserver reports later transitions into view.
    function startsHidden(node) {
      return node.clientWidth === 0 || node.clientHeight === 0
    }

    function createPanel(t, monitor) {
      return function Panel() {
        const [state, setView] = React.useState(() => monitor.getState())
        // Append-only history (newest first), so earlier queries stay visible.
        const [cfg, setCfg] = React.useState({ phase: 'idle', entries: [], error: '', at: 0 })
        // One editable "IP:port" target plus its most-recent suggestions.
        const [svcTarget, setSvcTarget] = React.useState(() => readTargetRecents()[0] || '')
        const [recents, setRecents] = React.useState(() => readTargetRecents())
        const [adminKey, setAdminKey] = React.useState(DEFAULT_ADMIN_KEY)
        const [keyRecents, setKeyRecents] = React.useState(() => readKeyRecents())
        const seqRef = React.useRef(0)
        const rootRef = React.useRef(null)
        React.useEffect(() => monitor.subscribe(setView), [])
        const { phase, snapshot, error, refreshing, active } = state
        const activeIds = Array.isArray(active) ? active : []

        // Read-only /server_info query against the combined "IP:port" target.
        // A bare IP (or an empty field) uses the default port / IP. Each query
        // prepends a history entry and records the target for suggestions.
        const svcBusy = cfg.phase === 'loading'
        async function queryServiceConfig() {
          if (svcBusy) return
          const parsed = parseTarget(svcTarget)
          const ip = parsed.ip
          const port = parsed.port || DEFAULT_SERVICE_PORT
          const label = `${ip}:${port}`
          const bearer = adminKey.trim() || DEFAULT_ADMIN_KEY
          const queryAt = Date.now()
          const key = `q${++seqRef.current}`
          setCfg((prev) => ({ ...prev, phase: 'loading', error: '', at: queryAt }))
          let entry
          try {
            const params = new URLSearchParams({ ip, port })
            if (bearer !== '') params.set('admin_key', bearer)
            const data = await fetchJson(`api/npu-monitor/server-info?${params.toString()}`, {
              cache: 'no-store',
              headers: { accept: 'application/json' },
            })
            if (!data || !data.ok) throw new Error((data && data.error) || t('svcErr'))
            entry = { ...data, key, queryAt }
          } catch (failure) {
            entry = {
              key,
              ip,
              port: Number(port),
              ok: false,
              error: String((failure && failure.message) || failure),
              queryAt,
            }
          }
          // Most-recent-first suggestion list, de-duplicated. An empty target
          // is resolved on the host, so there is no concrete label to keep.
          if (ip !== '') {
            setRecents((prev) => {
              const next = [label, ...prev.filter((item) => item !== label)].slice(0, TARGET_RECENT_LIMIT)
              writeTargetRecents(next)
              return next
            })
          }
          if (bearer !== '') {
            setKeyRecents((prev) => {
              const next = [bearer, ...prev.filter((item) => item !== bearer)].slice(0, TARGET_RECENT_LIMIT)
              writeKeyRecents(next)
              return next
            })
          }
          setCfg((prev) => ({
            phase: 'idle',
            error: '',
            at: queryAt,
            entries: [entry, ...prev.entries].slice(0, SERVICE_HISTORY_LIMIT),
          }))
        }
        function clearServiceConfig() {
          setCfg({ phase: 'idle', entries: [], error: '', at: 0 })
        }

        // Read-only /metrics query against the same target. The endpoint belongs
        // to the serving process (not the router), so it needs no admin key.
        async function queryMetrics() {
          if (svcBusy || cfg.metricsLoading === true) return
          const parsed = parseTarget(svcTarget)
          const ip = parsed.ip
          const port = parsed.port || DEFAULT_SERVICE_PORT
          const label = `${ip}:${port}`
          const queryAt = Date.now()
          const key = `m${++seqRef.current}`
          setCfg((prev) => ({ ...prev, metricsLoading: true, error: '' }))
          let entry
          try {
            const params = new URLSearchParams({ ip, port })
            const data = await fetchJson(`${METRICS_ROUTE}?${params.toString()}`, {
              cache: 'no-store',
              headers: { accept: 'application/json' },
            })
            if (!data || !data.ok) throw new Error((data && data.error) || t('svcErr'))
            entry = {
              kind: 'metrics',
              key,
              queryAt,
              ip: data.ip || ip,
              port: Number(port),
              ok: true,
              data: data.data,
            }
          } catch (failure) {
            entry = {
              kind: 'metrics',
              key,
              queryAt,
              ip,
              port: Number(port),
              ok: false,
              error: String((failure && failure.message) || failure),
            }
          }
          if (ip !== '') {
            setRecents((prev) => {
              const next = [label, ...prev.filter((item) => item !== label)].slice(0, TARGET_RECENT_LIMIT)
              writeTargetRecents(next)
              return next
            })
          }
          setCfg((prev) => ({
            ...prev,
            metricsLoading: false,
            entries: [entry, ...prev.entries].slice(0, SERVICE_HISTORY_LIMIT),
          }))
        }

        // POST /flush_cache against the current target. A PD deployment can be
        // flushed in one go by typing both endpoints separated by a comma, or
        // by adding a secondary target; here we flush what the field names.
        async function flushServiceCache() {
          if (cfg.flushing === true || cfg.phase === 'loading') return
          const parsed = parseTarget(svcTarget)
          const ip = parsed.ip
          const port = parsed.port || DEFAULT_SERVICE_PORT
          const target = `${ip}:${port}`
          const bearer = adminKey.trim() || DEFAULT_ADMIN_KEY
          const flushAt = Date.now()
          const key = `f${++seqRef.current}`
          setCfg((prev) => ({ ...prev, flushing: true, error: '', at: flushAt }))
          let entry
          try {
            const data = await fetchJson('api/npu-monitor/flush-cache', {
              method: 'POST',
              cache: 'no-store',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              // The key travels in the body, never the URL.
              body: JSON.stringify({ targets: target, admin_key: bearer }),
            })
            if (!data || !data.ok) throw new Error((data && data.error) || t('svcErr'))
            const results = Array.isArray(data.results) ? data.results : []
            const first = results[0] || {}
            entry = {
              key,
              flush: true,
              ip: first.ip || ip,
              port: Number(port),
              ok: first.ok === true,
              info: first.ok === true ? { message: first.message || 'Cache flushed.' } : null,
              error: first.ok === true ? '' : (first.error || t('svcFlushFailed')),
              queryAt: flushAt,
            }
          } catch (failure) {
            entry = {
              key,
              flush: true,
              ip,
              port: Number(port),
              ok: false,
              error: String((failure && failure.message) || failure),
              queryAt: flushAt,
            }
          }
          if (bearer !== '') {
            setKeyRecents((prev) => {
              const next = [bearer, ...prev.filter((item) => item !== bearer)].slice(0, TARGET_RECENT_LIMIT)
              writeKeyRecents(next)
              return next
            })
          }
          setCfg((prev) => ({
            phase: 'idle',
            flushing: false,
            error: '',
            at: flushAt,
            entries: [entry, ...prev.entries].slice(0, SERVICE_HISTORY_LIMIT),
          }))
        }

        const running = phase === 'running'
        const hosts = snapshot && Array.isArray(snapshot.hosts) ? snapshot.hosts : []
        const snapshotTime = formatClockTime(snapshot && snapshot.now)
        const allBusy = hosts.length > 0 && hosts.every((host) => refreshing.includes(String(host.id)))
        const stoppedLabel = phase === 'manual'
          ? t('stoppedManual')
          : phase === 'timeout'
            ? t('stoppedTimeout')
            : ''
        const announcement = running ? t('started') : stoppedLabel
        const headStatus = stoppedLabel
          ? h('span', { className: 'npu-session-state', 'aria-hidden': 'true' },
            h('span', { className: 'npu-head-dot paused' }),
            snapshotTime ? `${stoppedLabel} · ${snapshotTime}` : stoppedLabel)
          : running && snapshotTime
            ? h('span', { className: 'npu-session-state', 'aria-hidden': 'true' },
              h('span', { className: 'npu-head-dot' }),
              t('updatedAt', { time: snapshotTime }))
            : null

        // Mount counts as one entry; later entries come from the page becoming
        // visible again. Hidden pages are never entered in between, so an entry
        // that finds the lease already running (Stop, timeout ignored) is stale.
        const inViewRef = React.useRef(false)
        React.useEffect(() => {
          const node = rootRef.current
          inViewRef.current = !node || !startsHidden(node)
          monitor.start()
          if (!node || typeof IntersectionObserver !== 'function') return undefined
          const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) {
                inViewRef.current = false
              } else if (!inViewRef.current) {
                inViewRef.current = true
                if (monitor.getState().phase === 'running') continue
                monitor.start()
              }
            }
          })
          observer.observe(node)
          return () => observer.disconnect()
        }, [])

        return h('div', { className: 'npu-mon', ref: rootRef },
          h('style', null, CSS),
          h('header', { className: 'npu-head' },
            h('div', { className: 'npu-head-main' },
              h('h1', { className: 'npu-title' }, t('title')),
              headStatus),
            hosts.length > 0
              ? h('div', { className: 'npu-head-tools' },
                h('button', {
                  type: 'button',
                  className: running ? 'npu-btn npu-refresh-all' : 'npu-btn primary npu-refresh-all',
                  onClick: monitor.refreshAll,
                  disabled: allBusy,
                  'aria-busy': allBusy ? 'true' : undefined,
                  title: t('refreshAllTitle'),
                  'aria-label': t('refreshAllTitle'),
                }, h(RefreshIcon), t('refreshAll')))
              : null,
          ),
          snapshot && snapshot.nodesWarning
            ? h('div', { className: 'npu-warn', title: snapshot.nodesWarning }, t('nodesWarning'))
            : null,
          error ? h('div', { className: 'npu-err npu-global-err', role: 'alert' },
            h('span', null, error),
            hosts.length === 0
              ? h('button', {
                type: 'button',
                className: 'npu-btn npu-error-retry',
                onClick: monitor.refreshAll,
                title: t('retryTitle'),
                'aria-label': t('retryTitle'),
              }, t('retry'))
              : null) : null,
          h('div', { className: 'npu-body' },
            h('div', { className: 'npu-body-inner' },
              running && !snapshot && !error ? h('div', { className: 'npu-loading' }, t('loading')) : null,
              hosts.length > 0
                ? h('div', {
                  className: 'npu-hosts',
                  style: { '--npu-refresh-duration': `${POLL_MS}ms` },
                },
                  clusterOrder(hosts)
                    .map((cluster) => ({
                      cluster,
                      clusterMeta: snapshot && Array.isArray(snapshot.clusters)
                        ? snapshot.clusters.find((item) => item && item.cluster === cluster) || null
                        : null,
                      list: hosts.filter((host) => (host.cluster || 'other') === cluster),
                    }))
                    .filter((group) => group.list.length > 0)
                    .map((group) => h(ClusterGroup, {
                      key: group.cluster,
                      cluster: group.cluster,
                      clusterMeta: group.clusterMeta,
                      hosts: group.list,
                      scanning: running,
                      active: activeIds,
                      refreshing,
                      onRefresh: monitor.refreshNode,
                      onRefreshCluster: monitor.refreshCluster,
                      t,
                    })))
                : null,
              h(ServiceConfigBuffer, {
                state: cfg,
                hosts,
                target: svcTarget,
                recents,
                adminKey,
                keyRecents,
                t,
                onTarget: setSvcTarget,
                onAdminKey: setAdminKey,
                onQuery: queryServiceConfig,
                onMetrics: queryMetrics,
                onFlush: flushServiceCache,
                onClear: clearServiceConfig,
              }),
            ),
          ),
          h('span', { className: 'npu-sr', role: 'status', 'aria-live': 'polite' }, announcement),
        )
      }
    }

    return {
      inject: ['locale', 'slots'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'npu-monitor: dictionaries')
        const t = ctx.locale.bind(NS)
        // Created inside the effect: an effect body cannot yield a lease
        // created later, so the dashboard would read a discarded store.
        let monitor = null
        ctx.effect(() => {
          monitor = createMonitorStore(t)
          return () => monitor.dispose()
        }, 'npu-monitor: monitoring lease')
        if (!monitor) throw new Error('npu-monitor: monitoring lease was not created')
        const Panel = createPanel(t, monitor)

        // The icon only launches the global panel. The dashboard occupies the
        // main slot, not the icon column or the per-session right sidebar.
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          label: () => t('title'),
          locale: NS,
        }, TabIcon))
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
        }, Panel))
      },
    }
  },
})
