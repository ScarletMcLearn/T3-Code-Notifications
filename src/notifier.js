// Watches T3 Code's local database (read-only) and raises Windows notifications.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const sounds = require('./sounds');

const ROOT = path.join(__dirname, '..');
const DATA = process.env.T3_USERDATA || path.join(os.homedir(), '.t3', 'userdata');
const CONFIG_FILE = path.join(ROOT, 'config.json');
const LOG_FILE = path.join(ROOT, 'logs', 'notifier.log');
const RECENT_MS = 10 * 60 * 1000;
const TITLES = { completion: 'Task completed', failure: 'Task failed', approval: 'Approval required', input: 'Input required' };

const DEFAULTS = {
  volume: 100,
  boost: 2,
  soundFiles: {},
  events: { completion: true, failure: true, approval: true, input: true },
  subagentCompletions: false,
  stickyRequests: true,
  reminders: { enabled: true, intervalSeconds: 60, max: 10 },
  pollMs: 1500,
};

function log(message) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
  try { if (fs.statSync(LOG_FILE).size > 1e6) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`); } catch {}
  fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${message}\n`);
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return fallback; }
}

let config, wavs, configStamp;
function loadConfig() {
  let stamp = 0;
  try { stamp = fs.statSync(CONFIG_FILE).mtimeMs; } catch {}
  if (config && stamp === configStamp) return;
  configStamp = stamp;
  const user = stamp ? readJson(CONFIG_FILE, null) : {};
  if (!user) { log('config.json is not valid JSON; keeping previous settings'); if (config) return; }
  config = { ...DEFAULTS, ...user, events: { ...DEFAULTS.events, ...user?.events }, reminders: { ...DEFAULTS.reminders, ...user?.reminders } };
  wavs = sounds.build(path.join(ROOT, 'cache'), config);
  log(`config loaded volume=${config.volume} boost=${config.boost}`);
}

let host;
function send(command) {
  if (!host) {
    host = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'host.ps1')], { windowsHide: true });
    host.stdout.on('data', (d) => log(`host ${String(d).trim()}`));
    host.stderr.on('data', (d) => log(`host stderr ${String(d).trim()}`));
    host.on('exit', (code) => { log(`host exited ${code}`); host = undefined; });
  }
  host.stdin.write(`${JSON.stringify(command)}\n`);
}

function t3Running() {
  const runtime = readJson(path.join(DATA, 'server-runtime.json'));
  if (!runtime?.pid) return false;
  try { process.kill(runtime.pid, 0); return true; } catch { return false; }
}

const tagFor = (id) => crypto.createHash('sha1').update(id).digest('hex').slice(0, 32);

function describe(db, threadId) {
  const thread = db.prepare('select project_id, title, payload_json from orchestration_v2_projection_threads where thread_id = ? and deleted_at is null and archived_at is null').get(threadId);
  if (!thread) return null;
  const payload = JSON.parse(thread.payload_json);
  const project = db.prepare('select title from projection_projects where project_id = ?').get(thread.project_id);
  return {
    title: thread.title,
    project: project?.title ?? 'Unknown project',
    instanceId: payload.providerInstanceId,
    isSubagent: payload.lineage?.relationshipToParent === 'subagent',
    rootThreadId: payload.lineage?.rootThreadId ?? threadId,
  };
}

function providerName(instanceId) {
  const settings = readJson(path.join(DATA, 'settings.json'), {});
  return settings.providerInstances?.[instanceId]?.displayName ?? instanceId ?? 'Unknown provider';
}

function notify(db, type, threadId, id, label, batch) {
  if (!config.events[type]) return;
  const info = describe(db, threadId);
  if (!info) return;
  if (info.isSubagent && !config.subagentCompletions && (type === 'completion' || type === 'failure')) return;
  const environment = fs.readFileSync(path.join(DATA, 'environment-id'), 'utf8').trim();
  const target = info.isSubagent ? info.rootThreadId : threadId;
  const request = type === 'approval' || type === 'input';
  // One sound per event type per poll: simultaneous events show separate banners but do not queue a chorus.
  const playSound = !batch.has(type);
  batch.add(type);
  send({
    tag: tagFor(id),
    toast: true,
    title: label ?? TITLES[type],
    thread: info.title,
    context: `${providerName(info.instanceId)} · ${info.project}`,
    link: `t3code://threads/${encodeURIComponent(environment)}/${encodeURIComponent(target)}`,
    sticky: request && config.stickyRequests,
    sound: playSound ? wavs[type] : null,
  });
  log(`notify ${type} thread=${threadId} id=${tagFor(id)}${label ? ' reminder' : ''}`);
}

const seenRuns = new Set();
const pending = new Map(); // requestId -> { last, count }
let baselined = false;

