'use strict';

const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const cookieName = '__Host-loan_account';
const cookieOptions = 'Path=/; HttpOnly; Secure; SameSite=Strict';
const firestoreProject = process.env.FIREBASE_PROJECT_ID || 'loan-tracker-46430';
const maxSnapshotBytes = 750000;
const viewFile = name => readFileSync(join(__dirname, '..', 'views', name), 'utf8');
const views = {
  login: {
    title: 'Sign in', description: 'Open your Loan Tracker account.', action: 'login',
    password: '<label>Password<input type="password" name="password" autocomplete="current-password" maxlength="128" required></label>',
    links: '<a href="/signup">Sign up</a><a href="/reset-password">Forgot password?</a>'
  },
  signup: {
    title: 'Sign up', description: 'Create an account to track your loans and payments.', action: 'signup',
    name: '<label>Display name<input type="text" name="displayName" autocomplete="name" maxlength="80" required></label>',
    password: '<label>Password<input type="password" name="password" autocomplete="new-password" minlength="12" maxlength="128" required><span class="hint">Use at least 12 characters.</span></label>',
    links: '<a href="/">Already have an account? Sign in</a>'
  },
  reset: {
    title: 'Reset password', description: 'Enter the email address for your account.', action: 'reset',
    password: '', submit: 'Send reset link', links: '<a href="/">Back to sign in</a>'
  }
};

function render(res, viewName, status = 200, message = '', error = false) {
  const view = views[viewName];
  const fields = {
    TITLE: view.title, DESCRIPTION: view.description, ACTION: view.action,
    NAME: view.name ?? '', PASSWORD: view.password, LINK_GROUP: view.links, SUBMIT: view.submit ?? view.title,
    MESSAGE: message ? `<p class="notice${error ? ' error' : ''}" role="${error ? 'alert' : 'status'}">${message}</p>` : ''
  };
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(viewFile('account.html').replace(/%%([A-Z_]+)%%/g, (_, key) => fields[key]));
}

function redirect(res, target) {
  res.statusCode = 303;
  res.setHeader('Location', target);
  res.end();
}

async function firebase(key, method, body) {
  const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000), cache: 'no-store'
  });
  const data = await response.json();
  if (response.ok) return { data };
  return { code: data.error?.message?.split(/[\s:]/)[0], status: response.status };
}

function sessionToken(req) {
  const value = (req.headers.cookie ?? '').split(';').map(entry => entry.trim())
    .find(entry => entry.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1) ?? '';
  return /^[A-Za-z0-9_.-]{1,3500}$/.test(value) ? value : '';
}

function viewForRequest(req, origin) {
  const path = new URL(req.url, origin).pathname;
  const route = path === '/api/tracker' ? new URL(req.url, origin).searchParams.get('view') : path;
  if (route === '/signup' || route === 'signup') return 'signup';
  if (route === '/reset-password' || route === 'reset') return 'reset';
  return 'login';
}

async function sendVerification(key, token) {
  const attempt = await firebase(key, 'sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: token });
  return Boolean(attempt.data);
}

function unavailable(res, flow) {
  return render(res, flow, 503, 'Account service is temporarily unavailable. Please try again shortly.', true);
}

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/g, character => entities[character]);
}

function validName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  return name && name.length <= 80 && !/[\u0000-\u001f\u007f]/.test(name) ? name : '';
}

function renderTracker(res, user, profileStatus) {
  const email = typeof user.email === 'string' ? user.email : '';
  const name = validName(user.displayName);
  const label = name || email.split('@')[0] || 'Account';
  const saved = profileStatus === 'saved';
  const message = saved ? 'Profile name updated.' : profileStatus === 'invalid'
    ? 'Enter a name of up to 80 characters.' : profileStatus === 'error'
      ? 'Could not save your profile name. Try again.' : '';
  const replacements = {
    TRACKER_ACCOUNT_ID: user.localId, PROFILE_LABEL: escapeHtml(label),
    PROFILE_INITIAL: escapeHtml(Array.from(label.toUpperCase())[0]), PROFILE_EMAIL: escapeHtml(email),
    PROFILE_NAME: escapeHtml(name), PROFILE_OPEN: message && !saved ? 'open' : '',
    PROFILE_MESSAGE: message ? `<p class="profile-feedback" role="${saved ? 'status' : 'alert'}">${message}</p>` : ''
  };
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  return res.end(viewFile('tracker.html').replace(/__(TRACKER_ACCOUNT_ID|PROFILE_[A-Z_]+)__/g, (match, key) => replacements[key] ?? match));
}

