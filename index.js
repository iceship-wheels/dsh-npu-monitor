/**
 * @local/npu-monitor — Host half.
 *
 * Collects Ascend NPU utilization from the configured SSH aliases only when the
 * browser asks for a snapshot. There is no timer and no background polling here:
 * the client owns the ten-minute 8-second polling lease, so once it stops or the page
 * closes, this process runs nothing.
 *
 * Route: GET /api/npu-monitor/snapshot[?node=<id>]
 *        GET /api/npu-monitor/server-info?ip=<host>&port=<port>
 * Nodes: nodes.json beside this file (read on every request, so adding a node
 *        needs no restart).
 */
import { spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const NODES_FILE = join(HERE, 'nodes.json')
const ROUTE = '/api/npu-monitor/snapshot'
const SSH_TIMEOUT_MS = 12000
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024
const MODELS_TTL_MS = 10000
const PROXY_HEALTH_TTL_MS = 1500
const PROXY_HEALTH_TIMEOUT_MS = 800
const MAX_CONCURRENT_SSH = 8
const WORKLOAD_SEP = '__NPU_WORKLOAD_SEP__'
const WORKLOAD_SEP_RE = /\r?\n__NPU_WORKLOAD_SEP__(\d+)\r?\n/
const HTTP_STATUS_MARKER = '__NPU_HTTP__'

/**
 * Read-only workload collection: it skips the `docker top` loop over every
 * container (that costs tens of seconds on a loaded node) because the host `ps`
 * already sees container processes, so @PS + @CG + @DC suffice.
 * Nothing is written or installed on the node; Windows drives every request.
 *   @PS  pid etime args of sglang servers (the host-side `docker exec` CLI
 *        wrapper is filtered out: it repeats the in-container command line
 *        and would otherwise show up as a second service without a container)
 *   @DC  container name|id map
 *   @CG  pid -> container id from /proc/<pid>/cgroup
 *   @DM  pid -> the container's bind mounts, so a `/weights` model path can be
 *        traced back to the host directory that actually holds the weights
 */
const MODELS_COMMAND =
  'echo "@PS"; ps -eo pid,etime,args | grep -E "sglang(\\.launch_server| serve)" | grep -v grep | ' +
  'grep -vE "^[[:space:]]*[0-9]+[[:space:]]+[0-9:-]+[[:space:]]+docker[[:space:]]"; ' +
  'echo "@DC"; docker ps --format "{{.Names}}|{{.ID}}"; ' +
  'pids=$(pgrep -f "sglang\\.launch_server|sglang serve" 2>/dev/null); ' +
  'echo "@CG"; for p in $pids; do ' +
  'echo "$p $(grep -oE "docker[-/][0-9a-f]{12,}" /proc/$p/cgroup 2>/dev/null | head -1 | cut -c 8-)"; done; ' +
  'echo "@DM"; for p in $pids; do ' +
  'c=$(grep -oE "docker[-/][0-9a-f]{12,}" /proc/$p/cgroup 2>/dev/null | head -1 | cut -c 8-); ' +
  '[ -n "$c" ] && echo "$p $(docker inspect --format "{{range .Mounts}}{{.Source}}=>{{.Destination}} {{end}}" "$c" 2>/dev/null)"; done'

/**
 * Service-config query. The browser supplies the node IP and the SGLang port
 * (default 8000). Windows has no direct route to the cluster LAN, so the query
 * runs over SSH on the node itself: resolve the IP to a configured SSH alias,
 * then `curl http://<ip>:<port>/server_info` there. Uptime is read from the
 * serving process (`ps -o etimes=`), because this SGLang build omits
 * `uptime_seconds` from /server_info.
 */
const SERVER_INFO_ROUTE = '/api/npu-monitor/server-info'
const FLUSH_ROUTE = '/api/npu-monitor/flush-cache'
const METRICS_ROUTE = '/api/npu-monitor/metrics'
const SERVER_INFO_TIMEOUT_MS = 16000
const DEFAULT_SERVER_INFO_PORT = 8000
// Placeholder admin key: every SGLang deployment sets its own `--api-key`.
// Replace it in the UI, or point DEFAULT_ADMIN_KEY at your own default.
const DEFAULT_ADMIN_KEY = '123'

/**
 * Single-curl shell command for on-node HTTP endpoints. When `withAuth` is
 * true, the bearer token arrives on stdin as a single line so it never enters
 * argv. Status is appended after HTTP_STATUS_MARKER so one curl call retrieves
 * both body and HTTP status code.
 */
function buildCurlCommand(method, url, timeoutSec, withAuth, extraCommand = '') {
  const parts = []
  if (withAuth) {
    parts.push('k=$(head -n 1); if [ -n "$k" ]; then auth=(-H "Authorization: Bearer $k"); else auth=(); fi')
  }
  const methodFlag = method === 'POST' ? '-X POST ' : ''
  const authArg = withAuth ? '"${auth[@]}" ' : ''
  parts.push(`curl -sS -m ${timeoutSec} ${methodFlag}${authArg}-w "\\n${HTTP_STATUS_MARKER}%{http_code}" "${url}"`)
  if (extraCommand) {
    parts.push('printf "\\n__NPU_SEP__\\n"')
    parts.push(extraCommand)
  }
  return parts.join('; ')
}

function buildServerInfoCommand(ip, port, withAuth) {
  return buildCurlCommand(
    'GET',
    `http://${ip}:${port}/server_info`,
    8,
    withAuth,
    'p=$(pgrep -f "sglang.launch_server|sglang serve" | head -1); ps -o etimes= -p "${p:-0}" 2>/dev/null | tr -d " "',
  )
}

function buildFlushCommand(ip, port, withAuth) {
  return buildCurlCommand('POST', `http://${ip}:${port}/flush_cache`, 10, withAuth)
}

function buildMetricsCommand(ip, port) {
  return buildCurlCommand('GET', `http://${ip}:${port}/metrics`, 8, false)
}

function parseCurlOutput(stdout) {
  const text = String(stdout || '')
  const sepIdx = text.indexOf('__NPU_SEP__')
  const rawBody = sepIdx >= 0 ? text.slice(0, sepIdx) : text
  const extra = sepIdx >= 0 ? text.slice(sepIdx + '__NPU_SEP__'.length).trim() : ''
  const markerIdx = rawBody.lastIndexOf(HTTP_STATUS_MARKER)
  if (markerIdx < 0) {
    return { body: rawBody.trim(), httpCode: '', extra }
  }
  return {
    body: rawBody.slice(0, markerIdx).trim(),
    httpCode: rawBody.slice(markerIdx + HTTP_STATUS_MARKER.length).trim(),
    extra,
  }
}

/** Request-time model cache (no timer); occupancy snapshots are never cached here. */
const modelsCache = new Map()
/** Short-lived cache for optional proxy health endpoint (no timer). */
let proxyHealthCache = { url: '', at: 0, value: null }
/** Active SSH child processes for deterministic cleanup on plugin reload/dispose. */
const activeChildren = new Set()
/** Single-flight per-node collection map so overlapping polls reuse one SSH call. */
const inflightCollect = new Map()

/**
 * Used only when nodes.json is missing or unusable. It is deliberately empty:
 * the host list is deployment-specific, so a fresh checkout explains itself
 * instead of pretending to know someone else's machines.
 */
const DEFAULT_NODES = []

/**
 * Cluster tag from the node entry so a dashboard can group hosts reachable
 * through different routes. `nodes.json` owns the value; everything else lands
 * in `other`.
 */
function clusterOf(node) {
  const tag = node && typeof node.cluster === 'string' ? node.cluster.trim().toLowerCase() : ''
  return tag || 'other'
}

export const inject = ['connection', 'webServer']

// ---------------------------------------------------------------- nodes.json

async function readNodes() {
  const envHealthUrl =
    typeof process.env.NPU_MONITOR_PROXY_HEALTH_URL === 'string' && process.env.NPU_MONITOR_PROXY_HEALTH_URL.trim() !== ''
      ? process.env.NPU_MONITOR_PROXY_HEALTH_URL.trim()
      : null
  try {
    const parsed = JSON.parse(await readFile(NODES_FILE, 'utf8'))
    const proxyHealthUrl =
      !Array.isArray(parsed) && parsed && typeof parsed.proxyHealthUrl === 'string' && parsed.proxyHealthUrl.trim() !== ''
        ? parsed.proxyHealthUrl.trim()
        : envHealthUrl
    const list = Array.isArray(parsed) ? parsed : parsed && parsed.hosts
    if (!Array.isArray(list)) {
      return {
        nodes: DEFAULT_NODES,
        proxyHealthUrl,
        warning: 'nodes.json 不是节点数组：请按 README 改成节点列表（参考 nodes.example.json）',
      }
    }
    const nodes = list
      .filter((item) => item && typeof item.ssh === 'string' && item.ssh.trim() !== '')
      .map((item, index) => ({
        id: String(item.id === undefined ? index + 1 : item.id),
        label: String(item.label === undefined ? item.ssh : item.label),
        ssh: item.ssh.trim(),
        command:
          typeof item.command === 'string' && item.command.trim() !== ''
            ? item.command.trim()
            : 'timeout 10 npu-smi info',
        cluster:
          typeof item.cluster === 'string' && item.cluster.trim() !== ''
            ? item.cluster.trim().toLowerCase()
            : null,
      }))
      .map((node) => ({ ...node, cluster: node.cluster || clusterOf(node) }))
    if (nodes.length === 0) {
      return {
        nodes: DEFAULT_NODES,
        proxyHealthUrl,
        warning: 'nodes.json 没有有效节点：至少需要一个带 ssh 别名的条目',
      }
    }
    return { nodes, proxyHealthUrl, warning: null }
  } catch (error) {
    // A missing file is the normal first-run case; a broken file is not.
    if (error && error.code === 'ENOENT') {
      return {
        nodes: DEFAULT_NODES,
        proxyHealthUrl: envHealthUrl,
        warning: '未找到 nodes.json：复制 nodes.example.json 为 nodes.json 并填写自己的节点',
      }
    }
    return {
      nodes: DEFAULT_NODES,
      proxyHealthUrl: envHealthUrl,
      warning: `nodes.json 读取/解析失败：${messageOf(error)}`,
    }
  }
}

// ---------------------------------------------------------------- proxy health

/**
 * Optional fast pre-check against a user-configured local proxy health URL
 * (e.g. `{ "proxyHealthUrl": "http://127.0.0.1:10809/status" }` in nodes.json).
 * No timers are used; results are cached briefly in memory per URL.
 */
async function getProxyHealth(url) {
  if (!url) return null
  const now = Date.now()
  if (proxyHealthCache.url === url && now - proxyHealthCache.at < PROXY_HEALTH_TTL_MS) {
    return proxyHealthCache.value
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PROXY_HEALTH_TIMEOUT_MS)
  let value
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { accept: 'application/json' },
    })
    if (!response.ok) {
      value = { state: 'unreachable', error: `本地代理健康检查返回 HTTP ${response.status}` }
    } else {
      const data = await response.json()
      if (!data || data.ok !== true) {
        value = { state: 'unreachable', error: '本地代理状态异常' }
      } else {
        const activeConns = Number(data.active_conns)
        const maxConns = Number(data.max_conns)
        if (Number.isFinite(maxConns) && maxConns > 0 && Number.isFinite(activeConns) && activeConns >= maxConns) {
          value = {
            state: 'saturated',
            activeConns,
            maxConns,
            error: `本地代理连接池已满（${activeConns}/${maxConns}）`,
          }
        } else {
          value = {
            state: 'ok',
            tunnelUp: Boolean(data.tunnel_up),
            activeClusters: Array.isArray(data.active_clusters) ? data.active_clusters : [],
            clusters: data.clusters && typeof data.clusters === 'object' ? data.clusters : {},
            activeConns: Number.isFinite(activeConns) ? activeConns : null,
            maxConns: Number.isFinite(maxConns) && maxConns > 0 ? maxConns : null,
          }
        }
      }
    }
  } catch (error) {
    const reason = error && error.name === 'AbortError' ? '超时' : messageOf(error)
    value = { state: 'unreachable', error: `无法访问本地代理健康接口（${reason}）` }
  } finally {
    clearTimeout(timer)
  }
  proxyHealthCache = { url, at: Date.now(), value }
  return value
}

