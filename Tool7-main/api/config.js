// Vercel Node.js Function: يمرّر عنوان الـ worker للواجهة
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({ workerUrl: (process.env.WORKER_URL || '').replace(/\/+$/, '') });
};
