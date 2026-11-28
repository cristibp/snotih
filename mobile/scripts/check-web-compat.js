const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const directory = path.resolve(process.argv[2] || 'dist');
function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? files(file) : [file];
  });
}
if (!fs.existsSync(path.join(directory, 'index.html'))) {
  throw new Error('No exported web build. Run npm run build:web first.');
}
let count = 0;
function check(source, filename) {
  try {
    acorn.parse(source, { ecmaVersion: 5, sourceType: 'script' });
    count++;
  } catch (error) {
    throw new Error(`${filename} contains syntax an ES5 browser cannot parse: ${error.message}`);
  }
}
for (const file of files(directory)) {
  if (file.endsWith('.js')) check(fs.readFileSync(file, 'utf8'), file);
  if (file.endsWith('.html')) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (!/\bsrc\s*=|\btype\s*=\s*["']application\//i.test(match[1])) check(match[2], file + ' inline script');
    }
  }
}
const html = fs.readFileSync(path.join(directory, 'index.html'), 'utf8');
if (!fs.existsSync(path.join(directory, 'compat-polyfills.js'))) {
  throw new Error('The exported standalone polyfill file is missing.');
}
if (/<script\b[^>]*\btype\s*=\s*["']module["']/i.test(html)) {
  throw new Error('Legacy browsers need classic scripts, not module-only entry points.');
}
if (html.indexOf('compat-polyfills.js') < 0 || html.indexOf('compat-polyfills.js') > html.indexOf('/_expo/')) {
  throw new Error('The compatibility script must load before the Expo bundle.');
}
if (/\b(?:async|defer)\b[^>]*compat-polyfills|compat-polyfills[^>]*\b(?:async|defer)\b/.test(html)) {
  throw new Error('The compatibility script must load synchronously.');
}
console.log(`Compatibility check passed: ${count} exported/inline scripts parse as ES5; polyfills load first.`);