function precheckNode(node, proxyHealth) {
  if (!proxyHealth) return null
  if (proxyHealth.state === 'unreachable' || proxyHealth.state === 'saturated') {
    return { ok: false, code: 'E_PROXY', error: proxyHealth.error, ms: 0, workloads: null, modelsError: null }
  }
  if (proxyHealth.state === 'ok') {
    const cluster = node && node.cluster ? String(node.cluster) : ''
    const info = cluster && proxyHealth.clusters ? proxyHealth.clusters[cluster] : null
    if (info) {
      if (!proxyHealth.tunnelUp) {
        return { ok: false, code: 'E_ROUTE', error: 'VPN 隧道未连接', ms: 0, workloads: null, modelsError: null }
      }
      if (!info.routed_via_tunnel) {
        return {
          ok: false,
          code: 'E_ROUTE',
          error: `当前路由未指向 ${cluster.toUpperCase()}`,
          ms: 0,
          workloads: null,
          modelsError: null,
        }
      }
    }
  }
  return null
}

function summarizeProxyHealth(proxyHealth) {
  if (!proxyHealth) return null
  return {
    state: proxyHealth.state,
    tunnelUp: proxyHealth.state === 'ok' ? proxyHealth.tunnelUp : null,
    activeClusters: proxyHealth.state === 'ok' ? proxyHealth.activeClusters : [],
    activeConns: proxyHealth.activeConns ?? null,
    maxConns: proxyHealth.maxConns ?? null,
    error: proxyHealth.error || null,
  }
}

// ---------------------------------------------------------------- SSH

export function classifySshError(stderr, exitCode) {
  const text = String(stderr || '')
  if (/socks server:\s*1\b|general socks|could not connect to proxy|proxy.*refused|127\.0\.0\.1.*refused/i.test(text)) {
    return 'E_PROXY'
  }
  if (/socks server:\s*3\b|network is unreachable|no route to host|host is unreachable/i.test(text)) {
    return 'E_ROUTE'
  }
  if (/permission denied|host key verification failed|too many authentication failures/i.test(text)) {
    return 'E_AUTH'
  }
  if (/timed out|timeout/i.test(text)) {
    return 'E_TIMEOUT'
  }
  return 'E_SSH'
}

/**
 * Terminate an `ssh` subprocess and, on Windows, its entire child tree
 * (`wsl.exe` -> `wslhost.exe` -> `conhost.exe` / WSL `nc`) so aborted or
 * timed-out polls do not orphan interop processes.
 */
function killProcessTree(child) {
  if (!child || child.killed) return
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      })
      killer.on('error', () => {
        try {
          child.kill()
        } catch {
          /* the process may already be gone */
        }
      })
      killer.unref()
      return
    } catch {
      /* fall back to direct kill */
    }
  }
  try {
    child.kill()
  } catch {
    /* the process may already be gone */
  }
}

/**
 * Run one `node.command` over the alias `node.ssh`. Resolves (never rejects) to
 * either a parsed snapshot or `{ ok: false, error }` so one unreachable node
 * does not hide the others.
 */
