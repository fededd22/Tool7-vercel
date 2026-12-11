# نشر ApkPatcher على Vercel (Node.js، بدون Docker)

## لماذا قسمان؟
Vercel لا يستطيع تشغيل المعالجة نفسها: لا يوجد Java/Python داخل الدوال، وحد الطلب 4.5MB،
وأقصى مدة تنفيذ بضع دقائق. لذلك:

| القسم | أين يعمل | ماذا يفعل |
|---|---|---|
| `public/` + `api/` | **Vercel** | الواجهة + `/api/config` (Node.js) |
| `worker/` | جهاز/سيرفر فيه Python 3.13 و Java | يستقبل الملف ويشغّل الأداة (Node.js) |

المتصفح يرفع الملف مباشرة إلى الـ worker (ولا يمر عبر Vercel).

## 1) الواجهة على Vercel
1. ارفع المجلد إلى GitHub ثم Import في vercel.com (Framework: Other، بدون أي أوامر بناء).
2. أضف متغير البيئة `WORKER_URL` = عنوان الـ worker (https، بدون `/` في النهاية).
3. Deploy.

## 2) الـ worker (Node.js)
```bash
npm run setup     # ينشئ .venv، يثبّت الأداة، وينزّل APKTool/APKEditor/ApkSig
npm start         # المنفذ 8000
```
المتطلبات: Node 20+، Python 3.13+، Java 17+ (و radare2 لخيار Flutter فقط).
اضبط `ALLOWED_ORIGIN` على رابط موقعك في Vercel. استخدم HTTPS (وإلا يحجبه المتصفح من صفحة https).

متغيرات الـ worker: `PORT`, `ALLOWED_ORIGIN`, `MAX_JOBS`, `JOB_TIMEOUT`, `MAX_UPLOAD_MB`, `JOB_TTL`, `DATA_DIR`.

> تنبيه: الـ worker بلا تسجيل دخول، فلا تتركه مفتوحاً للعامة دون حماية.
