const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { basename, resolve } = require('node:path');

function requireMatch(text, pattern, message) {
  const match = text.match(pattern);
  if (!match) throw new Error(message);
  return match;
}

function verifyMetadata({ badging, manifest, entries, bundleBytes }) {
  const [, packageName, versionCode, versionName] = requireMatch(
    badging,
    /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m,
    'APK package and version are missing.',
  );
  if (packageName !== 'com.rhionin.stockbot') throw new Error('Unexpected Android package.');
  requireMatch(badging, /^application-label:'Stockbot'$/m, 'APK must be named Stockbot.');
  requireMatch(
    badging,
    /^launchable-activity: name='com\.rhionin\.stockbot\.MainActivity'/m,
    'Stockbot launcher activity is missing.',
  );
  const minSdk = Number(requireMatch(badging, /^sdkVersion:'(\d+)'$/m, 'Minimum SDK is missing.')[1]);
  const targetSdk = Number(requireMatch(badging, /^targetSdkVersion:'(\d+)'$/m, 'Target SDK is missing.')[1]);
  for (const permission of ['CAMERA', 'INTERNET']) {
    if (!badging.includes(`uses-permission: name='android.permission.${permission}'`)) {
      throw new Error(`${permission} permission is missing.`);
    }
  }
  if (badging.includes("uses-permission: name='android.permission.RECORD_AUDIO'")) {
    throw new Error('Barcode scanning must not request microphone access.');
  }

  // Only inspect attributes on <application>, not nested activities or services.
  const application = requireMatch(
    manifest,
    /^    E: application[^\n]*\n((?:      A: [^\n]*\n)+)/m,
    'APK application attributes are missing.',
  )[1];
  requireMatch(
    application,
    /android:usesCleartextTraffic\([^)]*\)=\(type 0x12\)0x0(?:\r?\n|$)/,
    'Release APK must explicitly disable cleartext HTTP.',
  );
  const debuggable = application.match(/android:debuggable\([^)]*\)=([^\n]+)/);
  if (debuggable && debuggable[1].trim() !== '(type 0x12)0x0') {
    throw new Error('APK must not be debuggable.');
  }
  if (application.includes('android:networkSecurityConfig(')) {
    throw new Error('Review the network security config before allowing it to override cleartext policy.');
  }
  const files = new Set(entries.split(/\r?\n/));
  if (!files.has('assets/index.android.bundle') || bundleBytes === 0) {
    throw new Error('Standalone APK must contain a nonempty JavaScript bundle.');
  }
  const abis = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'].filter(
    (abi) => files.has(`lib/${abi}/libreactnative.so`),
  );
  if (!abis.includes('arm64-v8a')) throw new Error('APK must support ARM64 phones.');
  return { packageName, versionCode: Number(versionCode), versionName, minSdk, targetSdk, abis };
}

function inspectApk(apkPath, run = execFileSync) {
  const apk = resolve(apkPath);
  const text = (command, args) => run(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  // apksigner exits nonzero for an unsigned, corrupt, or tampered APK.
  const signingCertificate = text('apksigner', ['verify', '--verbose', '--print-certs', apk]);
  const metadata = verifyMetadata({
    badging: text('aapt', ['dump', 'badging', apk]),
    manifest: text('aapt', ['dump', 'xmltree', apk, 'AndroidManifest.xml']),
    entries: text('unzip', ['-Z1', apk]),
    bundleBytes: run('unzip', ['-p', apk, 'assets/index.android.bundle'], {
      maxBuffer: 32 * 1024 * 1024,
    }).length,
  });
  const bytes = readFileSync(apk);
  return {
    file: basename(apk),
    sha256: createHash('sha256').update(bytes).digest('hex'),
    sizeBytes: bytes.length,
    sourceCommit: process.env.APK_SOURCE_COMMIT || null,
    ...metadata,
    signingCertificate,
  };
}

if (require.main === module) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node scripts/verify-android-apk.cjs <apk>');
    process.stdout.write(`${JSON.stringify(inspectApk(process.argv[2]), null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`APK verification failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { inspectApk, verifyMetadata };