function runSsh(node, command, signal, timeoutMs = SSH_TIMEOUT_MS, env) {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    let stdout = ''
    let stderr = ''
    let settled = false
    let timer = null
    let child

    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort)
      if (child) activeChildren.delete(child)
    }
    const finish = (result) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      cleanup()
      resolve({ ...result, ms: Date.now() - startedAt })
    }
    const onAbort = () => {
      killProcessTree(child)
      finish({ ok: false, code: 'E_CANCEL', error: '请求已取消' })
    }

    try {
      child = spawn(
        'ssh',
        [
          '-o',
          'BatchMode=yes',
          '-o',
          'ConnectTimeout=5',
          '-o',
          'ConnectionAttempts=1',
          '-o',
          'ServerAliveInterval=5',
          '-o',
          'ServerAliveCountMax=2',
          '-o',
          'StrictHostKeyChecking=accept-new',
          '-o',
          'LogLevel=ERROR',
          node.ssh,
          command,
        ],
        { windowsHide: true, stdio: [env && env.stdin != null ? 'pipe' : 'ignore', 'pipe', 'pipe'] },
      )
      activeChildren.add(child)
      // Secrets travel on stdin, never in argv, so `ps` cannot expose them.
      if (env && env.stdin != null && child.stdin) {
        child.stdin.end(env.stdin)
      }
    } catch (error) {
      finish({ ok: false, code: 'E_SPAWN', error: `无法启动 ssh：${messageOf(error)}` })
      return
    }

    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }

    timer = setTimeout(() => {
      killProcessTree(child)
      finish({ ok: false, code: 'E_TIMEOUT', error: `采集超时（${timeoutMs / 1000} 秒）` })
    }, timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      if (stdout.length > MAX_OUTPUT_BYTES) {
        killProcessTree(child)
        finish({ ok: false, code: 'E_OUTPUT', error: 'npu-smi 输出过大' })
      }
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => {
      finish({ ok: false, code: 'E_SPAWN', error: `ssh 启动失败：${messageOf(error)}` })
    })
    child.on('close', (code) => {
      if (stdout.trim() === '' && code !== 0) {
        finish({
          ok: false,
          code: classifySshError(stderr, code),
          error: shortError(stderr) || `ssh 退出码 ${code}`,
        })
        return
      }
      finish({ ok: true, error: null, stdout, stderr })
    })
  })
}

// ---------------------------------------------------------------- npu-smi parser

/**
 * Parse the standard `npu-smi info` block table used by Ascend 910 / 910B:
 *
 *   | 0     Ascend910           | OK | 156.3  40  0 / 0 |
 *   | 0     0                   | ...| 0   0 / 0   56899/ 65536 |
 *
 * Falls back to the generic pipeline table emitted by the reference project's
 * npu-monitor.sh (`| NPU-ID | AICore(%) | HBM-Usage(MB) |`).
 */
export function parseNpuSmi(text) {
  const lines = String(text || '').split(/\r?\n/)
  const npus = new Map()
  const chips = []
  let matched = 0
  // Ascend950 wraps one card over two rows: the second row repeats the NPU row
  // with a blank NPU-ID and carries `NPU Util / Memory / HBM`.
  let pending = null

  for (const line of lines) {
    if (!line.trim().startsWith('|')) {
      if (pending) pending = null
      continue
    }
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 3) continue
    // A3 (910/910C) prints three columns and A5 (Ascend950) four; the trailing
    // cell is always the one carrying either `Power Temp Hugepages` or the usage.
    const last = cells[cells.length - 1]

    // A5 (Ascend950) splits the card row over two columns: `<npu-id>` in the
    // first and the model name in the second.
    const cardRow = /^(\d+)$/.exec(cells[0])
    if (cardRow && /[A-Za-z]/.test(cells[1] || '')) {
      const id = Number(cardRow[1])
      const npu = ensureNpu(npus, id, cells[1])
      if (cells[2]) npu.health = cells[2]
      const info = parsePowerTemp(last)
      if (info.power !== null) npu.power = Math.max(npu.power === null ? info.power : npu.power, info.power)
      if (info.temp !== null) npu.temp = Math.max(npu.temp === null ? info.temp : npu.temp, info.temp)
      pending = { npu: id, die: null, phy: id }
      matched += 1
      continue
    }

    // A3 (910/910C) keeps `<npu-id> <model name>` in the first column.
    const npuRow = /^(\d+)\s+([A-Za-z][\w.-]*)$/.exec(cells[0])
    if (npuRow) {
      const id = Number(npuRow[1])
      const npu = ensureNpu(npus, id, npuRow[2])
      if (cells[1]) npu.health = cells[1]
      const info = parsePowerTemp(last)
      if (info.power !== null) npu.power = Math.max(npu.power === null ? info.power : npu.power, info.power)
      if (info.temp !== null) npu.temp = Math.max(npu.temp === null ? info.temp : npu.temp, info.temp)
      pending = { npu: id, die: null }
      matched += 1
      continue
    }

    // Chip row: "<chip> <phy-id>" — both numeric. `phy-id` is the flat,
    // machine-wide device number A3 reports directly (0..15); A5 prints a bare
    // NPU-ID because each of its cards is one die.
    const chipRow = /^(\d+)(?:\s+(\d+))?$/.exec(cells[0])
    if (chipRow) {
      const npuId = Number(chipRow[1])
      const npu = ensureNpu(npus, npuId, null)
      const die = chipRow[2] === undefined ? null : Number(chipRow[2])
      const phy = Number(chipRow[2] === undefined ? chipRow[1] : chipRow[2])
      const usage = parseUsageRow(last)
      // A3 prints Bus-Id in cells[1]; A5 prints the die count there instead.
      const bus = /^[0-9A-Fa-f]{4}:/.test(cells[1] || '') ? cells[1] : ''
      if (usage) {
        chips.push({ npu: npuId, die, phy, bus, ...usage })
        pending = null
      } else {
        // Usage is on the following row; keep this row's identity and Bus-Id.
        pending = { npu: npuId, die, phy, bus }
      }
      matched += 1
      continue
    }

    // Continuation row: the first column is blank and the usage sits in the
    // last one (910C die rows and Ascend950 card rows both look like this).
    if (pending && cells[0] === '') {
      const usage = parseUsageRow(last)
      if (usage) {
        chips.push({ npu: pending.npu, die: pending.die, phy: pending.phy, bus: pending.bus || '', ...usage })
        pending = null
        matched += 1
      }
      continue
    }
  }

  if (matched > 0 && chips.length > 0) {
    // Display order follows Phy-ID = NPU-ID * diesPerNpu + Die-ID. A card row
    // without a die id (Ascend950) is its own chip.
    const ordered = chips
      .map((chip) => ({
        ...chip,
        chip: chip.phy === undefined || chip.phy === null ? chip.npu : chip.phy,
      }))
      .sort((a, b) => a.chip - b.chip || a.npu - b.npu)
    return {
      chips: ordered,
      npus: [...npus.values()],
      summary: summarize(ordered),
    }
  }
  return parseGenericTable(lines)
}

/** Parse `AICore% Memory used/total HBM used/total` when that is the whole cell. */
function parseUsageRow(cell) {
  const usage = parseChipUsage(cell)
  if (!usage) return null
  return usage
}

function ensureNpu(npus, id, name) {
  let npu = npus.get(id)
  if (!npu) {
    npu = { id, name: name || 'NPU', health: '', power: null, temp: null, rows: [] }
    npus.set(id, npu)
  } else if (name) {
    npu.name = name
  }
  return npu
}

/** Parse `Power(W) Temp(C) Hugepages` from one NPU row. */
function parsePowerTemp(cell) {
  const text = String(cell || '')
  const numbers = text.match(/\d+(?:\.\d+)?/g) || []
  if (numbers.length === 0) return { power: null, temp: null }
  if (/^\s*-/.test(text)) return { power: null, temp: Number(numbers[0]) }
  return {
    power: Number(numbers[0]),
    temp: numbers.length > 1 ? Number(numbers[1]) : null,
  }
}

