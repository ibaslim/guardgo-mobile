/**
 * Builds a release APK for Android.
 *
 *   npm run test-build      arm64-v8a only, signed with the debug key -> builds/test/release.apk
 *   npm run release-build   all ABIs, minified, signed with the upload key -> builds/production/release.apk
 *
 * The production build fails if the upload key is not configured (see plugins/with-release-signing.js).
 * Add --debug-key to sign it with the debug key instead (for testing only: Play rejects it, and an
 * app installed from it can only be updated by an APK signed with the same debug key)
 *   -> builds/production/release-debug-signed.apk
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { findJavaHome } = require('./java-home');

const MODES = {
  test: {
    gradleArgs: ['-PreactNativeArchitectures=arm64-v8a'],
  },
  production: {
    gradleArgs: [
      '-PreactNativeArchitectures=armeabi-v7a,arm64-v8a,x86,x86_64',
      '-Pandroid.enableMinifyInReleaseBuilds=true',
      '-Pandroid.enableShrinkResourcesInReleaseBuilds=true',
      '-PguardgoRequireReleaseSigning=true',
    ],
  },
};

const isWindows = process.platform === 'win32';
const root = path.resolve(__dirname, '..');
const androidDir = path.join(root, 'android');

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: isWindows, ...options });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function findAndroidSdk() {
  if (process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT) {
    return process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  }
  const home = require('os').homedir();
  const candidates = isWindows
    ? [path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk')]
    : [path.join(home, 'Library', 'Android', 'sdk'), path.join(home, 'Android', 'Sdk')];
  return candidates.find((dir) => fs.existsSync(dir));
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// Prebuild can recreate android/, which drops local.properties. Recreate it so Gradle finds the SDK,
// and on Windows point it at the newest CMake: the ninja bundled with CMake 3.22 can't handle the
// long paths React Native's C++ build creates.
function ensureLocalProperties() {
  const file = path.join(androidDir, 'local.properties');
  const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const escape = (value) => value.replace(/\\/g, '\\\\').replace(/:/g, '\\:');
  const lines = [];

  const sdkDir = findAndroidSdk();
  if (sdkDir && !/^sdk\.dir=/m.test(existing)) {
    lines.push(`sdk.dir=${escape(sdkDir)}`);
  }

  if (sdkDir && isWindows && !/^cmake\.dir=/m.test(existing)) {
    const cmakeRoot = path.join(sdkDir, 'cmake');
    const versions = fs.existsSync(cmakeRoot) ? fs.readdirSync(cmakeRoot).sort(compareVersions) : [];
    const newest = versions[versions.length - 1];
    if (newest && compareVersions(newest, '3.31') >= 0) {
      lines.push(`cmake.dir=${escape(path.join(cmakeRoot, newest))}`);
    } else {
      console.warn('Warning: install CMake 3.31+ from the Android SDK Manager, or the C++ build may fail.');
    }
  }

  if (lines.length > 0) {
    const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
    fs.writeFileSync(file, existing + prefix + lines.join('\n') + '\n');
  }
}

const modeName = process.argv[2];
const mode = MODES[modeName];
const debugKey = process.argv.includes('--debug-key');
if (!mode) {
  console.error(`Usage: node scripts/build-android.js <${Object.keys(MODES).join('|')}>`);
  process.exit(1);
}

// Production builds block http:// and require an https:// API server (see app.config.js).
// Test builds keep http:// so they can reach a server on the local network.
if (modeName === 'production') {
  process.env.GUARDGO_PRODUCTION = '1';
} else {
  delete process.env.GUARDGO_PRODUCTION;
}

// Sync android/ with app.json and config plugins.
run('npx', ['expo', 'prebuild', '--platform', 'android', '--no-install'], { cwd: root });
ensureLocalProperties();

// Last check before compiling: a production APK must never contain development JS.
if (modeName === 'production') {
  const buildGradle = fs.readFileSync(path.join(androidDir, 'app', 'build.gradle'), 'utf8');
  if (buildGradle.includes('guardgo-dev-bundle')) {
    console.error('android/app/build.gradle still bundles development JS (guardgo-dev-bundle).');
    console.error('Run `npx expo prebuild --clean --platform android` and build again.');
    process.exit(1);
  }
}

const env = { ...process.env };
const javaHome = findJavaHome();
if (javaHome) {
  env.JAVA_HOME = javaHome;
}

const gradlew = isWindows ? `"${path.join(androidDir, 'gradlew.bat')}"` : path.join(androidDir, 'gradlew');
const gradleArgs = debugKey
  ? mode.gradleArgs.filter((arg) => !arg.startsWith('-PguardgoRequireReleaseSigning'))
  : mode.gradleArgs;
if (debugKey) {
  // With the upload key configured, with-release-signing would still use it; hide it from Gradle.
  for (const name of ['STORE_FILE', 'STORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD']) {
    gradleArgs.push(`-PGUARDGO_UPLOAD_${name}=`);
  }
  console.warn('Signing with the debug key: not for the Play Store.');
}

run(gradlew, ['app:assembleRelease', ...gradleArgs], {
  cwd: androidDir,
  env,
});

const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const outDir = path.join(root, 'builds', modeName);
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, debugKey ? 'release-debug-signed.apk' : 'release.apk');
fs.copyFileSync(apk, outFile);

const sizeMb = (fs.statSync(outFile).size / 1024 / 1024).toFixed(1);
console.log(`\n${modeName} build ready: ${path.relative(root, outFile)} (${sizeMb} MB)`);