async function handleGet(req, res, key, view, origin) {
  const token = sessionToken(req);
  if (view !== 'login' || !token) return render(res, view);
  const result = await firebase(key, 'lookup', { idToken: token });
  const user = result.data?.users?.[0];
  if (user?.emailVerified && /^[A-Za-z0-9_-]{1,128}$/.test(user.localId ?? '')) {
    return renderTracker(res, user, new URL(req.url, origin).searchParams.get('profile'));
  }
  if (result.status >= 500) return unavailable(res, view);
  res.setHeader('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieOptions}`);
  return render(res, view);
}

async function updateProfile(req, res, key, value) {
  const token = sessionToken(req);
  if (!token) return redirect(res, '/');
  const user = await firebase(key, 'lookup', { idToken: token });
  if (!user.data?.users?.[0]?.emailVerified) return redirect(res, '/');
  const displayName = validName(value);
  if (!displayName) return redirect(res, '/?profile=invalid');
  const result = await firebase(key, 'update', { idToken: token, displayName, returnSecureToken: false });
  return redirect(res, result.data ? '/?profile=saved' : '/?profile=error');
}

function sendJson(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(value));
}

async function syncTracker(req, res, key, origin) {
  if (!['GET', 'POST'].includes(req.method)) return sendJson(res, 405, { error: 'method' });
  if (req.method === 'POST' && req.headers.origin !== origin) return sendJson(res, 403, { error: 'origin' });
  const token = sessionToken(req);
  if (!token) return sendJson(res, 401, { error: 'sign-in' });
  const auth = await firebase(key, 'lookup', { idToken: token });
  const user = auth.data?.users?.[0];
  if (auth.status >= 500) return sendJson(res, 503, { error: 'unavailable' });
  if (!user?.emailVerified || !/^[A-Za-z0-9_-]{1,128}$/.test(user.localId ?? '')) {
    return sendJson(res, 401, { error: 'sign-in' });
  }
  const endpoint = new URL(`https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firestoreProject)}/databases/(default)/documents/trackerAccounts/${user.localId}`);
  const options = { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(8000) };
  if (req.method === 'POST') {
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] ?? '')) return sendJson(res, 415, { error: 'format' });
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const revision = body?.revision;
    const snapshot = body?.data;
    if (revision !== null && (typeof revision !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(revision))) {
      return sendJson(res, 400, { error: 'revision' });
    }
    if (snapshot?.version !== 1 || !Array.isArray(snapshot.loans) || !Array.isArray(snapshot.payments)) {
      return sendJson(res, 400, { error: 'format' });
    }
    const payload = JSON.stringify(snapshot);
    if (Buffer.byteLength(payload, 'utf8') > maxSnapshotBytes) return sendJson(res, 413, { error: 'size' });
    endpoint.searchParams.set(revision === null ? 'currentDocument.exists' : 'currentDocument.updateTime', revision ?? 'false');
    options.method = 'PATCH';
    options.headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify({ fields: { payload: { stringValue: payload } } });
  }
  const result = await fetch(endpoint, options);
  const document = await result.json();
  if (req.method === 'GET' && result.status === 404 && /^(?:The )?Document\b/i.test(document.error?.message ?? '')) {
    return sendJson(res, 200, { revision: null, data: null });
  }
  if (req.method === 'POST' && ['ALREADY_EXISTS', 'FAILED_PRECONDITION', 'ABORTED', 'NOT_FOUND'].includes(document.error?.status)) {
    return sendJson(res, 409, { error: 'conflict' });
  }
  if (!result.ok) {
    console.warn('Firestore tracker sync failed', { method: req.method, status: result.status, code: document.error?.status });
    return sendJson(res, 503, { error: 'unavailable' });
  }
  if (req.method === 'POST') return sendJson(res, 200, { revision: document.updateTime });
  return sendJson(res, 200, { revision: document.updateTime, data: JSON.parse(document.fields.payload.stringValue) });
}

