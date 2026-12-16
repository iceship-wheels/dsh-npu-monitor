/**
 * @local/npu-monitor — Client half.
 *
 * A standalone dashboard in the layout's root-scoped `main` slot. Its matching
 * `sidebar.panellist` launcher opens the page, while the content itself never
 * occupies either sidebar. The page polls the host half only while the user
 * keeps a ten-minute monitoring session open: 2s for the first minute, 4s to
 * 5min, 8s to 10min, then stop. The lease survives main-panel unmounts;
 * Stop, timeout, and plugin disposal cancel every request and timer.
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
    const LEASE_MS = 10 * 60 * 1000
    // Tiered cadence: 2s during the first minute, 4s to 5min, 8s to 10min.
    const POLL_TIERS = [
      { until: 60 * 1000, ms: 2000 },
      { until: 5 * 60 * 1000, ms: 4000 },
      { until: Infinity, ms: 8000 },
    ]
    function pollMsAt(elapsed) {
      for (const tier of POLL_TIERS) if (elapsed < tier.until) return tier.ms
      return POLL_TIERS[POLL_TIERS.length - 1].ms
    }
    const FETCH_TIMEOUT_MS = 20000
    const ROUTE = 'api/npu-monitor/snapshot'
    const METRICS_ROUTE = 'api/npu-monitor/metrics'
    /** A /metrics exposition is long; show this many lines, then a count. */
    const METRICS_MAX_LINES = 160
    // The auto-start switch is a browser preference, so it survives reloads
    // without touching the profile configuration.
    const AUTO_START_KEY = 'npu-monitor:auto-start'

    const ERROR_KEYS = {
      E_SPAWN: 'errSpawn',
      E_TIMEOUT: 'errTimeout',
      E_CANCEL: 'errCancel',
      E_OUTPUT: 'errOutput',
      E_SSH: 'errSsh',
      E_PARSE: 'errParse',
    }

    const EN = {
      title: 'NPU usage',
      autoStart: 'Start scanning on open',
      autoStartTitle: 'Start a monitoring session automatically whenever this page is opened',
      start: 'Start monitoring',
      restart: 'Restart',
      stop: 'Stop',
      startTitle: 'Start a 10-minute monitoring session',
      refreshTitle: 'Refresh now and restart the 10-minute timer',
      refreshWithTime: 'Refresh · {time}',
      started: 'Monitoring',
      loading: 'Collecting…',
      stoppedManual: 'Stopped manually',
      stoppedTimeout: 'Stopped automatically after 10 minutes',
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
      nodesWarning: 'nodes.json is invalid; using the built-in node list',
      clusterA3: 'A3',
      clusterA5: 'A5',
      clusterOther: 'Other',
      clusterA3Title: 'A3 cluster',
      clusterA5Title: 'A5 cluster',
      clusterOnline: '{ok}/{total} online',
      clusterOffline: 'VPN not connected',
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
      svcRecentEmpty: 'No history yet',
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
      autoStart: '打开时自动扫描',
      autoStartTitle: '每次进入本页面时自动开启一次监控',
      start: '开启监控',
      restart: '重新开启',
      stop: '停止',
      startTitle: '开启一轮 10 分钟监控',
      refreshTitle: '立即刷新并重置 10 分钟计时',
      refreshWithTime: '刷新 · {time}',
      started: '监控中',
      loading: '正在采集…',
      stoppedManual: '已手动停止',
      stoppedTimeout: '10 分钟到，已自动停止',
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
      nodesWarning: 'nodes.json 配置有误，当前使用内置节点列表',
      clusterA3: 'A3',
      clusterA5: 'A5',
      clusterOther: '其他',
      clusterA3Title: 'A3 集群',
      clusterA5Title: 'A5 集群',
      clusterOnline: '{ok}/{total} 在线',
      clusterOffline: 'VPN 未连接',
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
      svcRecentEmpty: '暂无历史记录',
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
.npu-mon { box-sizing: border-box; display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; padding: clamp(14px, 2vw, 26px) clamp(16px, 3vw, 40px) 0; color: var(--dsw-alias-label-primary); font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.45; --npu-blue: oklch(66% 0.08 250); --npu-blue-deep: oklch(48% 0.1 250); --npu-blue-hover: oklch(54% 0.1 250); --npu-on-blue: oklch(96% 0.01 250); --npu-green: oklch(65% 0.09 150); --npu-red: oklch(60% 0.12 25); --npu-metric-lo: oklch(45% 0.06 250); --npu-metric-hi: oklch(40% 0.12 250); --npu-knob: oklch(97% 0.005 250); --npu-head-h: 32px; }
body[data-ds-dark-theme] .npu-mon { --npu-metric-lo: oklch(70% 0.05 250); --npu-metric-hi: oklch(80% 0.1 250); }
.npu-mon *, .npu-mon *::before { box-sizing: border-box; }
/* One header row: page title on the left, live controls and the auto-start
   switch on the right. Every item is one 32px control row. */
.npu-head { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 20px; width: 100%; max-width: 1440px; min-height: var(--npu-head-h); margin: 0 auto; padding-bottom: 14px; }
.npu-title { flex: 1 1 auto; min-width: 0; margin: 0; overflow: hidden; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: calc(var(--dsh-content-font-size-secondary, 13px) + 1px); font-weight: 600; line-height: 1.3; text-overflow: ellipsis; white-space: nowrap; }
.npu-actions { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; min-width: 0; }
.npu-group { flex: none; display: inline-flex; align-items: center; gap: 8px; min-width: 0; white-space: nowrap; }
/* The single session button: one control for start / countdown / stop. */
.npu-action { flex: none; display: inline-flex; align-items: center; gap: 7px; min-height: var(--npu-head-h); padding: 5px 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-button-elevated-fill); color: var(--dsw-alias-label-primary); font: inherit; font-size: inherit; line-height: 1.3; cursor: pointer; font-variant-numeric: tabular-nums; }
.npu-action:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-action:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.npu-action.primary { background: var(--npu-blue-deep); border-color: transparent; color: var(--npu-on-blue); }
.npu-action.primary:hover { background: var(--npu-blue-hover); }
.npu-action.running > .npu-dot { width: 6px; height: 6px; }
.npu-action-text { white-space: nowrap; }
.npu-sep { flex: none; width: 1px; height: 18px; background: var(--dsw-alias-border-l2); }
.npu-switch { flex: none; display: inline-flex; align-items: center; gap: 8px; min-height: var(--npu-head-h); padding: 0 2px 0 0; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: inherit; line-height: 1.3; white-space: nowrap; cursor: pointer; }
.npu-switch:hover { color: var(--dsw-alias-label-primary); }
.npu-switch-track { flex: none; position: relative; width: 30px; height: 18px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 9px; background: var(--dsw-alias-interactive-bg-hover); transition: background .16s ease, border-color .16s ease; }
.npu-switch-track > i { position: absolute; top: 2px; left: 2px; display: block; width: 12px; height: 12px; border-radius: 50%; background: var(--dsw-alias-label-secondary); transition: transform .16s ease, background .16s ease; }
.npu-switch[aria-checked="true"] .npu-switch-track { background: var(--npu-blue-deep); border-color: transparent; }
.npu-switch[aria-checked="true"] .npu-switch-track > i { transform: translateX(12px); background: var(--npu-knob); }
.npu-switch:hover .npu-switch-track { border-color: var(--npu-blue); }
.npu-switch:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; border-radius: 6px; }
.npu-switch-text { min-width: 0; overflow-wrap: anywhere; }
@media (prefers-reduced-motion: reduce) { .npu-switch-track, .npu-switch-track > i { transition: none; } }
.npu-btn { flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 32px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-button-elevated-fill); color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-md, 8px); padding: 5px 12px; font: inherit; font-size: inherit; line-height: 1.3; cursor: pointer; }
.npu-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-btn.primary { background: var(--npu-blue-deep); border-color: transparent; color: var(--npu-on-blue); }
.npu-btn.primary:hover { background: var(--npu-blue-hover); }
.npu-btn:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
.npu-dot { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--npu-green); }
.npu-dot.err { background: var(--npu-red); }
.npu-body { flex: 1 1 auto; min-height: 0; width: 100%; overflow: auto; scrollbar-gutter: stable; }
.npu-body-inner { width: 100%; max-width: 1440px; min-height: 100%; margin: 0 auto; padding-bottom: 24px; }
.npu-warn { margin: 0 auto 10px; max-width: 1440px; color: color-mix(in oklch, var(--dsw-alias-state-warn-primary) 70%, var(--dsw-alias-label-secondary)); }
.npu-err { color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.npu-global-err { width: 100%; max-width: 1440px; margin: -8px auto 12px; }
.npu-loading { padding: 18px 2px; color: var(--dsw-alias-label-secondary); }
.npu-scan { flex: none; position: relative; width: 100%; max-width: 1440px; height: 6px; margin: 0 auto; border-radius: 3px; overflow: hidden; background: color-mix(in oklch, var(--npu-blue) 24%, var(--dsw-alias-bg-layer-1)); }
.npu-scan > b { position: absolute; top: 0; bottom: 0; width: 96px; border-radius: 3px; background: linear-gradient(90deg, color-mix(in oklch, var(--npu-blue) 60%, transparent), var(--npu-blue-deep)); box-shadow: 0 0 8px color-mix(in oklch, var(--npu-blue) 60%, transparent); animation: npu-sweep 2s linear infinite; }
@keyframes npu-sweep { from { left: -96px; } to { left: 100%; } }
@media (prefers-reduced-motion: reduce) { .npu-scan > b { animation: none; left: 0; width: 100%; opacity: .45; } }
.npu-hosts { display: flex; flex-direction: column; gap: 18px; }
.npu-cluster { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.npu-cluster-head { display: flex; align-items: baseline; gap: 10px; min-width: 0; padding-bottom: 6px; border-bottom: 1px solid var(--dsw-alias-border-l2); }
.npu-cluster-name { font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--dsw-alias-label-secondary); }
.npu-cluster-state { font-size: 12px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-secondary); }
.npu-cluster-state.warn { color: color-mix(in oklch, var(--dsw-alias-state-warn-primary) 70%, var(--dsw-alias-label-secondary)); }
.npu-cluster-hosts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 520px), 1fr)); align-items: start; gap: 16px; }
.npu-cluster-hint { padding: 10px 12px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); color: var(--dsw-alias-label-secondary); }
.npu-cluster.offline .npu-cluster-name { opacity: .7; }
.npu-host { min-width: 0; display: flex; flex-direction: column; gap: 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); background: var(--dsw-alias-card-fill); padding: clamp(14px, 2vw, 22px); }
.npu-host-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; min-width: 0; }
.npu-host-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.npu-name { min-width: 0; font-size: calc(var(--dsh-content-font-size, 15px) + 1px); font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.npu-metrics { display: flex; flex-wrap: wrap; gap: 4px 14px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.npu-bars { display: grid; grid-template-columns: repeat(auto-fit, minmax(16px, 1fr)); align-items: end; gap: clamp(4px, .8vw, 10px); min-width: 0; padding-top: 4px; }
.npu-chip { min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.npu-chip-id { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.2; text-align: center; font-variant-numeric: tabular-nums; }
.npu-chip:hover .npu-chip-id { color: var(--dsw-alias-label-primary); }
.npu-track { position: relative; height: clamp(72px, 12vh, 120px); background: var(--dsw-alias-interactive-bg-hover); border-radius: 5px 5px 3px 3px; overflow: hidden; }
.npu-track > i { position: absolute; left: 0; right: 0; bottom: 0; display: block; border-radius: 5px 5px 3px 3px; transition: height .45s cubic-bezier(.2, .8, .2, 1); }
.npu-hbm { height: 5px; border-radius: 3px; background: var(--dsw-alias-interactive-bg-hover); }
.npu-hbm.on { background: var(--npu-green); }
@media (prefers-reduced-motion: reduce) { .npu-track > i { transition: none; } }
.npu-tags { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; min-width: 0; }
.npu-tag { flex: 1 1 210px; min-width: 0; max-width: 100%; padding: 8px 10px; border: 1px solid var(--dsw-alias-border-l2); border-left: 2px solid color-mix(in oklch, var(--npu-blue) 65%, var(--dsw-alias-border-l2)); border-radius: 7px; background: color-mix(in oklch, var(--npu-blue) 6%, var(--dsw-alias-card-fill)); color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.npu-tag.warn { color: color-mix(in oklch, var(--dsw-alias-state-warn-primary) 70%, var(--dsw-alias-label-secondary)); }
.npu-pid { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; margin-top: 5px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-variant-numeric: tabular-nums; }
.npu-copy { display: inline-flex; align-items: center; padding: 2px 4px; border: 0; border-radius: 4px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.npu-copy:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-copy:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.npu-copy.done { color: var(--npu-green); }
.npu-host-err { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.npu-stale { opacity: .68; }
.npu-sr { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0; }
/* Service-config query button */
.npu-svc { flex: none; display: inline-flex; align-items: center; justify-content: center; min-height: 32px; border: 1px solid color-mix(in oklch, var(--npu-green) 45%, var(--dsw-alias-border-l2)); background: color-mix(in oklch, var(--npu-green) 8%, var(--dsw-alias-button-elevated-fill)); color: var(--dsw-alias-label-primary); border-radius: var(--dsw-radius-md, 8px); padding: 5px 14px; font: inherit; font-size: inherit; line-height: 1.3; cursor: pointer; font-variant-numeric: tabular-nums; }
.npu-svc:hover { background: color-mix(in oklch, var(--npu-green) 16%, var(--dsw-alias-interactive-bg-hover)); }
.npu-svc:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 2px; }
/* Busy: a highlight travels around the button's rounded border. The ::after
   ring is a conic gradient clipped to a 1px frame by the padding-box mask, so
   only the border lights up; rotating its --npu-angle sweeps the light along
   the actual rounded-rectangle edge. */
.npu-svc { position: relative; }
.npu-svc:disabled { cursor: progress; color: var(--dsw-alias-label-secondary); border-color: transparent; background: var(--dsw-alias-button-elevated-fill); }
.npu-svc.loading::after {
  content: ''; position: absolute; inset: -1px; border-radius: inherit; padding: 1px;
  background: conic-gradient(from var(--npu-angle, 0deg),
    transparent 0deg,
    transparent 250deg,
    color-mix(in oklch, var(--npu-green) 55%, transparent) 300deg,
    var(--npu-green) 345deg,
    var(--npu-green) 360deg);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude;
  pointer-events: none;
  animation: npu-trace 1.15s linear infinite;
}
@property --npu-angle { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
@keyframes npu-trace { to { --npu-angle: 360deg; } }
/* Fallback where @property/registered angles are unsupported: rotate the ring. */
@supports not (background: conic-gradient(from var(--npu-angle, 0deg), red, blue)) {
  .npu-svc.loading::after { animation: npu-trace-fallback 1.15s linear infinite; }
  @keyframes npu-trace-fallback { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
}
@media (prefers-reduced-motion: reduce) {
  .npu-svc.loading::after {
    animation: none;
    background: color-mix(in oklch, var(--npu-green) 45%, transparent);
    opacity: .85;
  }
}
/* Output buffer below the host cards */
.npu-buffer { width: 100%; max-width: 1440px; margin: 18px auto 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-lg, 12px); background: color-mix(in oklch, var(--dsw-alias-bg-layer-1) 96%, var(--npu-blue)); }
.npu-buffer-head { position: relative; z-index: 2; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 14px; padding: 9px 14px; border-bottom: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-card-fill); border-radius: var(--dsw-radius-lg, 12px) var(--dsw-radius-lg, 12px) 0 0; }
.npu-buffer-title { display: inline-flex; align-items: center; gap: 7px; margin: 0; color: var(--dsw-alias-label-primary); font-size: inherit; font-weight: 600; }
.npu-buffer-hint { color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.npu-buffer-body { display: flex; flex-direction: column; gap: 12px; padding: 10px 14px; border-radius: 0 0 var(--dsw-radius-lg, 12px) var(--dsw-radius-lg, 12px); }
.npu-buffer-empty { padding: 6px 0; color: var(--dsw-alias-label-secondary); }
.npu-buffer-group { min-width: 0; display: flex; flex-direction: column; gap: 8px; padding-bottom: 4px; }
.npu-buffer-group + .npu-buffer-group { padding-top: 14px; border-top: 1px dashed var(--dsw-alias-border-l2); }
.npu-buffer-sec { min-width: 0; }
.npu-buffer-sec-title { padding: 2px 2px 4px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11px; font-weight: 600; letter-spacing: .02em; text-transform: uppercase; }
.npu-buffer-host { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; padding: 5px 8px; color: var(--dsw-alias-label-primary); font-weight: 600; font-variant-numeric: tabular-nums; }
.npu-buffer-host small { color: var(--dsw-alias-label-secondary); font-weight: 400; font-size: 11px; font-variant-numeric: tabular-nums; }
.npu-buffer-node-err { padding: 5px 8px 7px; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }
.npu-buffer-ok { padding: 5px 8px 7px; color: var(--npu-green); overflow-wrap: anywhere; }
.npu-buffer-kv { display: grid; grid-template-columns: max-content 1fr; gap: 2px 14px; margin: 0; padding: 8px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); font-size: 12.5px; line-height: 1.55; }
.npu-buffer-kv > dt { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.npu-buffer-kv > dd { margin: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.npu-buffer-kv > dd.mono { font-family: var(--dsw-font-family-mono, ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace); font-size: 12px; }
.npu-buffer-kv > dd.sec { color: var(--npu-blue-deep); font-weight: 600; }
/* Full /metrics exposition: folded by default, monospace, capped height. */
.npu-metrics-all { margin-top: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.npu-metrics-all > summary { padding: 6px 12px; color: var(--dsw-alias-label-secondary); font-size: 12px; cursor: pointer; user-select: none; }
.npu-metrics-all > summary:hover { color: var(--dsw-alias-label-primary); }
.npu-metrics-all > summary:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: -2px; border-radius: 8px; }
.npu-metrics-raw { max-height: 260px; margin: 0 12px; padding: 0 0 8px; overflow: auto; color: var(--dsw-alias-label-secondary); font-family: var(--dsw-font-family-mono, ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace); font-size: 11.5px; line-height: 1.5; white-space: pre; font-variant-numeric: tabular-nums; }
.npu-metrics-more { padding: 0 12px 8px; color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); font-size: 11.5px; }
.npu-buffer-tools { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: flex-end; min-width: 0; }
.npu-svc-form { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; min-width: 0; }
.npu-svc-field { position: relative; display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.npu-svc-label { flex: none; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
/* The menu is absolutely positioned inside .npu-combo so it lines up exactly
   with the input's edges, independent of the inline label before it. */
.npu-combo { position: relative; display: inline-flex; align-items: center; min-width: 0; }
.npu-svc-input { width: 236px; min-height: 30px; padding: 4px 30px 4px 8px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: inherit; font-variant-numeric: tabular-nums; }
.npu-svc-input-key { width: 190px; }
.npu-svc-input::placeholder { color: var(--dsw-alias-label-tertiary, var(--dsw-alias-label-secondary)); }
.npu-svc-input:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; border-color: transparent; }
.npu-combo-toggle { position: absolute; right: 3px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.npu-combo-toggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.npu-combo-toggle:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary)); outline-offset: 1px; }
.npu-combo-toggle.open svg { transform: rotate(180deg); }
.npu-combo-toggle svg { transition: transform .15s ease; }
@media (prefers-reduced-motion: reduce) { .npu-combo-toggle svg { transition: none; } }
/* Suggestion dropdown: anchored to the input, matching its width so it reads
   as one control rather than a floating panel. */
.npu-menu { position: absolute; z-index: 200; top: calc(100% + 3px); left: 0; right: 0; max-height: 240px; overflow: auto; margin: 0; padding: 4px; list-style: none; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md, 8px); background: var(--dsw-alias-bg-layer-1); box-shadow: 0 6px 18px oklch(0% 0 0 / 16%); }
.npu-menu-item { margin: 0; padding: 0; }
.npu-menu-btn { display: block; width: 100%; padding: 6px 8px; border: 0; border-radius: 5px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; font-variant-numeric: tabular-nums; text-align: left; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.npu-menu-btn:hover { background: var(--dsw-alias-interactive-bg-hover); }
.npu-menu-btn[aria-selected="true"] { color: var(--npu-blue-deep); font-weight: 600; }
.npu-menu-empty { padding: 7px 8px; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }
@media (max-width: 640px) { .npu-buffer-kv { grid-template-columns: 1fr; } }
@media (max-width: 640px) { .npu-svc-field { flex: 1 1 100%; } .npu-combo { flex: 1 1 auto; } .npu-svc-input { width: 100%; } }
@media (max-width: 640px) { .npu-head { align-items: center; gap: 8px 12px; padding-bottom: 12px; } .npu-title { white-space: normal; } .npu-actions { flex: 1 1 100%; justify-content: space-between; gap: 8px 12px; } .npu-sep { display: none; } .npu-cluster-hosts { grid-template-columns: minmax(0, 1fr); gap: 12px; } .npu-track { height: 72px; } }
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

    function formatClock(seconds) {
      const safe = Math.max(0, Math.floor(Number(seconds) || 0))
      return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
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

    function formatUptime(minutes) {
      const m = Math.max(0, Math.floor(Number(minutes) || 0))
      return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`
    }

    function readAutoStart() {
      try {
        return window.localStorage.getItem(AUTO_START_KEY) === '1'
      } catch {
        return false
      }
    }

    function writeAutoStart(value) {
      try {
        window.localStorage.setItem(AUTO_START_KEY, value ? '1' : '0')
      } catch {
        /* storage can be unavailable; the switch then lasts for this page only */
      }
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
     * One cluster's node cards. Nodes of a group usually share one route (for
     * example one VPN per site), so an all-failed group is treated as a route
     * state, not as broken nodes: it collapses to a single line that says so,
     * keeping the reachable group in view.
     */
    function ClusterGroup({ cluster, hosts, t }) {
      const total = hosts.length
      const ok = hosts.filter((host) => host.ok).length
      const offline = ok === 0
      const hint = cluster === 'a3' ? t('clusterHintA3') : cluster === 'a5' ? t('clusterHintA5') : ''
      return h('section', { className: offline ? 'npu-cluster offline' : 'npu-cluster' },
        h('div', { className: 'npu-cluster-head', title: clusterTitle(t, cluster) },
          h('span', { className: 'npu-cluster-name' }, clusterLabel(t, cluster)),
          offline
            ? h('span', { className: 'npu-cluster-state warn' }, t('clusterOffline'))
            : h('span', { className: 'npu-cluster-state' }, t('clusterOnline', { ok, total })),
        ),
        offline
          ? h('div', { className: 'npu-cluster-hint' }, hint)
          : h('div', { className: 'npu-cluster-hosts' },
            hosts.map((host) => h(HostCard, { key: String(host.id), host, t }))),
      )
    }

    function HostCard({ host, t }) {
      const label = host.label || host.id
      if (!host.ok) {
        return h('section', { className: 'npu-host', 'aria-label': label },
          h('div', { className: 'npu-host-top' },
            h('span', { className: 'npu-dot err' }),
            h('span', { className: 'npu-name' }, label),
          ),
          h('div', { className: 'npu-err npu-host-err', title: host.error || '' }, hostErrorText(t, host)),
        )
      }

      const chips = Array.isArray(host.chips) ? host.chips : []
      const summary = host.summary || summarizeChips(chips)
      const hbmPct = summary.hbmPct === undefined
        ? (summary.hbmTotal > 0 ? (summary.hbmUsed * 100) / summary.hbmTotal : 0)
        : summary.hbmPct
      const workloads = Array.isArray(host.workloads) ? host.workloads : null

      return h('section', { className: 'npu-host', 'aria-label': label },
        h('div', { className: 'npu-host-head' },
          h('div', { className: 'npu-host-top' },
            h('span', { className: 'npu-dot' }),
            h('span', { className: 'npu-name' }, label),
          ),
          h('div', { className: 'npu-metrics' },
            h('span', { style: metricStyle(summary.aicoreAvg) },
              `${t('aicore')} ${formatPercent(summary.aicoreAvg)}`),
            h('span', { style: metricStyle(hbmPct) },
              `${t('hbm')} ${formatPercent(hbmPct)}`),
          ),
        ),
        h('div', { className: 'npu-bars' }, chips.map((chip) => {
          const aicore = clampPercent(chip.aicore)
          const hbmPercent = Number(chip.hbmTotal) > 0
            ? clampPercent((Number(chip.hbmUsed) * 100) / Number(chip.hbmTotal))
            : 0
          // Flat device numbering = Phy-ID: card N's two dies are 2N and 2N+1 (7/0 -> 14).
          const chipLabel = t('chip', { chip: String(chip.chip) })
          const title = `${chipLabel} · ${t('aicore')} ${formatPercent(aicore)} · ${t('hbm')} ${formatPair(chip.hbmUsed, chip.hbmTotal)}`

          return h('span', {
            key: `${chip.npu === null || chip.npu === undefined ? 'c' : chip.npu}-${chip.chip}`,
            className: 'npu-chip',
            role: 'img',
            'aria-label': title,
            title,
          },
          h('span', { className: 'npu-track', 'aria-hidden': 'true' },
            h('i', { style: { height: `${aicore}%`, background: loadColor(aicore) } }),
          ),
          h('span', { className: hbmPercent > 20 ? 'npu-hbm on' : 'npu-hbm', 'aria-hidden': 'true' }),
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
              h('div', null, caption),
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
        h('dt', { key: 't' }, label),
        h('dd', { key: 'd', className: mono ? 'mono' : undefined }, display),
      ]
    }

    // A titled group of definition-list rows inside one buffer entry.
    function BufferSection({ title, fields, t }) {
      const rows = []
      for (const field of fields) {
        if (field.combine) {
          rows.push(h('dt', { key: `${field.key}-l`, className: 'sec', title: field.title }, field.label(t)))
          rows.push(h('dd', { key: `${field.key}-v`, className: 'sec' }, field.combine()))
          continue
        }
        rows.push(BufferField({ term: field.term, value: field.value, t, mono: field.mono }))
      }
      return h('div', { className: 'npu-buffer-sec' },
        h('div', { className: 'npu-buffer-sec-title' }, title),
        h('dl', { className: 'npu-buffer-kv' }, rows))
    }

    // Renders the parsed /server_info of one host:port into the output buffer.
    function BufferNode({ result, t }) {
      const label = `${result.ip || '?'}:${result.port == null ? '' : result.port}`
      const when = result.queryAt ? new Date(result.queryAt).toLocaleTimeString() : null
      // A /metrics entry keeps a curated gauge block plus the full exposition.
      if (result.kind === 'metrics') {
        const ok = result.ok === true
        const data = result.data || {}
        const families = Array.isArray(data.families) ? data.families : []
        const summary = data.summary || {}
        const sampleCount = families.reduce(
          (total, family) => total + (Array.isArray(family.samples) ? family.samples.length : 0),
          0,
        )
        const head = h('div', { className: 'npu-buffer-host', title: label },
          label,
          h('small', null, 'GET /metrics'),
          ok ? h('small', null, `${t('svcMetricsSamples', { count: sampleCount })}`) : null,
          when ? h('small', null, when) : null)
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
        ]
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
          BufferSection({ title: t('svcMetricsRuntime'), fields: keyFields, t }),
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
          h('div', { className: 'npu-buffer-host', title: label },
            label,
            h('small', null, 'POST /flush_cache'),
            when ? h('small', null, when) : null),
          h('div', { className: ok ? 'npu-buffer-ok' : 'npu-buffer-node-err', role: ok ? undefined : 'alert' },
            ok ? (result.info && result.info.message ? result.info.message : t('svcFlushed')) : result.error),
        )
      }
      if (!result.ok) {
        const detail = result.error || t('svcErr')
        return h('div', { className: 'npu-buffer-group' },
          h('div', { className: 'npu-buffer-host', title: label },
            label,
            when ? h('small', null, when) : null),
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

      return h('div', { className: 'npu-buffer-group' },
        h('div', { className: 'npu-buffer-host', title: label },
          label,
          info.version != null
            ? h('small', null, `${t('svcVersion')} ${displayValue(info.version)}`)
            : null,
          when ? h('small', null, when) : null),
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
            { key: 'parallel', label: (tt) => tt('svcParallel'), title: t('svcParallelTitle'), combine: () =>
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
      )
    }

    // The output buffer region pinned below the host cards. It hosts the
    // query controls (host/port inputs + query button) and the append-only
    // history of shaped results, newest first. `target` is the editable
    // "IP:port" combo; `recents` feeds its dropdown (most recent first).
    // `adminKey`/`keyRecents` drive the optional bearer token, used by both
    // /server_info and /flush_cache.
    function ServiceConfigBuffer({
      state, target, recents, adminKey, keyRecents, t, onTarget, onAdminKey, onQuery, onMetrics, onFlush, onClear,
    }) {
      const busy = state.phase === 'loading'
      const flushing = state.flushing === true
      const metricsBusy = state.metricsLoading === true
      const [open, setOpen] = React.useState(false)
      const wrapRef = React.useRef(null)
      // Close the dropdown on an outside click or Escape.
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

      // Mirror the Host's on-node command so the tooltip is what actually runs.
      const parsedTarget = parseTarget(target)
      // An empty IP is resolved on the host to the first configured node.
      const targetHost = parsedTarget.ip || '<node>'
      const queryUrl = `http://${targetHost}:${parsedTarget.port}/server_info`
      const describeQuery = () =>
        [
          `${t('svcTitleSsh')} <node>`,
          `curl -s -m 8 "${queryUrl}"`,
          `curl -s -o /dev/null -w "%{http_code}" -m 8 "${queryUrl}"`,
          `ps -o etimes= -p "$(pgrep -f 'sglang.launch_server|sglang serve' | head -1)"`,
        ].join('\n')
      const metricsUrl = `http://${targetHost}:${parsedTarget.port}/metrics`
      const describeMetrics = () =>
        [
          `${t('svcTitleSsh')} <node>`,
          `curl -s -m 8 "${metricsUrl}"`,
          `curl -s -o /dev/null -w "%{http_code}" -m 8 "${metricsUrl}"`,
        ].join('\n')

      const suggestions = []
      for (const value of recents) {
        if (typeof value !== 'string' || value === '' || value === target) continue
        suggestions.push(value)
      }
      const pick = (value) => {
        onTarget(value)
        setOpen(false)
      }
      const dropList = open
        ? h('ul', { className: 'npu-menu', role: 'listbox', 'aria-label': t('svcRecentTitle') },
          suggestions.length === 0
            ? h('li', { className: 'npu-menu-empty' }, t('svcRecentEmpty'))
            : suggestions.map((value) => h('li', { key: value, className: 'npu-menu-item' },
              h('button', {
                type: 'button',
                className: 'npu-menu-btn',
                role: 'option',
                'aria-selected': value === target ? 'true' : 'false',
                onClick: () => pick(value),
                onMouseDown: (event) => event.preventDefault(),
              }, value))))
        : null

      // Admin key: optional, masked, with its own dropdown of recent keys.
      const [keyOpen, setKeyOpen] = React.useState(false)
      const keyWrapRef = React.useRef(null)
      React.useEffect(() => {
        if (!keyOpen) return undefined
        const onDocDown = (event) => {
          const root = keyWrapRef.current
          if (root && event.target instanceof Node && root.contains(event.target)) return
          setKeyOpen(false)
        }
        const onKey = (event) => {
          if (event.key === 'Escape') setKeyOpen(false)
        }
        document.addEventListener('mousedown', onDocDown, true)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('mousedown', onDocDown, true)
          document.removeEventListener('keydown', onKey)
        }
      }, [keyOpen])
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
                  }, value))))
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
          className: flushing ? 'npu-svc loading' : 'npu-svc',
          onClick: onFlush,
          disabled: flushing || busy || metricsBusy,
          'aria-busy': flushing ? 'true' : undefined,
          title: t('svcFlushTitle'),
        }, flushing ? t('svcFlushing') : '/flush_cache'),
      )
      const entries = Array.isArray(state.entries) ? state.entries : []
      const body = entries.length === 0
        ? h('div', { className: 'npu-buffer-empty' }, t('svcEmpty'))
        : entries.map((entry, index) => h(BufferNode, { key: entry.key || `${entry.ip}:${entry.port}:${index}`, result: entry, t }))
      return h('section', { className: 'npu-buffer', 'aria-label': t('svcBufferTitle') },
        h('div', { className: 'npu-buffer-head' },
          h('span', { className: 'npu-buffer-title' }, t('svcBufferTitle')),
          h('div', { className: 'npu-buffer-tools' }, controls,
            h('span', { className: 'npu-buffer-hint', 'aria-live': 'polite' },
              busy ? t('svcLoading') : metricsBusy ? t('svcMetricsLoading') : entries.length > 0 ? t('svcHistoryCount', { count: entries.length }) : ''),
            entries.length > 0
              ? h('button', {
                type: 'button',
                className: 'npu-btn',
                onClick: onClear,
                title: t('svcClear'),
                'aria-label': t('svcClear'),
              }, t('svcClear'))
              : null)),
        h('div', { className: 'npu-buffer-body' }, body),
      )
    }

    // The lease belongs to the plugin, not the routed page component. Switching
    // main panels only unsubscribes the view; polling continues until Stop or
    // the absolute deadline. Plugin disposal still cancels everything.
    function createMonitorStore(t) {
      let state = {
        phase: 'idle',
        snapshot: null,
        error: '',
        remaining: LEASE_MS / 1000,
        busy: false,
        autoStart: readAutoStart(),
      }
      let deadline = 0
      let countdownTimer = null
      let pollTimer = null
      let abortController = null
      let alive = true
      const listeners = new Set()

      function update(patch) {
        state = { ...state, ...patch }
        for (const listener of listeners) listener(state)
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
        update({ phase: reason, remaining: 0, busy: false })
      }

      function schedule(delay) {
        if (pollTimer !== null) clearTimeout(pollTimer)
        pollTimer = setTimeout(() => void poll(), delay)
      }

      function currentPollMs() {
        return pollMsAt(Date.now() - (deadline - LEASE_MS))
      }

      async function poll(manual) {
        if (!alive || state.phase !== 'running' || abortController) return
        if (Date.now() >= deadline) {
          stop('timeout')
          return
        }
        const startedAt = Date.now()
        if (manual) update({ busy: true })
        const controller = new AbortController()
        abortController = controller
        let timedOut = false
        const timer = setTimeout(() => {
          timedOut = true
          controller.abort()
        }, FETCH_TIMEOUT_MS)

        try {
          const response = await fetch(ROUTE, {
            signal: controller.signal,
            cache: 'no-store',
            headers: { accept: 'application/json' },
          })
          if (!response.ok) {
            let detail = ''
            try {
              const body = await response.json()
              detail = body && body.error ? String(body.error) : ''
            } catch {
              /* a non-JSON error page is reported by its status */
            }
            throw new Error(detail || `HTTP ${response.status}`)
          }
          const data = await response.json()
          if (!alive || state.phase !== 'running') return
          if (data && data.ok) {
            update({ snapshot: data, error: '' })
          } else {
            update({ error: (data && data.error) || t('error') })
          }
        } catch (failure) {
          if (!alive || state.phase !== 'running') return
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
          if (isCurrent && alive && manual) update({ busy: false })
          if (isCurrent && alive && state.phase === 'running') {
            schedule(Math.max(0, currentPollMs() - (Date.now() - startedAt)))
          }
        }
      }

      function startCountdown() {
        if (countdownTimer !== null) clearInterval(countdownTimer)
        countdownTimer = setInterval(() => {
          if (state.phase !== 'running') return
          const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
          update({ remaining: left })
          if (left <= 0) stop('timeout')
        }, 1000)
      }

      function start() {
        if (!alive || state.phase === 'running') return
        deadline = Date.now() + LEASE_MS
        update({ phase: 'running', error: '', remaining: LEASE_MS / 1000, busy: false })
        void poll()
        startCountdown()
      }

      // Refresh/restart: begin a session, or reset a running one's lease and
      // refresh immediately. There is no separate stop; the lease expires.
      function restart() {
        if (!alive) return
        deadline = Date.now() + LEASE_MS
        if (state.phase !== 'running') {
          update({ phase: 'running', error: '', remaining: LEASE_MS / 1000, busy: false })
          void poll()
          startCountdown()
          return
        }
        update({ remaining: LEASE_MS / 1000, busy: true })
        if (abortController) {
          abortController.abort()
          abortController = null
        }
        if (pollTimer !== null) {
          clearTimeout(pollTimer)
          pollTimer = null
        }
        void poll(true)
      }

      return {
        getState: () => state,
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        start,
        restart,
        stop,
        currentPollMs,
        setAutoStart(value) {
          writeAutoStart(value)
          update({ autoStart: value })
        },
        dispose() {
          if (!alive) return
          alive = false
          clearTimers()
          if (abortController) abortController.abort()
          abortController = null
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
        // Auto-start is opt-in: the panel never starts a scan on its own unless
        // the user turned the switch on.
        const { phase, snapshot, error, remaining, busy, autoStart } = state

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
            const response = await fetch(`api/npu-monitor/server-info?${params.toString()}`, {
              cache: 'no-store',
              headers: { accept: 'application/json' },
            })
            if (!response.ok) {
              let detail = ''
              try {
                const body = await response.json()
                detail = body && body.error ? String(body.error) : ''
              } catch {
                /* fall through to status */
              }
              throw new Error(detail || `HTTP ${response.status}`)
            }
            const data = await response.json()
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
            const response = await fetch(`${METRICS_ROUTE}?${params.toString()}`, {
              cache: 'no-store',
              headers: { accept: 'application/json' },
            })
            if (!response.ok) {
              let detail = ''
              try {
                const body = await response.json()
                detail = body && body.error ? String(body.error) : ''
              } catch {
                /* fall through to status */
              }
              throw new Error(detail || `HTTP ${response.status}`)
            }
            const data = await response.json()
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
            const response = await fetch('api/npu-monitor/flush-cache', {
              method: 'POST',
              cache: 'no-store',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              // The key travels in the body, never the URL.
              body: JSON.stringify({ targets: target, admin_key: bearer }),
            })
            if (!response.ok) {
              let detail = ''
              try {
                const body = await response.json()
                detail = body && body.error ? String(body.error) : ''
              } catch {
                /* fall through to status */
              }
              throw new Error(detail || `HTTP ${response.status}`)
            }
            const data = await response.json()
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
        // One action, always refresh/restart: it (re)starts a 10-minute session
        // or refreshes a running one. There is no stop; the lease expires.
        const actionLabel = running
          ? t('refreshWithTime', { time: formatClock(remaining) })
          : phase === 'manual' || phase === 'timeout'
            ? t('restart')
            : t('start')
        const announcement = running
          ? t('started')
          : phase === 'manual'
            ? t('stoppedManual')
            : phase === 'timeout'
              ? t('stoppedTimeout')
              : ''

        // Mount counts as one entry; later entries come from the page becoming
        // visible again. Hidden pages are never entered in between, so an entry
        // that finds the lease already running (Stop, timeout ignored) is stale.
        const autoStartRef = React.useRef(autoStart)
        autoStartRef.current = autoStart
        const inViewRef = React.useRef(false)
        React.useEffect(() => {
          const node = rootRef.current
          inViewRef.current = !node || !startsHidden(node)
          if (autoStartRef.current) monitor.start()
          if (!node || typeof IntersectionObserver !== 'function') return undefined
          const observer = new IntersectionObserver((entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) {
                inViewRef.current = false
              } else if (!inViewRef.current) {
                inViewRef.current = true
                if (monitor.getState().phase === 'running') continue
                if (autoStartRef.current) monitor.start()
              }
            }
          })
          observer.observe(node)
          return () => observer.disconnect()
        }, [])

        return h('div', { className: 'npu-mon', ref: rootRef },
          h('style', null, CSS),
          h('header', { className: 'npu-head' },
            h('h1', { className: 'npu-title' }, t('title')),
            h('div', { className: 'npu-actions' },
              h('span', { className: 'npu-group' },
                // The single action button: refresh/restart. The label carries
                // the countdown while running; a live dot marks the session.
                h('button', {
                  type: 'button',
                  className: running ? 'npu-action running' : 'npu-action primary',
                  onClick: monitor.restart,
                  title: running ? t('refreshTitle') : t('startTitle'),
                },
                running ? h('span', { className: 'npu-dot', 'aria-hidden': 'true' }) : null,
                h('span', { className: 'npu-action-text' }, actionLabel))),
              h('span', { className: 'npu-sep', 'aria-hidden': 'true' }),
              h('button', {
                type: 'button',
                role: 'switch',
                className: 'npu-switch',
                'aria-checked': autoStart ? 'true' : 'false',
                title: t('autoStartTitle'),
                onClick: () => monitor.setAutoStart(!autoStart),
              },
              h('span', { className: 'npu-switch-track', 'aria-hidden': 'true' }, h('i', null)),
              h('span', { className: 'npu-switch-text' }, t('autoStart'))),
            ),
          ),
          snapshot && snapshot.nodesWarning
            ? h('div', { className: 'npu-warn', title: snapshot.nodesWarning }, t('nodesWarning'))
            : null,
          error ? h('div', { className: 'npu-err npu-global-err', role: 'alert' }, error) : null,
          h('div', { className: 'npu-body' },
            h('div', { className: 'npu-body-inner' },
              running && !snapshot && !error ? h('div', { className: 'npu-loading' }, t('loading')) : null,
              hosts.length > 0
                ? h('div', { className: running ? 'npu-hosts' : 'npu-hosts npu-stale' },
                  clusterOrder(hosts)
                    .map((cluster) => ({
                      cluster,
                      list: hosts.filter((host) => (host.cluster || 'other') === cluster),
                    }))
                    .filter((group) => group.list.length > 0)
                    .map((group) => h(ClusterGroup, {
                      key: group.cluster,
                      cluster: group.cluster,
                      hosts: group.list,
                      t,
                    })))
                : null,
              h(ServiceConfigBuffer, {
                state: cfg,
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
          running
            ? h('div', { className: 'npu-scan', 'aria-hidden': 'true' },
              h('b', { style: { animationDuration: `${monitor.currentPollMs()}ms` } }))
            : null,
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
