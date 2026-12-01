/**
 * Puppeteer CDP connection example for OpenBrowserGrid.
 * Requires: npm install puppeteer-core
 * Run: node examples/puppeteer-demo.mjs
 */

import console from 'node:console';
import process from 'node:process';

const endpoint = process.env.BROWSERGRID_WS || 'ws://localhost:3000/connect';

async function main() {
  const { default: puppeteer } = await import('puppeteer-core');
  const browser = await puppeteer.connect({ browserWSEndpoint: endpoint });

  const page = await browser.newPage();
  await page.goto('https://example.com', { waitUntil: 'domcontentloaded' });
  console.log('Title:', await page.title());

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