async function handlePost(req, res, key, origin) {
  if (req.headers.origin !== origin) {
    res.statusCode = 403;
    return res.end('Open Loan Tracker and submit the form there.');
  }
  const body = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : req.body;
  const action = body?.action;
  if (action === 'logout') {
    res.setHeader('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieOptions}`);
    return redirect(res, '/');
  }
  if (action === 'profile') return updateProfile(req, res, key, body.displayName);
  if (!['login', 'signup', 'reset'].includes(action)) return render(res, 'login', 400, 'Open the sign-in page and try again.', true);
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const password = body.password;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return render(res, action, 400, 'Enter a valid email address.', true);
  }
  if (action === 'reset') {
    const reset = await firebase(key, 'sendOobCode', { requestType: 'PASSWORD_RESET', email });
    if (!reset.data && reset.code !== 'EMAIL_NOT_FOUND') return unavailable(res, action);
    return render(res, action, 200, 'If an account exists for that email, a password reset link is on its way.');
  }
  if (typeof password !== 'string' || password.length > 128 || password.length < (action === 'signup' ? 12 : 1)) {
    return render(res, action, 400, action === 'signup' ? 'Choose a password with at least 12 characters.' : 'Enter your password.', true);
  }
  const account = { email, password, returnSecureToken: true };
  if (action === 'signup' && body.displayName !== undefined) {
    const displayName = validName(body.displayName);
    if (!displayName) return render(res, 'signup', 400, 'Enter a display name of up to 80 characters.', true);
    account.displayName = displayName;
  }
  const auth = await firebase(key, action === 'signup' ? 'signUp' : 'signInWithPassword', account);
  if (action === 'signup' && auth.code === 'EMAIL_EXISTS') {
    return render(res, 'signup', 200, 'Check your email for a verification link. If you already have an account, use Sign in or Forgot password.');
  }
  if (auth.code === 'TOO_MANY_ATTEMPTS_TRY_LATER' || auth.status === 429) {
    return render(res, action, 429, 'Too many attempts. Try again later.', true);
  }
  if (auth.code === 'PASSWORD_DOES_NOT_MEET_REQUIREMENTS' || auth.code === 'WEAK_PASSWORD') {
    return render(res, action, 400, 'Choose a stronger password and try again.', true);
  }
  if (action === 'login' && ['INVALID_LOGIN_CREDENTIALS', 'EMAIL_NOT_FOUND', 'INVALID_PASSWORD', 'USER_DISABLED'].includes(auth.code)) {
    return render(res, 'login', 401, 'The email or password did not match.', true);
  }
  const token = auth.data?.idToken;
  if (typeof token !== 'string' || !/^[A-Za-z0-9_.-]{1,3500}$/.test(token)) return unavailable(res, action);
  if (action === 'signup') {
    const sent = await sendVerification(key, token);
    return render(res, 'signup', sent ? 200 : 503, sent
      ? 'Check your email and verify your address, then return here to sign in.'
      : 'Your account was created. Sign in to request a new verification email.', !sent);
  }
  const lookup = await firebase(key, 'lookup', { idToken: token });
  if (!lookup.data?.users?.length) return unavailable(res, 'login');
  if (!lookup.data.users[0].emailVerified) {
    const sent = await sendVerification(key, token);
    return render(res, 'login', 403, sent
      ? 'Verify your email before signing in. A new verification link is on its way.'
      : 'Verify your email before signing in. Check your inbox or try again later.', true);
  }
  const expiry = Math.min(3600, Number(auth.data.expiresIn));
  if (!Number.isInteger(expiry) || expiry <= 0) return unavailable(res, 'login');
  res.setHeader('Set-Cookie', `${cookieName}=${token}; Max-Age=${expiry}; ${cookieOptions}`);
  return redirect(res, '/');
}

module.exports = async function tracker(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  const origin = `https://${req.headers.host}`;
  const view = viewForRequest(req, origin);
  const key = process.env.FIREBASE_WEB_API_KEY;
  if (!key) return unavailable(res, view);
  const synchronization = new URL(req.url, origin).searchParams.get('view') === 'sync';
  try {
    if (synchronization) return await syncTracker(req, res, key, origin);
    if (req.method === 'GET' || req.method === 'HEAD') return await handleGet(req, res, key, view, origin);
    if (req.method === 'POST') return await handlePost(req, res, key, origin);
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD, POST');
    res.end();
  } catch {
    return synchronization ? sendJson(res, 503, { error: 'unavailable' }) : unavailable(res, view);
  }
};
