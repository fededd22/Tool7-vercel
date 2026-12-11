'use strict';
// تثبيت محرك ApkPatcher (بايثون + جافا) بدون Docker. الاستخدام: npm run setup
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const tools = path.join(root, 'tools');
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { stdio: 'inherit', cwd: root, ...opts });
const has = (cmd, args = ['--version']) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const py = ['python3', 'python'].find((c) => has(c));

if (!py) { console.error('✘ Python 3.13+ غير مثبّت'); process.exit(1); }
if (!has('java', ['-version'])) { console.error('✘ Java (JRE 17+) غير مثبّت'); process.exit(1); }
const ver = spawnSync(py, ['-c', 'import sys;print("%d.%d"%sys.version_info[:2])']).stdout.toString().trim();
if (parseFloat(ver) < 3.13) console.warn(`⚠ إصدار بايثون ${ver}، والأداة تتطلب 3.13 أو أحدث`);

// بديل أوامر Termux التي تستدعيها الأداة على أنظمة posix
const bin = path.join(__dirname, 'bin');
fs.mkdirSync(bin, { recursive: true });
const stub = `#!/bin/sh
if [ "$(basename "$0")" = "pkg" ] && [ "$1" = "list-installed" ]; then
  for t in java aapt2 radare2 r2; do command -v "$t" >/dev/null 2>&1 && echo "$t"; done
fi
exit 0
`;
for (const n of ['pkg', 'termux-wake-lock', 'termux-wake-unlock']) {
  const f = path.join(bin, n);
  fs.writeFileSync(f, stub, { mode: 0o755 });
}

fs.mkdirSync(tools, { recursive: true });
console.log('→ تثبيت حزمة ApkPatcher…');
const venv = path.join(root, '.venv');
if (run(py, ['-m', 'venv', venv]).status !== 0) process.exit(1);
const vpy = path.join(venv, process.platform === 'win32' ? 'Scripts' : 'bin', 'python');
if (run(vpy, ['-m', 'pip', 'install', '--no-cache-dir', '.']).status !== 0) process.exit(1);

console.log('→ تنزيل أدوات الجافا (APKTool / APKEditor / ApkSig)…');
const env = { ...process.env, APKPATCHER_TOOLS_DIR: tools, APKPATCHER_DESKTOP_APKTOOL: '1', APKPATCHER_NO_UPDATE: '1' };
const dl = 'from ApkPatcher.Utils.Files_Check import FileCheck; f=FileCheck(); f.Set_Path(); f.isEmulator(); f.F_D(); f.F_D_A()';
if (run(vpy, ['-c', dl], { env }).status !== 0) process.exit(1);
for (const j of ['APKEditor.jar', 'APKTool.jar', 'ApkSig.jar']) {
  const f = path.join(tools, j);
  if (!fs.existsSync(f) || fs.statSync(f).size === 0) { console.error('✘ ملف مفقود أو فارغ: ' + j); process.exit(1); }
}
if (!has('radare2', ['-v'])) console.warn('⚠ radare2 غير مثبّت: مطلوب فقط لخيار Flutter');

// اجعل `npm start` يجد الأمر ApkPatcher داخل البيئة الافتراضية
fs.writeFileSync(path.join(__dirname, '.cmd'), path.join(venv, process.platform === 'win32' ? 'Scripts' : 'bin', 'ApkPatcher'));
console.log('✔ اكتمل التثبيت. شغّل: npm start');
