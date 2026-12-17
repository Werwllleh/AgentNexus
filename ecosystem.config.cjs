const path = require('node:path');

module.exports = {
  apps: [
    {
      name: process.env.PM2_APP_NAME || 'gemini-hub',
      script: 'server/src/index.js',
      cwd: __dirname,
      env: {
        NODE_ENV: 'production',
        PORT: Number(process.env.PORT || 3050),
        APPS_DIR: process.env.APPS_DIR || path.resolve(__dirname, '..')
      }
    }
  ]
};
