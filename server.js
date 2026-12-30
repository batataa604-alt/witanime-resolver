const express = require('express');
const { chromium } = require('playwright');

const app = express();
const PORT = process.env.PORT || 3000;
const BASE = process.env.WITANIME_BASE_URL || 'https://www.witanime.net';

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

async function launchBrowser() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-blink-features=AutomationControlled'
    ]
  });
  const context = await browser.newContext({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    locale: 'ar-SA',
    viewport: { width: 1280, height: 720 },
    extraHTTPHeaders: {
      'accept-language': 'ar-SA,ar;q=0.9,en-US;q=0.8,en;q=0.7',
      'sec-ch-ua': '"Chromium";v="122", "Not(A:Brand";v="24", "Google Chrome";v="122"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"Windows"'
    }
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  return { browser, context, page };
}

app.get('/search', async (req, res) => {
  const q = req.query.q;
  if (!q) return res.status(400).json({ error: 'missing q' });
  let browser;
  try {
    const b = await launchBrowser();
    browser = b.browser;
    const page = b.page;

    await page.goto(`${BASE}/search?q=${encodeURIComponent(q)}`, {
      waitUntil: 'networkidle',
      timeout: 60000
    }).catch(() => {});
    await page.waitForTimeout(4000);

    const results = await page.evaluate(() => {
      const out = [];
      const seen = new Set();
      document.querySelectorAll('a').forEach(a => {
        const href = a.getAttribute('href') || '';
        const m = href.match(/\/(?:anime|watch|series)\/([^\/\?#]+)/);
        if (m) {
          const slug = m[1];
          if (!seen.has(slug)) {
            const title = (a.textContent || '').trim().replace(/\s+/g, ' ') || slug;
            seen.add(slug);
            out.push({ slug, title: title.slice(0, 100) });
          }
        }
      });
      return out.slice(0, 20);
    });

    if (!results.length) {
      const title = await page.title().catch(() => '');
      const url = page.url();
      const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 500)).catch(() => '');
      await browser.close();
      return res.json({ results: [], debug: { title, url, bodyPreview: bodyText } });
    }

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
    const b = await launchBrowser();
    browser = b.browser;
    const page = b.page;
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
    await page.goto(episodeUrl, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(3000);

    const selectors = [
      '.server-card',
      '.watch-btn',
      'a[href*="watch"]',
      '.episode-server',
      'button:has-text("مشاهدة")',
      'button:has-text("Watch")',
      '[data-server]',
      '.server'
    ];
    for (const sel of selectors) {
      try {
        const el = await page.$(sel);
        if (el) {
          await el.click({ timeout: 5000 });
          await page.waitForTimeout(5000);
          break;
        }
      } catch (e) {}
    }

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
