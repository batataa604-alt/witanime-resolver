const express = require('express');
const { chromium } = require('playwright');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE = process.env.WITANIME_BASE_URL || 'https://witanime.you';

app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.get('/', (req, res) => {
  res.json({ status: 'ok', service: 'witanime-resolver' });
});

app.get('/search', async (req, res) => {
  const q = req.query.q;
  if (!q) return res.status(400).json({ error: 'missing q' });
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      locale: 'ar-SA'
    });
    const page = await context.newPage();
    await page.goto(`${BASE}/?s=${encodeURIComponent(q)}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3000);
    const results = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('.anime-card, .episodes-card, article, .anime-list-content li').forEach(el => {
        const a = el.querySelector('a[href*="/anime/"]');
        const title = el.querySelector('h3, h2, .title, .anime-card-title')?.textContent?.trim();
        if (a && title) {
          const href = a.getAttribute('href') || '';
          const m = href.match(/\/anime\/([^\/]+)/);
          if (m) out.push({ slug: m[1], title });
        }
      });
      return out;
    });
    await browser.close();
    res.json({ results });
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    res.status(500).json({ error: err.message });
  }
});

app.get('/resolve', async (req, res) => {
  const id = req.query.id;
  if (!id) return res.status(400).json({ error: 'missing id parameter' });

  const [slug, ep] = String(id).split('|');
  if (!slug || !ep) {
    return res.status(400).json({ error: 'id must be in format slug|episode' });
  }

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage']
    });

    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      locale: 'ar-SA',
      viewport: { width: 1280, height: 720 }
    });

    const page = await context.newPage();
    const sources = [];

    page.on('response', (response) => {
      const url = response.url();
      const ct = (response.headers()['content-type'] || '').toLowerCase();
      if (
        url.includes('.m3u8') ||
        url.includes('.mp4') ||
        ct.includes('mpegurl') ||
        ct.includes('video/mp4')
      ) {
        if (!sources.find(s => s.url === url)) {
          sources.push({
            url,
            type: url.includes('.m3u8') || ct.includes('mpegurl') ? 'hls' : 'mp4',
            quality: 'auto'
          });
        }
      }
    });

    const episodeUrl = `${BASE}/episode/${encodeURIComponent(slug)}-${ep}/`;
    await page.goto(episodeUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);

    try {
      const serverBtn = await page.$('.server-card, .watch-btn, a[href*="watch"], .episode-server');
      if (serverBtn) {
        await serverBtn.click();
        await page.waitForTimeout(4000);
      }
    } catch (e) {}

    await page.waitForTimeout(5000);
    await browser.close();

    if (!sources.length) {
      return res.status(404).json({ error: 'no video source found', slug, ep });
    }

    res.json({ slug, ep: Number(ep), sources });
  } catch (err) {
    if (browser) await browser.close().catch(() => {});
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Resolver running on port ${PORT}`);
});