/** Parse `AICore%  Memory used/total  HBM used/total` from one chip row. */
function parseChipUsage(cell) {
  const match = /^(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/.exec(
    String(cell || ''),
  )
  if (!match) return null
  return {
    aicore: Number(match[1]),
    memUsed: Number(match[2]),
    memTotal: Number(match[3]),
    hbmUsed: Number(match[4]),
    hbmTotal: Number(match[5]),
  }
}

/** Generic `| <id> | <AICore%> | <HBM used / total> |` table fallback. */
function parseGenericTable(lines) {
  let header = null
  const chips = []
  for (const line of lines) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (header === null) {
      const joined = cells.join(' ').toLowerCase()
      if (joined.includes('aicore') && (joined.includes('hbm') || joined.includes('memory'))) {
        header = cells.map((cell) => cell.toLowerCase())
      }
      continue
    }
    if (!/^\d+$/.test(cells[0])) continue
    let aicore = null
    let hbmUsed = null
    let hbmTotal = null
    for (let index = 1; index < header.length && index < cells.length; index += 1) {
      const head = header[index]
      if (head.includes('aicore')) {
        const number = cells[index].match(/[\d.]+/)
        if (number) aicore = Number(number[0])
      } else if (head.includes('hbm')) {
        const numbers = cells[index].match(/[\d.]+/g) || []
        if (numbers.length > 0) {
          hbmUsed = Number(numbers[0])
          hbmTotal = numbers.length > 1 ? Number(numbers[1]) : null
        }
      }
    }
    if (aicore === null && hbmUsed === null) continue
    chips.push({
      npu: null,
      chip: Number(cells[0]),
      bus: '',
      aicore: aicore === null ? 0 : aicore,
      memUsed: 0,
      memTotal: 0,
      hbmUsed: hbmUsed === null ? 0 : hbmUsed,
      hbmTotal: hbmTotal === null ? 0 : hbmTotal,
    })
  }
  if (chips.length === 0) return null
  return {
    chips,
    npus: [{ id: 0, name: 'NPU', health: '', power: null, temp: null, rows: [] }],
    summary: summarize(chips),
  }
}

function summarize(chips) {
  let aicoreSum = 0
  let aicoreMax = 0
  let hbmUsed = 0
  let hbmTotal = 0
  for (const chip of chips) {
    aicoreSum += chip.aicore
    aicoreMax = Math.max(aicoreMax, chip.aicore)
    hbmUsed += chip.hbmUsed
    hbmTotal += chip.hbmTotal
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

// ---------------------------------------------------------------- workloads

/** Parse the @PS/@DC/@CG/@DM sections into deduped { model, container } entries. */
export function parseModels(text) {
  const psLines = []
  const dcLines = []
  const cgLines = []
  const dmLines = []
  let cur = null
  for (const line of String(text || '').split(/\r?\n/)) {
    const t = line.trim()
    if (t === '@PS') cur = psLines
    else if (t === '@DC') cur = dcLines
    else if (t === '@CG') cur = cgLines
    else if (t === '@DM') cur = dmLines
    else if (cur && t) cur.push(t)
  }
  const dcMap = {}
  for (const l of dcLines) {
    const idx = l.indexOf('|')
    if (idx > 0) dcMap[l.slice(idx + 1).trim().slice(0, 12).toLowerCase()] = l.slice(0, idx).trim()
  }
  const cgMap = {}
  for (const l of cgLines) {
    const m = /^(\d+)\s+([0-9a-f]{6,64})$/i.exec(l)
    if (m) cgMap[m[1]] = m[2].toLowerCase()
  }
  const dmMap = {}
  for (const l of dmLines) {
    const m = /^(\d+)\s+(.*)$/.exec(l)
    if (!m) continue
    const mounts = []
    for (const token of m[2].split(/\s+/)) {
      const arrow = token.indexOf('=>')
      if (arrow <= 0) continue
      mounts.push({ source: token.slice(0, arrow), dest: token.slice(arrow + 2) })
    }
    if (mounts.length > 0) dmMap[m[1]] = mounts
  }

  const workloads = []
  const seen = new Set()
  for (const l of psLines) {
    const m = /^(\d+)\s+(\S+)\s+(.*)$/.exec(l)
    if (!m) continue
    const args = m[3]
    // A host-side `docker exec ... python3 -m sglang.launch_server ...` CLI
    // repeats the container's command line but is not a server process.
    if (/^(?:sudo\s+)?docker\s+exec\b/.test(args)) continue
    const modelPath = flagValue(args, '--model-path', '--model')
    if (modelPath === null) continue
    const cid = cgMap[m[1]]
    const container = (cid && dcMap[cid.slice(0, 12)]) || null
    // `/weights` is usually a container mount point, so resolve it to the host
    // directory: that directory's name is the weights identity an operator
    // recognises. Without a mount match the path is already a real path.
    const resolved = resolveMountPath(dmMap[m[1]], modelPath) || modelPath
    // Drop a trailing slash so `/weights/` and `/weights` behave the same.
    const weightsPath = resolved.length > 1 ? resolved.replace(/\/+$/, '') : resolved
    const model = basename(weightsPath)
    const key = `${model}|${container}`
    if (seen.has(key)) continue
    seen.add(key)
    workloads.push({
      model,
      modelPath: weightsPath,
      servedName: flagValue(args, '--served-model-name'),
      container,
      pid: Number(m[1]),
      minutes: etimeMinutes(m[2]),
    })
  }
  return workloads
}

/** Map a container path through the matching bind mount to its host path. */
function resolveMountPath(mounts, containerPath) {
  if (!Array.isArray(mounts) || mounts.length === 0) return null
  let best = null
  let bestLength = -1
  for (const mount of mounts) {
    const dest = mount.dest.replace(/\/+$/, '')
    if (dest === '' || dest === '/') continue
    if (containerPath === dest || containerPath.startsWith(`${dest}/`)) {
      if (dest.length > bestLength) {
        best = mount
        bestLength = dest.length
      }
    }
  }
  if (best === null) return null
  const rest = containerPath.slice(bestLength)
  return `${best.source.replace(/\/+$/, '')}${rest}`
}

/**
 * Value of `flag` in a command line, or null. `--served-model-name` accepts
 * several names, so only the first word after the flag is taken; a value that
 * looks like another flag means the flag was passed without one.
 */
function flagValue(args, ...flags) {
  const text = String(args || '')
  for (const flag of flags) {
    const match = new RegExp(`(?:^|\\s)${flag}\\s+(\\S+)`).exec(text)
    if (match && !match[1].startsWith('-')) return match[1]
  }
  return null
}

function basename(path) {
  return String(path || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(path || '')
}

/** ps etime `[[DD-]HH:]MM:SS` -> whole minutes (floor). */
function etimeMinutes(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(text || '').trim())
  if (!m) return null
  return Number(m[1] || 0) * 1440 + Number(m[2] || 0) * 60 + Number(m[3])
}

function buildCombinedCommand(npuCommand) {
  return `{ ${npuCommand}; }; __npu_rc=$?; printf "\\n${WORKLOAD_SEP}%s\\n" "$__npu_rc"; ${MODELS_COMMAND}; exit $__npu_rc`
}

export function splitCombinedOutput(stdout) {
  const text = String(stdout || '')
  const match = WORKLOAD_SEP_RE.exec(text)
  if (!match) return { npuStdout: text, npuExitCode: 0, modelsStdout: null }
  return {
    npuStdout: text.slice(0, match.index),
    npuExitCode: Number(match[1]),
    modelsStdout: text.slice(match.index + match[0].length),
  }
}

async function runCollectNodeOnce(node, signal) {
  const cached = modelsCache.get(node.id)
  const cacheWarm = cached && Date.now() - cached.at < MODELS_TTL_MS

  let npuStdout = ''
  let npuStderr = ''
  let npuMs = 0
  let work = cacheWarm ? cached.result : { workloads: null, modelsError: null }

  if (cacheWarm) {
    const run = await runSsh(node, node.command, signal)
    if (!run.ok) return { ...run, workloads: null, modelsError: null }
    npuStdout = run.stdout
    npuStderr = run.stderr
    npuMs = run.ms
  } else {
    const run = await runSsh(node, buildCombinedCommand(node.command), signal)
    if (!run.ok) return { ...run, workloads: null, modelsError: null }
    npuMs = run.ms
    npuStderr = run.stderr
    const split = splitCombinedOutput(run.stdout)
    npuStdout = split.npuStdout
    if (split.modelsStdout !== null) {
      work = { workloads: parseModels(split.modelsStdout), modelsError: null }
      modelsCache.set(node.id, { at: Date.now(), result: work })
    } else {
      work = { workloads: null, modelsError: 'E_PARSE' }
    }
    if (npuStdout.trim() === '' && split.npuExitCode !== 0) {
      return {
        ok: false,
        code: 'E_SSH',
        error: shortError(npuStderr) || `命令退出码 ${split.npuExitCode}`,
        ms: npuMs,
        workloads: work.workloads,
        modelsError: work.modelsError,
      }
    }
  }

  const parsed = parseNpuSmi(npuStdout)
  if (!parsed || parsed.chips.length === 0) {
    return {
      ok: false,
      code: 'E_PARSE',
      error: '无法解析 npu-smi 输出；可在 nodes.json 中把 command 换成可解析的命令',
      raw: (npuStdout + '\n' + npuStderr).trim().slice(-800),
      ms: npuMs,
      workloads: null,
      modelsError: null,
    }
  }
  const summary = {
    ...parsed.summary,
    tempMax: maxOf(parsed.npus.map((npu) => npu.temp)),
    powerSum: sumOf(parsed.npus.map((npu) => npu.power)),
  }
  return {
    ok: true,
    error: null,
    chips: parsed.chips,
    npus: parsed.npus,
    summary,
    ms: npuMs,
    workloads: work.workloads,
    modelsError: work.modelsError,
  }
}

/**
 * Single-flight node collector: overlapping polls/manual refreshes for the same
 * `node.id` share one SSH command; the underlying subprocess is only cancelled
 * when every waiter aborts.
 */
function collectNode(node, signal) {
  if (signal && signal.aborted) {
    return Promise.resolve({ ok: false, code: 'E_CANCEL', error: '请求已取消', ms: 0, workloads: null, modelsError: null })
  }
  let entry = inflightCollect.get(node.id)
  if (!entry) {
    const controller = new AbortController()
    const promise = runCollectNodeOnce(node, controller.signal).finally(() => {
      if (inflightCollect.get(node.id) === entry) {
        inflightCollect.delete(node.id)
      }
    })
    entry = { controller, promise, waiters: 0 }
    inflightCollect.set(node.id, entry)
  }
  entry.waiters += 1
  if (!signal) {
    return entry.promise.finally(() => {
      entry.waiters = Math.max(0, entry.waiters - 1)
    })
  }
  return new Promise((resolve) => {
    let done = false
    const release = () => {
      signal.removeEventListener('abort', onAbort)
      entry.waiters = Math.max(0, entry.waiters - 1)
    }
    const onAbort = () => {
      if (done) return
      done = true
      release()
      if (entry.waiters === 0) entry.controller.abort()
      resolve({ ok: false, code: 'E_CANCEL', error: '请求已取消', ms: 0, workloads: null, modelsError: null })
    }
    signal.addEventListener('abort', onAbort, { once: true })
    entry.promise.then((result) => {
      if (done) return
      done = true
      release()
      resolve(result)
    })
  })
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length)
  const count = Math.max(1, Math.min(limit, items.length))
  let next = 0
  const runners = Array.from({ length: count }, async () => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await worker(items[idx], idx)
    }
  })
  await Promise.all(runners)
  return results
}

