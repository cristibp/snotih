const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests/browser',
  fullyParallel: true,
  timeout: 30000,
  use: { baseURL: 'http://127.0.0.1:4173', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium', viewport: { width: 1024, height: 768 } } },
    { name: 'webkit', use: { browserName: 'webkit', viewport: { width: 768, height: 1024 } } },
  ],
  webServer: { command: 'node scripts/serve-web.js', url: 'http://127.0.0.1:4173', reuseExistingServer: !process.env.CI },
});
