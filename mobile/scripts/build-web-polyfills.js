const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const babel = require('@babel/core');

function buildWebPolyfills() {
  const root = path.resolve(__dirname, '..');
  const result = esbuild.buildSync({
    entryPoints: [path.join(root, 'src/compat/polyfills.web.js')],
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    target: 'es2015',
    define: { 'process.env.NODE_ENV': '"production"' },
  });
  const { code } = babel.transformSync(result.outputFiles[0].text, {
    babelrc: false,
    configFile: false,
    presets: [['@babel/preset-env', {
      targets: require('./web-targets'),
      forceAllTransforms: true,
      modules: false,
      useBuiltIns: false,
    }]],
    comments: false,
    compact: true,
  });
  const minified = esbuild.transformSync(code, { minify: true, target: 'es5', legalComments: 'inline' }).code;
  const destination = path.join(root, 'public/compat-polyfills.js');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  // Avoid touching the file on every Metro config load if nothing changed.
  if (!fs.existsSync(destination) || fs.readFileSync(destination, 'utf8') !== minified) {
    fs.writeFileSync(destination, minified);
  }
}

module.exports = buildWebPolyfills;
if (require.main === module) buildWebPolyfills();
