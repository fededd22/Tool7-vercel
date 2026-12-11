'use strict';
// خادم Node.js (بدون أي مكتبات خارجية) يحل محل Flask ويشغّل أداة ApkPatcher.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { pipeline } = require('stream');

const PORT = +process.env.PORT || 8000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'jobs');
const MAX_JOBS = +process.env.MAX_JOBS || 1;
const JOB_TIMEOUT = (+process.env.JOB_TIMEOUT || 1800) * 1000;
const JOB_TTL = (+process.env.JOB_TTL || 300) * 1000;
const MAX_UPLOAD = (+process.env.MAX_UPLOAD_MB || 2048) * 1024 * 1024;
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const LOG_LIMIT = 4000;
let CMD = process.env.APKPATCHER_CMD || 'ApkPatcher';
try { if (!process.env.APKPATCHER_CMD) CMD = fs.readFileSync(path.join(__dirname, '.cmd'), 'utf8').trim() || CMD; } catch {}

const ALLOWED_EXT = ['.apk', '.apks', '.apkm', '.xapk'];
const CERT_EXT = ['.pem', '.crt', '.cer', '.cert', '.der'];
const MODE_FLAGS = { default: [], ads: ['-rmads'], info: ['-r'] };
const ADDON_FLAGS = { flutter: '-f', pairip: '-p', no_screenshot_block: '-rmss', no_usb_check: '-rmusb', spoof_pkg: '-pkg' };
const GLOBAL_FLAGS = { apkeditor: '-a', unsigned: '-u', emulator: '-e', by_moon: '-moon' };
const ANSI_RE = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07/g;

fs.mkdirSync(DATA_DIR, { recursive: true });
const jobs = new Map();
const queue = [];
let running = 0;

const safeName = (n) => {
  n = path.basename(String(n || '').replace(/\\/g, '/')).replace(/[\x00-\x1f\x7f/\\]/g, '').trim().replace(/^\.+|\.+$/g, '');
  const ext = path.extname(n);
  const stem = n.slice(0, n.length - ext.length);
  return stem ? stem + ext.toLowerCase() : '';
};
const rm = (d) => fs.rm(d, { recursive: true, force: true }, () => {});

function send(res, code, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object';
  res.writeHead(code, { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
const readJson = (req) => new Promise((ok, no) => {
  let s = '';
  req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy(); });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { no(e); } });
  req.on('error', no);
});

function saveStream(req, dest, res) {
  let size = 0, aborted = false;
  req.on('data', (c) => {
    size += c.length;
    if (size > MAX_UPLOAD && !aborted) { aborted = true; req.destroy(); fs.rm(dest, { force: true }, () => {}); }
  });
  pipeline(req, fs.createWriteStream(dest), (err) => {
    if (err || aborted) return res.headersSent || send(res, 413, { error: 'تعذر حفظ الملف أو تجاوز الحد الأقصى للحجم.' });
    send(res, 200, { ok: true, size });
  });
}

function startNext() {
  while (running < MAX_JOBS && queue.length) {
    const job = jobs.get(queue.shift());
    if (job) { running++; runJob(job).finally(() => { running--; startNext(); }); }
  }
}

