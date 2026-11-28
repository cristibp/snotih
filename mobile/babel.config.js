module.exports = function (api) {
  const isWeb = api.caller((caller) => caller && caller.platform === 'web');
  return {
    // Match Expo's class-field transforms without assuming every iterable is an
    // Array. That assumption breaks Set spreads in React Native Web's emitter.
    plugins: isWeb ? [['@babel/plugin-transform-class-properties', { loose: true }]] : [],
    overrides: isWeb ? [{
      exclude: /node_modules[\\/](metro-runtime[\\/]src[\\/]polyfills|@react-native[\\/]js-polyfills)[\\/]/,
      // These scripts execute before Metro's module system exists. Inline any
      // Babel helpers here; a generated require('@babel/runtime/...') cannot run.
      plugins: [['@babel/plugin-transform-runtime', { helpers: true, regenerator: false }]],
    }] : [],
    presets: [
      ...(isWeb ? [['@babel/preset-env', {
        targets: require('./scripts/web-targets'),
        // Also cover Metro's bootstrap and dependencies, not just application TSX.
        forceAllTransforms: true,
        modules: false,
        useBuiltIns: false,
      }]] : []),
      // Own the web runtime plugin above so bootstrap scripts can opt out.
      ['babel-preset-expo', { web: { enableBabelRuntime: false } }],
    ],
  };
};
