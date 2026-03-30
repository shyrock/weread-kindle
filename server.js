/**
 * WeRead Kindle Proxy Server
 * ---
 * Fetches data from i.weread.qq.com and renders Kindle-friendly HTML pages.
 *
 * Usage:
 *   node server.js          (default port 3000)
 *   PORT=8080 node server.js
 */
const express = require('express');
const app = express();

// Parse form bodies
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// Routes
app.use('/settings', require('./routes/settings'));
app.use('/book',     require('./routes/reader'));
app.use('/',         require('./routes/shelf'));

// Catch-all error handler
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).send(`<pre>服务器错误: ${err.message}</pre>`);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`WeRead Kindle Proxy running at http://localhost:${PORT}`);
  console.log(`Kindle 浏览器请访问: http://<本机IP>:${PORT}`);
});