function poll() {
  loadConfig();
  if (!t3Running()) return;
  const db = new DatabaseSync(path.join(DATA, 'statev2.sqlite'), { readOnly: true, timeout: 2000 });
  try {
    const batch = new Set();
    const now = Date.now();

    for (const run of db.prepare("select run_id, thread_id, status, completed_at from orchestration_v2_projection_runs where status in ('completed','failed')").all()) {
      const key = `${run.run_id}:${run.status}`;
      if (seenRuns.has(key)) continue;
      seenRuns.add(key);
      if (!baselined) continue;
      if (run.completed_at && now - Date.parse(run.completed_at) > RECENT_MS) continue;
      notify(db, run.status === 'failed' ? 'failure' : 'completion', run.thread_id, key, null, batch);
    }

    const open = db.prepare("select runtime_request_id id, thread_id, kind from orchestration_v2_projection_runtime_requests where status = 'pending'").all();
    for (const request of open) {
      const type = request.kind === 'user_input' || request.kind === 'mcp-elicitation' ? 'input' : 'approval';
      const state = pending.get(request.id);
      if (!state) {
        pending.set(request.id, { last: now, count: 0 });
        notify(db, type, request.thread_id, request.id, null, batch);
      } else if (config.reminders.enabled && state.count < config.reminders.max && now - state.last >= Math.max(10, config.reminders.intervalSeconds) * 1000) {
        state.last = now;
        state.count += 1;
        notify(db, type, request.thread_id, request.id, `Reminder ${state.count}: ${TITLES[type]}`, batch);
      }
    }
    for (const id of pending.keys()) {
      if (open.some((r) => r.id === id)) continue;
      pending.delete(id);
      send({ op: 'remove', tag: tagFor(id) });
      log(`resolved id=${tagFor(id)}`);
    }
    baselined = true;
  } finally {
    db.close();
  }
}

function start() {
  let lastError;
  const tick = () => {
    try { poll(); lastError = undefined; } catch (error) {
      if (error.message !== lastError) log(`poll error ${error.message}`);
      lastError = error.message;
    }
    setTimeout(tick, config?.pollMs ?? DEFAULTS.pollMs);
  };
  log(`started pid=${process.pid}`);
  tick();
}

// A named pipe makes the watcher single-instance.
const lock = net.createServer();
lock.on('error', () => process.exit(0));

const USAGE = `Usage:
  node src/notifier.js test [completion|failure|approval|input|all] [--sound | --popup] [--volume 0-100] [--boost 1-4]
  node src/notifier.js volume [0-100] [--boost 1-4]`;

function fail(message) {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
}

// Splits CLI arguments into words and the --sound/--popup/--volume/--boost options.
function parseArgs(args) {
  const options = { words: [] };
  const number = (name, value, min, max) => {
    const n = Number(value);
    if (value === undefined || value === '' || !(n >= min && n <= max)) fail(`${name} must be ${min}-${max}`);
    return n;
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--sound' || args[i] === '--popup') options[args[i].slice(2)] = true;
    else if (args[i] === '--volume') options.volume = number('volume', args[++i], 0, 100);
    else if (args[i] === '--boost') options.boost = number('boost', args[++i], 1, 4);
    else if (args[i].startsWith('--')) fail(`Unknown option ${args[i]}`);
    else options.words.push(args[i]);
  }
  return options;
}

// Test without changing config.json or the running watcher.
function runTest(args) {
  const { words, sound, popup, volume, boost } = parseArgs(args);
  const wanted = words[0] ?? 'all';
  if (words.length > 1 || (wanted !== 'all' && !TITLES[wanted])) fail(`Unknown type ${words.join(' ')}`);
  if (sound && popup) fail('Use --sound or --popup, not both');
  loadConfig();
  const settings = { ...config, volume: volume ?? config.volume, boost: boost ?? config.boost };
  const files = sounds.build(path.join(ROOT, 'cache', 'test'), settings);
  for (const type of wanted === 'all' ? Object.keys(TITLES) : [wanted]) {
    send({ tag: `test-${type}`, toast: !sound, title: TITLES[type], thread: 'Notification test', context: 'Test provider · Test project', link: 't3code://app/', sticky: false, sound: popup ? null : files[type] });
  }
  console.log(`Testing ${wanted}: ${sound ? 'sound only' : popup ? 'popup only' : 'popup and sound'}, volume ${settings.volume}, boost ${settings.boost}`);
  host.stdin.end();
}

// Saves volume/boost to config.json; the running watcher reloads it by itself.
function setVolume(args) {
  const { words, volume, boost } = parseArgs(args);
  const [value] = words;
  const next = value === undefined ? volume : parseArgs(['--volume', value]).volume;
  const user = fs.existsSync(CONFIG_FILE) ? readJson(CONFIG_FILE, null) : {};
  if (!user) fail('config.json is not valid JSON; fix it first');
  if (next !== undefined || boost !== undefined) {
    if (next !== undefined) user.volume = next;
    if (boost !== undefined) user.boost = boost;
    fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(user, null, 2)}\n`);
  }
  console.log(`volume ${user.volume ?? DEFAULTS.volume}, boost ${user.boost ?? DEFAULTS.boost}`);
}

if (process.argv[2] === 'test') {
  runTest(process.argv.slice(3));
} else if (process.argv[2] === 'volume') {
  setVolume(process.argv.slice(3));
} else if (process.argv[2] !== undefined) {
  fail(`Unknown command ${process.argv[2]}`);
} else {
  lock.listen('\\\\.\\pipe\\t3code-notifier', start);
}