function runJob(job) {
  return new Promise((done) => {
    const home = path.join(job.dir, 'home');
    fs.mkdirSync(home, { recursive: true });
    job.status = 'running';
    const env = {
      ...process.env, HOME: home, TERM: 'xterm', PYTHONUNBUFFERED: '1', COLUMNS: '100',
      PATH: path.join(__dirname, 'bin') + path.delimiter + (process.env.PATH || ''),
      APKPATCHER_TOOLS_DIR: process.env.APKPATCHER_TOOLS_DIR || path.join(__dirname, '..', 'tools'),
      APKPATCHER_DESKTOP_APKTOOL: '1', APKPATCHER_NO_UPDATE: '1',
    };
    let proc;
    try { proc = spawn(CMD, job.args, { cwd: job.dir, env, stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (e) { job.log.push('تعذر تشغيل الأداة: ' + e.message); job.status = 'error'; job.finished = Date.now(); return done(); }

    let timedOut = false;
    const killer = setTimeout(() => { timedOut = true; proc.kill('SIGKILL'); }, JOB_TIMEOUT);
    const push = (chunk) => {
      for (let line of chunk.toString('utf8').replace(ANSI_RE, '').split('\n')) {
        line = line.replace(/\r+$/, '');
        if (line.includes('\r')) line = line.split('\r').pop();
        if (!line.trim()) continue;
        job.log.push(line);
        if (job.log.length > LOG_LIMIT) { job.log.splice(0, LOG_LIMIT / 4); job.logBase += LOG_LIMIT / 4; }
      }
    };
    proc.stdout.on('data', push);
    proc.stderr.on('data', push);
    proc.on('error', (e) => job.log.push(e.code === 'ENOENT'
      ? `تعذر العثور على الأمر ${CMD}. شغّل: npm run setup` : 'خطأ: ' + e.message));
    proc.on('close', () => {
      clearTimeout(killer);
      const out = fs.readdirSync(job.dir).filter((f) => f.endsWith('_Patched.apk')).sort()[0];
      if (out) { job.output = out; job.status = 'done'; }
      else { if (timedOut) job.log.push(`انتهت المهلة (${JOB_TIMEOUT / 1000} ثانية) وتم إيقاف المعالجة.`); job.status = 'error'; }
      job.finished = Date.now();
      rm(home);
      done();
    });
  });
}

setInterval(() => {
  const now = Date.now();
  for (const [id, j] of jobs) if (j.finished && now - j.finished > JOB_TTL) { rm(j.dir); jobs.delete(id); }
}, (+process.env.CLEANUP_INTERVAL || 20) * 1000).unref();

async function handle(req, res) {
  res.setHeader('Access-Control-Allow-Origin', ORIGIN);
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return send(res, 204, '');

  const u = new URL(req.url, 'http://x');
  const p = u.pathname.replace(/\/+$/, '') || '/';
  if (p === '/healthz') return send(res, 200, 'ok');

  if (req.method === 'POST' && p === '/api/jobs') {
    let b; try { b = await readJson(req); } catch { return send(res, 400, { error: 'طلب غير صالح.' }); }
    const name = safeName(b.name);
    if (!ALLOWED_EXT.includes(path.extname(name))) return send(res, 400, { error: 'الصيغ المدعومة: ' + ALLOWED_EXT.join(' ') });
    const mode = b.mode || 'default';
    if (!(mode in MODE_FLAGS)) return send(res, 400, { error: 'وضع غير صالح.' });
    let certName = '';
    if (b.certName) {
      certName = safeName(b.certName);
      if (mode !== 'default' || !CERT_EXT.includes(path.extname(certName))) return send(res, 400, { error: 'صيغة الشهادة المدعومة: ' + CERT_EXT.join(' ') });
    }
    const id = crypto.randomBytes(6).toString('hex');
    const dir = path.join(DATA_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    const flags = [...MODE_FLAGS[mode]];
    if (mode === 'default') for (const [k, f] of Object.entries(ADDON_FLAGS)) if (b[k]) flags.push(f);
    if (certName) flags.push('-c', path.join(dir, 'cert_' + certName));
    for (const [k, f] of Object.entries(GLOBAL_FLAGS)) if (b[k]) flags.push(f);
    jobs.set(id, { id, dir, name, certName, args: ['-i', path.join(dir, name), ...flags],
      status: 'uploading', log: [], logBase: 0, output: null, created: Date.now() });
    return send(res, 201, { id });
  }

  const m = p.match(/^\/api\/jobs\/([0-9a-f]+)(?:\/(apk|cert|start|download))?$/);
  if (!m) return send(res, 404, { error: 'غير موجود.' });
  const job = jobs.get(m[1]);
  if (!job) return send(res, 404, { error: 'المهمة غير موجودة.' });

  if (req.method === 'PUT' && m[2] === 'apk' && job.status === 'uploading') return saveStream(req, path.join(job.dir, job.name), res);
  if (req.method === 'PUT' && m[2] === 'cert' && job.certName && job.status === 'uploading') return saveStream(req, path.join(job.dir, 'cert_' + job.certName), res);
  if (req.method === 'POST' && m[2] === 'start' && job.status === 'uploading') {
    if (!fs.existsSync(path.join(job.dir, job.name))) return send(res, 400, { error: 'لم يتم رفع الملف.' });
    job.status = 'queued'; queue.push(job.id); startNext();
    return send(res, 202, { ok: true });
  }
  if (req.method === 'GET' && !m[2]) {
    const since = Math.max(+u.searchParams.get('since') || 0, job.logBase);
    const lines = job.log.slice(since - job.logBase);
    return send(res, 200, { status: job.status, name: job.name, output: job.output, lines, next: since + lines.length });
  }
  if (req.method === 'GET' && m[2] === 'download') {
    if (job.status !== 'done' || !job.output) return send(res, 404, { error: 'غير جاهز.' });
    const file = path.join(job.dir, job.output);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': fs.statSync(file).size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(job.output)}`,
    });
    res.on('close', () => { jobs.delete(job.id); rm(job.dir); });   // حذف بعد اكتمال الإرسال
    return fs.createReadStream(file).pipe(res);
  }
  if (req.method === 'DELETE' && !m[2]) { jobs.delete(job.id); rm(job.dir); return send(res, 204, ''); }
  return send(res, 405, { error: 'طريقة غير مسموحة.' });
}

http.createServer((req, res) => handle(req, res).catch((e) => res.headersSent || send(res, 500, { error: e.message })))
  .listen(PORT, () => console.log(`ApkPatcher worker يعمل على المنفذ ${PORT}`));