// ---------------------------------------------------------------- server info

/** Keep only IP literals; anything else is rejected before it can reach a shell. */
function sanitizeHost(ip) {
  return String(ip || '').trim().replace(/[^0-9a-fA-F:.\[\]-]/g, '').slice(0, 253)
}

/**
 * Resolve the query target. The browser may leave the IP blank; the first
 * configured node is then the target, which is also what the client hints at.
 */
function pickHost(ip, nodes) {
  const typed = sanitizeHost(ip)
  if (typed !== '') return typed
  const first = Array.isArray(nodes) && nodes.length > 0 ? nodes[0] : null
  if (!first) return ''
  return String(first.label || first.ssh || '').trim()
}

/** Normalize a port to an integer in 1..65535, falling back to the default. */
function normalizePort(value) {
  const n = Number(value)
  if (Number.isInteger(n) && n >= 1 && n <= 65535) return n
  return DEFAULT_SERVER_INFO_PORT
}

/**
 * Map the browser-typed IP to the SSH alias that reaches it. nodes.json maps
 * `label` (usually the IP) and `id` to an alias; without a match we fall back to
 * `root@<ip>`, which only works when the user's ssh config routes it.
 */
function resolveSshTarget(nodes, ip) {
  const wanted = String(ip || '').trim()
  const hit = nodes.find((node) => node.label === wanted || node.id === wanted)
  if (hit) return hit.ssh
  return `root@${wanted}`
}

function makeSshNode(ssh) {
  return { id: ssh, label: ssh, ssh, command: '' }
}

/**
 * Shared runner for on-node HTTP endpoints (`/server_info`, `/metrics`,
 * `/flush_cache`). Handles target lookup, optional proxy pre-check, single-curl
 * SSH execution, and HTTP status splitting.
 */
async function execNodeHttp({ ip, port, method, path, command, withAuth, adminKey, signal }) {
  const socketPort = normalizePort(port)
  const { nodes, proxyHealthUrl } = await readNodes()
  const host = pickHost(ip, nodes)
  if (host === '') {
    return { ok: false, code: 'E_NO_NODE', error: 'nodes.json 里没有可查询的节点', ip: '', host: '', port: socketPort, ssh: null, command: '', cluster: 'other' }
  }
  const hit = nodes.find((node) => node.label === host || node.id === host)
  const ssh = hit ? hit.ssh : `root@${host}`
  const cluster = clusterOf(hit || { label: host })
  const proxyHealth = await getProxyHealth(proxyHealthUrl)
  const blocked = precheckNode(hit || { id: host, label: host, ssh, cluster }, proxyHealth)
  if (blocked) {
    return { ok: false, code: blocked.code, error: blocked.error, ip: host, host, port: socketPort, ssh, command, cluster }
  }
  const run = await runSsh(
    makeSshNode(ssh),
    command,
    signal,
    SERVER_INFO_TIMEOUT_MS,
    withAuth ? { stdin: `${adminKey}\n` } : undefined,
  )
  if (!run.ok) {
    return { ok: false, code: run.code, error: run.error, ip: host, host, port: socketPort, ssh, command, cluster }
  }
  const parsed = parseCurlOutput(run.stdout)
  if (parsed.httpCode === '000' || parsed.httpCode === '') {
    return {
      ok: false,
      code: 'E_NO_SERVER',
      error: `${host}:${socketPort} 没有可用的 HTTP 服务（未连接或端口错误）`,
      ip: host,
      host,
      port: socketPort,
      ssh,
      command,
      cluster,
    }
  }
  return {
    ok: true,
    ip: host,
    host,
    port: socketPort,
    ssh,
    command,
    cluster,
    body: parsed.body,
    httpCode: parsed.httpCode,
    extra: parsed.extra,
  }
}

/**
 * Query `/server_info` over SSH on the node and shape the response. The node
 * reaches its own SGLang port on the LAN IP; loopback does not work because the
 * server binds only the node address.
 */
