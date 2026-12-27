import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function loadCloudSyncModule() {
  const res = await build({
    entryPoints: ['src/cloudSync.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    external: ['@capacitor/*'],
  });
  const code = `/* ${Math.random()} */\n` + res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

test('parseOAuthRedirectUrl extracts authorization code from single-slash redirect', async () => {
  const { parseOAuthRedirectUrl } = await loadCloudSyncModule();
  const res = parseOAuthRedirectUrl(
    'com.retrostation.app:/oauth2redirect?code=abc123&scope=openid&state=xyz',
    'xyz'
  );
  assert.deepEqual(res, { code: 'abc123' });

  // Without expectedState argument
  const resNoState = parseOAuthRedirectUrl('com.retrostation.app:/oauth2redirect?code=abc123&scope=openid');
  assert.deepEqual(resNoState, { code: 'abc123' });
});

test('parseOAuthRedirectUrl rejects missing or mismatched OAuth state', async () => {
  const { parseOAuthRedirectUrl } = await loadCloudSyncModule();
  const mismatch = parseOAuthRedirectUrl(
    'com.retrostation.app:/oauth2redirect?code=abc123&state=wrong',
    'expected'
  );
  assert.ok(mismatch && 'error' in mismatch);
  assert.match(mismatch.error, /state mismatch/i);

  const missing = parseOAuthRedirectUrl(
    'com.retrostation.app:/oauth2redirect?code=abc123',
    'expected'
  );
  assert.ok(missing && 'error' in missing);
  assert.match(missing.error, /state mismatch/i);
});

test('parseOAuthRedirectUrl returns error when OAuth error or missing code occurs', async () => {
  const { parseOAuthRedirectUrl } = await loadCloudSyncModule();
  const errRes = parseOAuthRedirectUrl('com.retrostation.app:/oauth2redirect?error=access_denied');
  assert.deepEqual(errRes, { error: 'Google sign-in failed: access_denied' });

  const descRes = parseOAuthRedirectUrl(
    'com.retrostation.app:/oauth2redirect?error=invalid_request&error_description=Bad+req'
  );
  assert.deepEqual(descRes, { error: 'Google sign-in failed: Bad req' });

  const noCode = parseOAuthRedirectUrl('com.retrostation.app:/oauth2redirect?state=ok', 'ok');
  assert.deepEqual(noCode, { error: 'OAuth canceled or no code returned' });
});

test('parseOAuthRedirectUrl ignores unrelated deep links and honors custom redirectUri', async () => {
  const { parseOAuthRedirectUrl } = await loadCloudSyncModule();
  assert.equal(parseOAuthRedirectUrl('https://example.com/callback?code=abc'), null);
  assert.equal(parseOAuthRedirectUrl('', 'abc'), null);
  assert.deepEqual(
    parseOAuthRedirectUrl('myapp:/cb?code=k1&state=s1', 's1', 'myapp:/cb'),
    { code: 'k1' }
  );
});
