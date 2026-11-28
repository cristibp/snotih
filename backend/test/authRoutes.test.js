const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const express = require('express');
const cookieParser = require('cookie-parser');
const { requireAuth, createAuthRouter } = require('../dist/routes/authRoutes');
const { SessionStore, sessionStore } = require('../dist/services/sessionStore');
const { EmailRoleStore } = require('../dist/services/emailRoleStore');
const { UserCredentialsStore } = require('../dist/services/userCredentialsStore');
const { hashPassword, verifyPassword, isValidPasswordHash } = require('../dist/services/passwordHash');

test('requireAuth: rejects request with no session cookie and no authorization header', () => {
  const req = { cookies: {}, headers: {} };
  let statusCode = null;
  let jsonResponse = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      jsonResponse = data;
      return this;
    },
    clearCookie() { },
  };
  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };

  requireAuth(req, res, next);
  assert.strictEqual(statusCode, 401);
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(jsonResponse.error, 'Unauthorized: no session token or cookie');
});

test('requireAuth: accepts valid token in Authorization Bearer header', () => {
  const email = 'alexandra.binca@gmail.com';

  const { rawToken } = sessionStore.createSession({
    email,
    deviceLabel: 'iPhone (Brave)',
    ipAddress: '127.0.0.1',
  });

  const req = {
    cookies: {},
    headers: {
      authorization: `Bearer ${rawToken}`,
    },
  };
  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };
  const res = {
    status() { return this; },
    json() { return this; },
    clearCookie() { },
  };

  requireAuth(req, res, next);
  assert.strictEqual(nextCalled, true);
  assert.strictEqual(req.user.email, email);
  assert.strictEqual(req.user.role, 'user');
});

test('requireAuth: accepts valid token in snotih_session cookie', () => {
  const email = 'batusel.cristian@gmail.com';

  const { rawToken } = sessionStore.createSession({
    email,
    deviceLabel: 'Web Browser',
    ipAddress: '127.0.0.1',
  });

  const req = {
    cookies: {
      snotih_session: rawToken,
    },
    headers: {},
  };
  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };
  const res = {
    status() { return this; },
    json() { return this; },
    clearCookie() { },
  };

  requireAuth(req, res, next);
  assert.strictEqual(nextCalled, true);
  assert.strictEqual(req.user.email, email);
  assert.strictEqual(req.user.role, 'admin');
});

test('requireAuth: rejects invalid Bearer token', () => {
  const req = {
    cookies: {},
    headers: {
      authorization: 'Bearer invalid_non_existent_token_12345',
    },
  };
  let statusCode = null;
  let jsonResponse = null;
  const res = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      jsonResponse = data;
      return this;
    },
    clearCookie() { },
  };
  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };

  requireAuth(req, res, next);
  assert.strictEqual(statusCode, 401);
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(jsonResponse.error, 'Unauthorized: session invalid or expired');
});

test('passwordHash: hashes and verifies passwords with scrypt and rejects invalid inputs', () => {
  const hash = hashPassword('MyStr0ng!Pass');
  assert.strictEqual(isValidPasswordHash(hash), true);
  assert.strictEqual(hash.includes(','), false);
  assert.strictEqual(verifyPassword('MyStr0ng!Pass', hash), true);
  assert.strictEqual(verifyPassword('wrong-pass', hash), false);
  assert.strictEqual(verifyPassword('', hash), false);
  assert.strictEqual(verifyPassword('MyStr0ng!Pass', ''), false);
  assert.strictEqual(verifyPassword('MyStr0ng!Pass', 'plaintext'), false);
});

test('hash-password CLI script generates hashes accepted by verifyPassword', () => {
  const scriptPath = path.join(__dirname, '..', 'scripts', 'hash-password.js');
  const output = execFileSync(process.execPath, [scriptPath, 'cli-secret-42', '--raw'], {
    encoding: 'utf8',
  }).trim();

  assert.strictEqual(isValidPasswordHash(output), true);
  assert.strictEqual(verifyPassword('cli-secret-42', output), true);
  assert.strictEqual(verifyPassword('other-pass', output), false);
});

test('UserCredentialsStore & POST /api/auth/login: authenticates against allowed_users.csv and enforces revocations', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'snotih-auth-test-'));
  const emailsCsv = path.join(tmpDir, 'allowed_emails.csv');
  const usersCsv = path.join(tmpDir, 'allowed_users.csv');
  const sessionsDb = path.join(tmpDir, 'sessions.db');

  const adminHash = hashPassword('admin-secret');
  const userHash = hashPassword('user-secret');

  fs.writeFileSync(emailsCsv, 'email,role\n', 'utf8');
  fs.writeFileSync(
    usersCsv,
    [
      'user,pass,role',
      `cristibp,${adminHash},admin`,
      'emptyuser,,admin',
      `alice,${userHash},user`,
    ].join('\n') + '\n',
    'utf8'
  );

  const emailStore = new EmailRoleStore(emailsCsv);
  const userStore = new UserCredentialsStore(usersCsv);
  const sessions = new SessionStore(sessionsDb);

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(createAuthRouter({ emailStore, userStore, sessions }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Missing fields -> 400
    const missingRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'cristibp', password: '' }),
    });
    assert.strictEqual(missingRes.status, 400);

    // Empty password in CSV -> rejected (401)
    const emptyCsvPassRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'emptyuser', password: 'anything' }),
    });
    assert.strictEqual(emptyCsvPassRes.status, 401);

    // Wrong password -> 401
    const wrongRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'cristibp', password: 'wrong' }),
    });
    assert.strictEqual(wrongRes.status, 401);

    // Valid login (case-insensitive username) -> 200 with token, user, and cookie
    const okRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: ' CristiBP ', password: 'admin-secret' }),
    });
    assert.strictEqual(okRes.status, 200);
    const okJson = await okRes.json();
    assert.ok(okJson.token);
    assert.deepStrictEqual(okJson.user, { email: 'cristibp', role: 'admin' });
    const setCookie = okRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('snotih_session='));

    // Token works on /api/auth/me
    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${okJson.token}` },
    });
    assert.strictEqual(meRes.status, 200);
    assert.deepStrictEqual(await meRes.json(), { email: 'cristibp', role: 'admin' });

    // Removing password/user from CSV revokes existing session immediately on reload
    fs.writeFileSync(usersCsv, `user,pass,role\nalice,${userHash},user\n`, 'utf8');
    // Touch mtime slightly forward if filesystem granularity matches
    const future = new Date(Date.now() + 2000);
    fs.utimesSync(usersCsv, future, future);
    userStore.reload();

    const revokedRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${okJson.token}` },
    });
    assert.strictEqual(revokedRes.status, 403);
  } finally {
    emailStore.destroy();
    userStore.destroy();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