async function collectServerInfo(ip, port, signal, adminKey) {
  const socketPort = normalizePort(port)
  const key = (String(adminKey || '').trim() || DEFAULT_ADMIN_KEY)
  const { nodes } = await readNodes()
  const host = pickHost(ip, nodes)
  const command = host ? buildServerInfoCommand(host, socketPort, key !== '') : ''
  const res = await execNodeHttp({
    ip,
    port: socketPort,
    method: 'GET',
    path: '/server_info',
    command,
    withAuth: key !== '',
    adminKey: key,
    signal,
  })
  if (!res.ok) return { ok: false, code: res.code, error: res.error, ip: res.ip, ssh: res.ssh, command: res.command }

  const { body: text, httpCode, extra: etimes, ssh, cluster } = res
  if (httpCode !== '200') {
    return {
      ok: false,
      code: 'E_HTTP',
      error: `${res.host}:${socketPort}/server_info 返回 HTTP ${httpCode}`,
      ip: res.host,
      ssh,
      command,
    }
  }
  if (!text) {
    return { ok: false, code: 'E_EMPTY', error: `${res.host}:${socketPort} 返回了空响应`, ip: res.host, ssh, command }
  }

  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      ok: false,
      code: 'E_PARSE',
      error: '无法解析 /server_info 输出',
      raw: text.slice(0, 800),
      ip: res.host,
      ssh,
      command,
    }
  }
  // The HTTP response is flat; tolerate a nested server_args wrapper anyway.
  const args =
    parsed && typeof parsed === 'object' && parsed.server_args && typeof parsed.server_args === 'object'
      ? parsed.server_args
      : parsed
  const pick = (...names) => {
    for (const name of names) {
      if (args && name in args && args[name] !== null && args[name] !== '') return args[name]
    }
    return null
  }
  // Uptime: prefer a positive field when the build reports one; otherwise fall
  // back to the serving process's elapsed seconds (`ps -o etimes=`).
  const uptimeField = Number(pickFrom(parsed, 'uptime_seconds'))
  const hasFieldUptime = Number.isFinite(uptimeField) && uptimeField > 0
  const procUptime = Number(etimes)
  const hasProcUptime = Number.isFinite(procUptime) && procUptime > 0
  const uptimeSeconds = hasFieldUptime ? uptimeField : hasProcUptime ? procUptime : null
  const info = {
    version: pickFrom(parsed, 'version') ?? pick('version'),
    uptime_seconds: uptimeSeconds,
    uptime_source: hasFieldUptime ? 'server_info' : hasProcUptime ? 'process' : null,
    // Model / deployment identity.
    model_path: pick('model_path'),
    tokenizer_path: pick('tokenizer_path'),
    served_model_name: pick('served_model_name'),
    quantization: pick('quantization'),
    dtype: pick('dtype'),
    kv_cache_dtype: pick('kv_cache_dtype'),
    context_length: pick('context_length'),
    device: pick('device'),
    host: pick('host'),
    port: pick('port'),
    weight_version: pick('weight_version'),
    // Parallelism.
    tp_size: pick('tp_size'),
    pp_size: pick('pp_size'),
    dp_size: pick('dp_size'),
    ep_size: pick('ep_size'),
    attn_dp_size: pick('attn_dp_size'),
    // world_size only exists inside internal_states in this build; card 0 has it.
    world_size: pick('world_size') ??
      (parsed && Array.isArray(parsed.internal_states) && parsed.internal_states[0]?.world_size) ?? null,
    // Memory & batching.
    mem_fraction_static: pick('mem_fraction_static'),
    max_running_requests: pick('max_running_requests'),
    max_total_tokens: pick('max_total_num_tokens', 'max_total_tokens'),
    chunked_prefill_size: pick('chunked_prefill_size'),
    max_prefill_tokens: pick('max_prefill_tokens'),
    max_queued_requests: pick('max_queued_requests'),
    page_size: pick('page_size'),
    // Backends & optimisation.
    attention_backend: pick('attention_backend'),
    sampling_backend: pick('sampling_backend'),
    grammar_backend: pick('grammar_backend'),
    disable_cuda_graph: pick('disable_cuda_graph'),
    trust_remote_code: pick('trust_remote_code'),
    // Speculative decoding.
    speculative_algorithm: pick('speculative_algorithm'),
    speculative_num_steps: pick('speculative_num_steps'),
    speculative_num_draft_tokens: pick('speculative_num_draft_tokens'),
    speculative_draft_model_path: pick('speculative_draft_model_path'),
    // Hierarchical cache.
    enable_hierarchical_cache: pick('enable_hierarchical_cache'),
    hicache_ratio: pick('hicache_ratio'),
    hicache_io_backend: pick('hicache_io_backend'),
    hicache_mem_layout: pick('hicache_mem_layout'),
    // PD disaggregation.
    disaggregation_mode: pick('disaggregation_mode'),
    disaggregation_transfer_backend: pick('disaggregation_transfer_backend'),
    disaggregation_bootstrap_port: pick('disaggregation_bootstrap_port'),
    // Ops.
    enable_metrics: pick('enable_metrics'),
    watchdog_timeout: pick('watchdog_timeout'),
    startup_time: summariseStartup(pickFrom(parsed, 'startup_time')),
    internal_states: parsed && Array.isArray(parsed.internal_states) ? parsed.internal_states : null,
    // Card 0 = the first rank's runtime snapshot; the rest are summarised as a count.
    internal_state_card0: parsed && Array.isArray(parsed.internal_states) && parsed.internal_states.length > 0
      ? summariseCard0(parsed.internal_states[0])
      : null,
    raw: text.slice(0, 4000),
  }
  return { ok: true, ip: res.host, info, ssh, command, cluster }
}

/** Which VPN cluster an IP belongs to, so the UI can explain a failed query. */
function clusterOfNode(nodes, ip) {
  const wanted = String(ip || '').trim()
  const hit = nodes.find((node) => node.label === wanted || node.id === wanted)
  return clusterOf(hit || { label: wanted })
}

/**
 * POST /flush_cache against one endpoint over SSH. Returns the HTTP status and
 * trimmed response body; the admin key travels on stdin like collectServerInfo.
 */
async function collectFlush(ip, port, signal, adminKey) {
  const socketPort = normalizePort(port)
  const key = (String(adminKey || '').trim() || DEFAULT_ADMIN_KEY)
  const { nodes } = await readNodes()
  const host = pickHost(ip, nodes)
  const command = host ? buildFlushCommand(host, socketPort, true) : ''
  const res = await execNodeHttp({
    ip,
    port: socketPort,
    method: 'POST',
    path: '/flush_cache',
    command,
    withAuth: true,
    adminKey: key,
    signal,
  })
  if (!res.ok) return { ok: false, code: res.code, error: res.error, ip: res.ip, ssh: res.ssh, command: res.command }

  const { body, httpCode: status, ssh } = res
  if (status !== '200') {
    return {
      ok: false,
      code: status === '403' ? 'E_FORBIDDEN' : 'E_HTTP',
      error:
        status === '403'
          ? `${res.host}:${socketPort}/flush_cache 返回 HTTP 403（管理密钥不正确或未配置）`
          : `${res.host}:${socketPort}/flush_cache 返回 HTTP ${status}${body ? `：${body.slice(0, 200)}` : ''}`,
      ip: res.host,
      ssh,
      command,
    }
  }
  return { ok: true, ip: res.host, port: socketPort, message: body || 'Cache flushed.', ssh, command }
}

/** Startup phase durations (seconds); `startup_time` is a map, not an epoch. */
function summariseStartup(startup) {
  if (!startup || typeof startup !== 'object') return null
  const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : null)
  return {
    load_weight: num(startup.load_weight),
    kv_cache_allocation: num(startup.kv_cache_allocation),
    scheduler_e2e: num(startup.scheduler_e2e),
    tokenizer_e2e: num(startup.tokenizer_e2e),
  }
}

/** Read a top-level field, treating empty strings as absent. */
function pickFrom(object, name) {
  if (object && typeof object === 'object' && name in object && object[name] !== null && object[name] !== '') {
    return object[name]
  }
  return null
}

/**
 * Condense one rank's `internal_states` entry to the fields a user cares about
 * for card 0: live throughput, memory split, active-request capacity, and the
 * batch sizes it actually runs.
 */
function summariseCard0(state) {
  if (!state || typeof state !== 'object') return null
  const mem = state.memory_usage && typeof state.memory_usage === 'object' ? state.memory_usage : null
  const num = (value) => (value === null || value === undefined || value === '' ? null : Number(value))
  const finite = (value) => (Number.isFinite(value) ? value : null)
  return {
    last_gen_throughput: finite(num(state.last_gen_throughput)),
    effective_max_running_requests: finite(num(state.effective_max_running_requests_per_dp)),
    world_size: finite(num(state.world_size)),
    base_gpu_id: finite(num(state.base_gpu_id)),
    memory_weight: mem ? finite(num(mem.weight)) : null,
    memory_kvcache: mem ? finite(num(mem.kvcache)) : null,
    memory_startup_available: mem ? finite(num(mem.startup_available)) : null,
    token_capacity: mem ? finite(num(mem.token_capacity)) : null,
    kv_cache_dtype: pickFrom(state, 'kv_cache_dtype'),
    page_size: finite(num(state.page_size)),
    weight_version: pickFrom(state, 'weight_version'),
  }
}

