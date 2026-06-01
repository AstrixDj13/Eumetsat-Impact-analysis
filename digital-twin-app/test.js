import { chromium } from 'playwright';

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  
  page.on('console', msg => console.log('BROWSER CONSOLE:', msg.type(), msg.text()));
  page.on('pageerror', err => console.log('BROWSER ERROR:', err.message));

  console.log("Navigating to localhost:5174...");
  await page.goto('http://localhost:5174/', { waitUntil: 'networkidle' });
  
  // Wait a bit to ensure map loads and scripts execute
  await page.waitForTimeout(3000);
  
  await browser.close();
})();
