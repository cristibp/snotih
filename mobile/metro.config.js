const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

try {
  require('./scripts/update-build-info');
} catch (e) {
  console.warn('Could not auto-update build info in metro.config.js:', e.message);
}

const config = getDefaultConfig(__dirname);

// Metro itself uses Map before application modules can install polyfills. Build
// a standalone, ES5 script loaded synchronously by public/index.html first.
require('./scripts/build-web-polyfills')();

config.transformer.minifierConfig = {
  ...config.transformer.minifierConfig,
  ecma: 5,
  output: { ...config.transformer.minifierConfig?.output, ecma: 5 },
};

module.exports = config;