// ---------------------------------------------------------------- route

function parseNodeIds(value) {
  if (value === null || value === undefined) return null
  return String(value)
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
}

async function snapshot(signal, nodeId, nodeIds) {
  const { nodes, proxyHealthUrl, warning } = await readNodes()
  const allNodeIds = nodes.map((node) => node.id)
  const selected = Array.isArray(nodeIds)
    ? nodes.filter((node) => nodeIds.includes(node.id))
    : nodeId === null || nodeId === undefined || nodeId === ''
      ? nodes
      : nodes.filter((node) => node.id === String(nodeId))
  if (selected.length === 0 && nodeId) {
    return { ok: false, error: `nodes.json 中不存在节点 ${nodeId}` }
  }
  const proxyHealth = await getProxyHealth(proxyHealthUrl)
  const hosts = await mapWithConcurrency(
    selected,
    MAX_CONCURRENT_SSH,
    async (node) => {
      const blocked = precheckNode(node, proxyHealth)
      const collected = blocked || (await collectNode(node, signal))
      return {
        id: node.id,
        label: node.label,
        ssh: node.ssh,
        cluster: node.cluster || clusterOf(node),
        ...collected,
      }
    },
  )
  // Group by cluster with honest status distinguishing route loss from proxy/SSH failures.
  const clusters = []
  for (const host of hosts) {
    let group = clusters.find((item) => item.cluster === host.cluster)
    if (!group) {
      group = { cluster: host.cluster, hosts: [], ok: 0, failed: 0, status: 'online', reason: null }
      clusters.push(group)
    }
    group.hosts.push(host.id)
    if (host.ok) group.ok += 1
    else group.failed += 1
  }
  for (const group of clusters) {
    const members = hosts.filter((host) => host.cluster === group.cluster)
    const failed = members.filter((host) => !host.ok)
    if (group.ok === members.length) {
      group.status = 'online'
      group.reason = null
    } else if (group.ok > 0) {
      group.status = 'partial'
      group.reason = failed.find((host) => host.error)?.error || null
    } else {
      if (failed.length > 0 && failed.every((host) => host.code === 'E_ROUTE')) {
        group.status = 'vpn_offline'
      } else if (failed.some((host) => host.code === 'E_PROXY')) {
        group.status = 'proxy_error'
      } else {
        group.status = 'error'
      }
      group.reason = failed.find((host) => host.error)?.error || null
    }
  }
  return {
    ok: true,
    now: new Date().toISOString(),
    hosts,
    clusters,
    allNodeIds,
    nodesWarning: warning,
    proxy: summarizeProxyHealth(proxyHealth),
  }
}

/**
 * GET /api/npu-monitor/server-info?ip=<host>&port=<port> — query the SGLang
 * `/server_info` endpoint of the given node and port (port defaults to 8000).
 * The query runs over SSH on the node. Returns one shaped result; connection,
 * HTTP, and parse failures are reported rather than thrown.
 */
async function serverInfo(signal, ip, port, adminKey) {
  const result = await collectServerInfo(ip, port, signal, adminKey)
  return { ok: true, ip: sanitizeHost(ip), port: normalizePort(port), ...result }
}

/**
 * GET /api/npu-monitor/metrics?ip=<host>&port=<port> — read the SGLang
 * Prometheus exposition. Runs over SSH on the node like the other two queries.
 */
async function metrics(signal, ip, port) {
  const result = await collectMetrics(ip, port, signal)
  return { ok: true, ip: sanitizeHost(ip), port: normalizePort(port), ...result }
}

/**
 * Fetch `/metrics` on the node and shape it into name-grouped families plus a
 * summary of the gauges an operator reads first. The endpoint needs
 * `--enable-metrics` on the server; a plain 404 is reported as such.
 */
async function collectMetrics(ip, port, signal) {
  const socketPort = normalizePort(port)
  const { nodes } = await readNodes()
  const host = pickHost(ip, nodes)
  const command = host ? buildMetricsCommand(host, socketPort) : ''
  const res = await execNodeHttp({
    ip,
    port: socketPort,
    method: 'GET',
    path: '/metrics',
    command,
    withAuth: false,
    signal,
  })
  if (!res.ok) return { ok: false, code: res.code, error: res.error, ip: res.ip, ssh: res.ssh, command: res.command }

  const { body, httpCode, ssh, cluster } = res
  if (httpCode === '404') {
    return {
      ok: false,
      code: 'E_NO_METRICS',
      error: `${res.host}:${socketPort}/metrics 返回 404：该服务未启用指标（启动时需加 --enable-metrics）`,
      ip: res.host,
      ssh,
      command,
    }
  }
  if (httpCode !== '200') {
    return {
      ok: false,
      code: 'E_HTTP',
      error: `${res.host}:${socketPort}/metrics 返回 HTTP ${httpCode}`,
      ip: res.host,
      ssh,
      command,
    }
  }
  if (!body) {
    return { ok: false, code: 'E_EMPTY', error: `${res.host}:${socketPort}/metrics 返回了空响应`, ip: res.host, ssh, command }
  }

  const families = parsePrometheus(body)
  if (families.length === 0) {
    return {
      ok: false,
      code: 'E_PARSE',
      error: '无法解析 /metrics 输出（不是 Prometheus 文本格式）',
      raw: body.slice(0, 800),
      ip: res.host,
      ssh,
      command,
    }
  }

  return {
    ok: true,
    ip: res.host,
    ssh,
    command,
    cluster,
    data: { families, ...summariseMetrics(families) },
  }
}

/**
 * Parse the Prometheus text exposition format into families keyed by metric
 * name. `# HELP` / `# TYPE` annotate a family; every other non-comment line is
 * one sample with optional `{label="value"}` pairs.
 */
export function parsePrometheus(text) {
  const families = new Map()
  const familyOf = (name) => {
    let family = families.get(name)
    if (!family) {
      family = { name, type: null, help: null, samples: [] }
      families.set(name, family)
    }
    return family
  }

  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim()
    if (line === '') continue
    if (line.startsWith('#')) {
      const help = /^#\s*HELP\s+([A-Za-z_:][\w:]*)\s+(.*)$/.exec(line)
      if (help) {
        familyOf(help[1]).help = help[2].trim()
        continue
      }
      const type = /^#\s*TYPE\s+([A-Za-z_:][\w:]*)\s+(\S+)/.exec(line)
      if (type) familyOf(type[1]).type = type[2].toLowerCase()
      continue
    }
    // Greedy `.*` inside the braces so a quoted `}` does not end the labels.
    const sample = /^([A-Za-z_:][\w:]*)(?:\{(.*)\})?\s+(\S+)(?:\s+-?\d+)?$/.exec(line)
    if (!sample) continue
    familyOf(sample[1]).samples.push({
      labels: parseMetricLabels(sample[2] || ''),
      value: parseMetricValue(sample[3]),
    })
  }

  return [...families.values()]
    .filter((family) => family.samples.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** `model_name="x",le="0.1"` -> `{ model_name: 'x', le: '0.1' }`. */
function parseMetricLabels(text) {
  const labels = {}
  const pattern = /([A-Za-z_]\w*)\s*=\s*"((?:[^"\\]|\\.)*)"/g
  let match
  while ((match = pattern.exec(text)) !== null) labels[match[1]] = match[2].replace(/\\(.)/g, '$1')
  return labels
}

/** Numbers become numbers; `NaN` / `+Inf` / `-Inf` stay as their literal text. */
function parseMetricValue(text) {
  const raw = String(text || '').trim()
  if (raw === 'NaN' || raw === '+Inf' || raw === '-Inf') return raw
  const value = Number(raw)
  return Number.isFinite(value) ? value : raw
}

/**
 * Pick the numbers worth showing at a glance. Counters and gauges are summed
 * over their label sets; ratios take the maximum, because a per-rank ratio is
 * meaningless when summed.
 */
