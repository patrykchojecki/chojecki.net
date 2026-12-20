import { defineConfig } from '@playwright/test';

const port = 4175;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: '.',
  outputDir: '../../tmp/browser-results',
  use: { baseURL, colorScheme: 'light' },
  projects: [
    { name: 'chromium', use: { browserName: 'chromium' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: {
    command: `python3 serve.py ${port}`,
    url: baseURL,
    stderr: 'ignore',
  },
});
