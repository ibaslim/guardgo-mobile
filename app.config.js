/**
 * Adjusts app.json per build.
 *
 * GUARDGO_PRODUCTION=1 marks a build for real users (`npm run release-build`, the EAS production
 * profile). Such a build:
 *   - blocks plain http:// on Android (usesCleartextTraffic false), so logins and tokens can't
 *     travel unencrypted;
 *   - fails unless EXPO_PUBLIC_API_URL is an https:// address.
 *
 * Every other build (dev, `npm run test-build`) keeps http:// allowed, to reach a server on the
 * local network.
 */
const isProduction = process.env.GUARDGO_PRODUCTION === '1';

function assertHttpsApiUrl() {
  const url = (process.env.EXPO_PUBLIC_API_URL ?? '').trim();
  if (!/^https:\/\/[^\s/]+/i.test(url)) {
    throw new Error(
      `Production builds need an https:// API server, but EXPO_PUBLIC_API_URL is "${url || '(not set)'}". ` +
        'Set it to the production https:// address in .env (or the EAS environment) and build again.'
    );
  }
}

module.exports = ({ config }) => {
  if (isProduction) assertHttpsApiUrl();

  const plugins = (config.plugins ?? []).map((plugin) => {
    if (!Array.isArray(plugin) || plugin[0] !== 'expo-build-properties') return plugin;
    const [name, props = {}] = plugin;
    return [name, { ...props, android: { ...props.android, usesCleartextTraffic: !isProduction } }];
  });

  return { ...config, plugins };
};