function summariseMetrics(families) {
  const pick = (name, mode) => {
    const family = families.find((item) => item.name === name)
    if (!family) return null
    const numbers = family.samples
      .map((sample) => sample.value)
      .filter((value) => typeof value === 'number' && Number.isFinite(value))
    if (numbers.length === 0) return null
    if (mode === 'max') return Math.max(...numbers)
    if (mode === 'mean') return numbers.reduce((total, value) => total + value, 0) / numbers.length
    return numbers.reduce((total, value) => total + value, 0)
  }
  // A histogram has no plain sample; its mean is _sum / _count.
  const meanOf = (base) => {
    const sum = pick(`${base}_sum`, 'sum')
    const count = pick(`${base}_count`, 'sum')
    if (sum === null || count === null || count <= 0) return null
    return sum / count
  }

  return {
    summary: {
      throughput: pick('sglang:gen_throughput', 'sum'),
      token_usage: pick('sglang:token_usage', 'max'),
      running: pick('sglang:num_running_reqs', 'sum'),
      queued: pick('sglang:num_queue_reqs', 'sum'),
      cache_hit: pick('sglang:cache_hit_rate', 'mean'),
      used_tokens: pick('sglang:num_used_tokens', 'sum'),
      prompt_tokens: pick('sglang:prompt_tokens_total', 'sum'),
      generation_tokens: pick('sglang:generation_tokens_total', 'sum'),
      requests: pick('sglang:num_requests_total', 'sum'),
      retracted: pick('sglang:num_retracted_reqs', 'sum'),
      ttft_seconds: meanOf('sglang:time_to_first_token_seconds'),
      itl_seconds: meanOf('sglang:inter_token_latency_seconds'),
      e2e_seconds: meanOf('sglang:e2e_request_latency_seconds'),
    },
  }
}

/**
 * POST /api/npu-monitor/flush-cache — flush the radix cache of one SGLang
 * endpoint. Accepts `targets` as a comma-separated `ip:port` list so a
 * PD-disaggregated deployment can flush prefill and decode in one action;
 * each target is reported independently.
 */
async function flushCache(signal, targets, adminKey) {
  const list = String(targets || '')
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '')
  if (list.length === 0) {
    return { ok: false, code: 'E_INPUT', error: '请填写要清缓存的 IP:端口' }
  }
  const results = []
  for (const entry of list) {
    const parsed = splitTarget(entry)
    const result = await collectFlush(parsed.ip, parsed.port, signal, adminKey)
    results.push({ target: entry, ...result })
  }
  return { ok: true, results }
}

/** Split one `ip:port` (or bare ip) into its parts, applying the default port. */
function splitTarget(entry) {
  const text = String(entry || '').trim()
  const v6 = /^\[([^\]]+)\](?::(\d{1,5}))?$/.exec(text)
  if (v6) return { ip: sanitizeHost(v6[1]), port: normalizePort(v6[2]) }
  const colon = text.lastIndexOf(':')
  if (colon > 0 && !text.slice(0, colon).includes(':')) {
    return { ip: sanitizeHost(text.slice(0, colon)), port: normalizePort(text.slice(colon + 1)) }
  }
  return { ip: sanitizeHost(text), port: DEFAULT_SERVER_INFO_PORT }
}

function messageOf(error) {
  return error && error.message ? error.message : String(error)
}

function shortError(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400)
}

function maxOf(values) {
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  return numbers.length > 0 ? Math.max(...numbers) : null
}

function sumOf(values) {
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  return numbers.length > 0 ? numbers.reduce((total, value) => total + value, 0) : null
}

function jsonResponse(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  })
}

async function readJsonBody(request) {
  if (!request) return null
  if (typeof request.json === 'function') {
    try {
      const body = await request.json()
      return body && typeof body === 'object' ? body : null
    } catch {
      return null
    }
  }
  return new Promise((resolve) => {
    const chunks = []
    let total = 0
    request.on('data', (chunk) => {
      total += chunk.length
      if (total > 64 * 1024) {
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      if (chunks.length === 0) {
        resolve(null)
        return
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        resolve(body && typeof body === 'object' ? body : null)
      } catch {
        resolve(null)
      }
    })
    request.on('error', () => resolve(null))
  })
}

async function dispatchApiRequest(pathname, searchParams, method, signal, request) {
  if (pathname === FLUSH_ROUTE) {
    let targets = searchParams.get('targets')
    let adminKey = searchParams.get('admin_key')
    if (targets === null && method === 'POST') {
      const body = await readJsonBody(request)
      if (body) {
        if (targets === null && typeof body.targets === 'string') targets = body.targets
        if (adminKey === null && typeof body.admin_key === 'string') adminKey = body.admin_key
      }
    }
    return flushCache(signal, targets, adminKey)
  }
  if (pathname === SERVER_INFO_ROUTE) {
    return serverInfo(signal, searchParams.get('ip'), searchParams.get('port'), searchParams.get('admin_key'))
  }
  if (pathname === METRICS_ROUTE) {
    return metrics(signal, searchParams.get('ip'), searchParams.get('port'))
  }
  return snapshot(signal, searchParams.get('node'), parseNodeIds(searchParams.get('nodes')))
}

/** Fallback used only if this Harness build has no Connection Fetch registry. */
function nodeHandler(request, response) {
  const url = new URL(request.url, 'http://npu-monitor.local')
  const isFlush = request.method === 'POST' && url.pathname === FLUSH_ROUTE
  if (!isFlush && request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { allow: 'GET, HEAD' })
    response.end()
    return
  }
  const controller = new AbortController()
  request.on('close', () => controller.abort())
  dispatchApiRequest(url.pathname, url.searchParams, request.method, controller.signal, request)
    .then((body) => {
      if (response.writableEnded) return
      const payload = JSON.stringify(body)
      response.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'content-length': Buffer.byteLength(payload),
      })
      response.end(request.method === 'HEAD' ? undefined : payload)
    })
    .catch((error) => {
      if (response.writableEnded) return
      response.writeHead(500, { 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: false, error: messageOf(error) }))
    })
}

export function apply(ctx) {
  ctx.effect(() => () => {
    for (const entry of inflightCollect.values()) {
      entry.controller.abort()
    }
    inflightCollect.clear()
    for (const child of activeChildren) {
      killProcessTree(child)
    }
    activeChildren.clear()
  }, 'npu-monitor: cleanup active subprocesses')

  const registry = ctx.connection && ctx.connection.fetch

  if (registry && typeof registry.register === 'function') {
    const routes = [
      { path: ROUTE, methods: ['GET'], label: 'npu-monitor: /snapshot', errPrefix: '采集失败' },
      { path: SERVER_INFO_ROUTE, methods: ['GET'], label: 'npu-monitor: /server-info', errPrefix: '采集失败' },
      { path: FLUSH_ROUTE, methods: ['POST'], label: 'npu-monitor: /flush-cache', errPrefix: '清缓存失败' },
      { path: METRICS_ROUTE, methods: ['GET'], label: 'npu-monitor: /metrics', errPrefix: '采集失败' },
    ]
    for (const route of routes) {
      ctx.effect(() => registry.register({
        path: route.path,
        methods: route.methods,
        requestBody: 'buffered',
        fetch: async (request) => {
          try {
            const url = new URL(request.url, 'http://npu-monitor.local')
            return jsonResponse(await dispatchApiRequest(
              url.pathname,
              url.searchParams,
              request.method,
              request.signal,
              request,
            ))
          } catch (error) {
            return jsonResponse({ ok: false, error: `${route.errPrefix}：${messageOf(error)}` }, 500)
          }
        },
      }), route.label)
    }
    return
  }

  // Compatibility path for a composition without the Connection Fetch registry.
  ctx.webServer.register({ kind: 'exact', path: ROUTE, handler: nodeHandler })
  ctx.webServer.register({ kind: 'exact', path: SERVER_INFO_ROUTE, handler: nodeHandler })
  ctx.webServer.register({ kind: 'exact', path: FLUSH_ROUTE, handler: nodeHandler })
  ctx.webServer.register({ kind: 'exact', path: METRICS_ROUTE, handler: nodeHandler })
}
