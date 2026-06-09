// server.js — exit1.dev downtime image renderer (production)
//
//   POST /render   header: X-Render-Key: <secret>   body: { "business": "GitHub", "time": "14:32 UTC" }
//   -> renders the card, saves it, returns { "url": "<public-png-url>" }
//
//   GET  /renders/<id>.png   serves a rendered image (the URL Make/Instagram fetch)
//   GET  /health             returns "ok"
//
// Config via environment variables (see ecosystem.config.js):
//   PORT        port to listen on            (default 3000)
//   BASE_URL    public address of this server (default http://localhost:PORT)
//   RENDER_KEY  shared secret; if set, /render requires the X-Render-Key header
//   MAX_AGE_H   delete rendered PNGs older than this many hours (default 24)

const express   = require('express');
const puppeteer = require('puppeteer');
const fs        = require('fs');
const path      = require('path');
const crypto    = require('crypto');

const PORT       = process.env.PORT || 3000;
const BASE_URL   = process.env.BASE_URL || `http://localhost:${PORT}`;
const RENDER_KEY = process.env.RENDER_KEY || '';
const MAX_AGE_MS = (Number(process.env.MAX_AGE_H) || 24) * 60 * 60 * 1000;

const RENDER_DIR = path.join(__dirname, 'public', 'renders');
fs.mkdirSync(RENDER_DIR, { recursive: true });

const TEMPLATE = fs.readFileSync(path.join(__dirname, 'template.html'), 'utf8');
function fill(t, v) {
  return t.replace(/\{\{(\w+)\}\}/g, (_, k) => (k in v ? String(v[k]) : `{{${k}}}`));
}

// Warm browser with auto-recovery — a failed/closed browser is relaunched on the
// next request instead of being cached forever (the bug that bit us in testing).
let browser;
async function getBrowser() {
  if (browser && browser.connected) return browser;
  browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  return browser;
}

// Delete rendered PNGs older than MAX_AGE so the disk doesn't fill over time.
function cleanup() {
  const now = Date.now();
  for (const f of fs.readdirSync(RENDER_DIR)) {
    const p = path.join(RENDER_DIR, f);
    try { if (now - fs.statSync(p).mtimeMs > MAX_AGE_MS) fs.unlinkSync(p); } catch {}
  }
}
setInterval(cleanup, 60 * 60 * 1000); // hourly
cleanup();

const app = express();
app.use(express.json());
app.use('/renders', express.static(RENDER_DIR));

// Shared-secret gate. If RENDER_KEY is set, /render requires a matching header.
app.use('/render', (req, res, next) => {
  if (RENDER_KEY && req.get('X-Render-Key') !== RENDER_KEY) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  next();
});

app.post('/render', async (req, res) => {
  let page;
  try {
    const business = String(req.body.business || '').trim() || 'Unknown service';
    const time     = String(req.body.time || '').trim();
    const html = fill(TEMPLATE, { business, time });

    page = await (await getBrowser()).newPage();
    await page.setViewport({ width: 1080, height: 1350, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'networkidle0' });
    await page.evaluate(async () => { await document.fonts.ready; });

    const el = await page.$('.IgDowntimePost');
    const id = crypto.randomUUID();
    await el.screenshot({ path: path.join(RENDER_DIR, `${id}.png`) });

    res.json({ url: `${BASE_URL}/renders/${id}.png`, business, time });
  } catch (err) {
    console.error('[render] error:', err);
    res.status(500).json({ error: String(err.message || err) });
  } finally {
    if (page) await page.close().catch(() => {});
  }
});

app.get('/health', (_req, res) => res.send('ok'));

app.listen(PORT, () => {
  console.log(`renderer listening on ${BASE_URL}`);
  if (!RENDER_KEY) console.warn('[warn] RENDER_KEY not set — /render is open to anyone who can reach it');
});
