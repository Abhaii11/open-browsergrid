/**
 * Stagehand / BrowserGridClient example for OpenBrowserGrid.
 * Requires: npm install @browserbasehq/stagehand
 * Run: npx tsx examples/stagehand-demo.ts
 */

import { BrowserGridClient } from '../packages/client/src/index.js';

const baseUrl = process.env.BROWSERGRID_URL || 'http://localhost:3000';

async function main() {
  const grid = new BrowserGridClient(baseUrl);
  const session = await grid.createSession({
    metadata: { framework: 'stagehand' },
    stealth: { preset: 'macos' },
  });

  console.log('Created OpenBrowserGrid session:', session.id);
  console.log('CDP WebSocket endpoint:', session.wsEndpoint);

  try {
    // Pass `session.wsEndpoint` as `localBrowserLaunchOptions.cdpUrl` in Stagehand:
    // const stagehand = new Stagehand({
    //   env: 'LOCAL',
    //   localBrowserLaunchOptions: { cdpUrl: session.wsEndpoint },
    // });
    const summary = await grid.waitForReady(session.id);
    console.log('Session ready:', summary.status);
  } finally {
    await grid.closeSession(session.id);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
