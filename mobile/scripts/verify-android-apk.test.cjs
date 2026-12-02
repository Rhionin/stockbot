const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { inspectApk, verifyMetadata } = require('./verify-android-apk.cjs');

// Matches aapt's output for the first successful PR #780 release APK.
function fixture() {
  return {
    badging: [
      "package: name='com.rhionin.stockbot' versionCode='1' versionName='1.0.0'",
      "sdkVersion:'24'",
      "targetSdkVersion:'36'",
      "uses-permission: name='android.permission.CAMERA'",
      "uses-permission: name='android.permission.INTERNET'",
      "application-label:'Stockbot'",
      "launchable-activity: name='com.rhionin.stockbot.MainActivity'  label='' icon=''",
    ].join('\n'),
    manifest: [
      '    E: application (line=57)',
      '      A: android:name(0x01010003)="com.rhionin.stockbot.MainApplication"',
      '      A: android:usesCleartextTraffic(0x010104ec)=(type 0x12)0x0',
      '      E: activity (line=87)',
      '        A: android:exported(0x01010010)=(type 0x12)0xffffffff',
      '',
    ].join('\n'),
    entries: 'assets/index.android.bundle\nlib/arm64-v8a/libreactnative.so\nlib/x86_64/libreactnative.so\n',
    bundleBytes: 2727208,
  };
}

test('accepts the standalone release metadata and reports version and supported devices', () => {
  assert.deepEqual(verifyMetadata(fixture()), {
    packageName: 'com.rhionin.stockbot',
    versionCode: 1,
    versionName: '1.0.0',
    minSdk: 24,
    targetSdk: 36,
    abis: ['arm64-v8a', 'x86_64'],
  });
});

for (const [name, field, from, to, error] of [
  ['wrong package', 'badging', 'com.rhionin.stockbot', 'com.example.other', /package/],
  ['wrong label', 'badging', "application-label:'Stockbot'", "application-label:'Other'", /named Stockbot/],
  ['no launcher', 'badging', 'launchable-activity:', 'other-activity:', /launcher/],
  ['no minimum SDK', 'badging', "sdkVersion:'24'", '', /Minimum SDK/],
  ['no target SDK', 'badging', "targetSdkVersion:'36'", '', /Target SDK/],
  ['no camera', 'badging', "uses-permission: name='android.permission.CAMERA'", '', /CAMERA/],
  ['no internet', 'badging', "uses-permission: name='android.permission.INTERNET'", '', /INTERNET/],
  ['microphone', 'badging', "sdkVersion:'24'", "sdkVersion:'24'\nuses-permission: name='android.permission.RECORD_AUDIO'", /microphone/],
  ['cleartext enabled', 'manifest', '0x0\n', '0xffffffff\n', /cleartext/],
  ['cleartext unspecified', 'manifest', 'android:usesCleartextTraffic', 'android:other', /cleartext/],
  ['no application', 'manifest', 'E: application', 'E: activity', /application attributes/],
  ['no embedded bundle', 'entries', 'assets/index.android.bundle', 'assets/other', /JavaScript bundle/],
  ['no ARM64', 'entries', 'lib/arm64-v8a/libreactnative.so', 'lib/x86/libreactnative.so', /ARM64/],
]) {
  test(`rejects ${name} in an otherwise valid package`, () => {
    const metadata = fixture();
    metadata[field] = metadata[field].replace(from, to);
    assert.throws(() => verifyMetadata(metadata), error);
  });
}

test('rejects an empty embedded bundle', () => {
  assert.throws(() => verifyMetadata({ ...fixture(), bundleBytes: 0 }), /JavaScript bundle/);
});

for (const [attribute, error] of [
  ['android:debuggable(0x0101000f)=(type 0x12)0xffffffff', /debuggable/],
  ['android:networkSecurityConfig(0x01010527)=@0x7f140001', /network security config/],
]) {
  test(`rejects application override ${attribute}`, () => {
    const metadata = fixture();
    metadata.manifest = metadata.manifest.replace('      E: activity', `      A: ${attribute}\n      E: activity`);
    assert.throws(() => verifyMetadata(metadata), error);
  });
}

test('does not accept a nested activity cleartext attribute as application policy', () => {
  const metadata = fixture();
  metadata.manifest = metadata.manifest.replace('      A: android:usesCleartextTraffic', '        A: android:usesCleartextTraffic');
  assert.throws(() => verifyMetadata(metadata), /cleartext/);
});

test('verifies the signature before reading package contents and fails closed', () => {
  const calls = [];
  assert.throws(() => inspectApk('/unused.apk', (command) => {
    calls.push(command);
    throw new Error('Signature invalid');
  }), /Signature invalid/);
  assert.deepEqual(calls, ['apksigner']);
});

test('inspects a real file and includes its digest only after all checks succeed', () => {
  const directory = mkdtempSync(join(tmpdir(), 'stockbot-apk-'));
  const apk = join(directory, 'app-release.apk');
  const metadata = fixture();
  const calls = [];
  writeFileSync(apk, 'abc');
  try {
    const report = inspectApk(apk, (command, args) => {
      calls.push([command, ...args]);
      if (command === 'apksigner') return 'Verifies\nSigner #1 certificate SHA-256 digest: example\n';
      if (command === 'aapt') return args[1] === 'badging' ? metadata.badging : metadata.manifest;
      return args[0] === '-Z1' ? metadata.entries : Buffer.from('embedded code');
    });
    assert.equal(report.file, 'app-release.apk');
    assert.equal(report.sha256, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    assert.equal(report.sizeBytes, 3);
    assert.match(report.signingCertificate, /Verifies/);
    assert.deepEqual(calls[0], ['apksigner', 'verify', '--verbose', '--print-certs', apk]);
    assert.equal(calls.length, 5);
  } finally {
    rmSync(directory, { recursive: true });
  }
});

const realApk = process.env.STOCKBOT_TEST_APK;
test('CLI verifies the real signed release APK', { skip: !realApk }, () => {
  const stdout = execFileSync(process.execPath, [join(__dirname, 'verify-android-apk.cjs'), realApk], {
    encoding: 'utf8',
  });
  const report = JSON.parse(stdout);
  assert.equal(report.packageName, 'com.rhionin.stockbot');
  assert.ok(report.sizeBytes > 0);
  assert.match(report.sha256, /^[a-f0-9]{64}$/);
  assert.match(report.signingCertificate, /certificate SHA-256 digest:/);
});

test('CLI refuses a tampered real APK without publishing a success report', { skip: !realApk }, () => {
  const directory = mkdtempSync(join(tmpdir(), 'stockbot-tampered-apk-'));
  try {
    const bytes = readFileSync(realApk);
    bytes[1024] ^= 1;
    const tamperedApk = join(directory, 'tampered.apk');
    writeFileSync(tamperedApk, bytes);
    const result = spawnSync(process.execPath, [join(__dirname, 'verify-android-apk.cjs'), tamperedApk], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /APK verification failed:/);
  } finally {
    rmSync(directory, { recursive: true });
  }
});
