'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const cookieName = '__Host-loan_session';
const duration = 12 * 60 * 60;
const cookieOptions = 'Path=/; HttpOnly; Secure; SameSite=Strict';

function signature(key, value) {
  return createHmac('sha256', key).update(value).digest('base64url');
}

function equal(first, second) {
  const left = Buffer.from(first);
  const right = Buffer.from(second);
  return left.length === right.length && timingSafeEqual(left, right);
}

function sessionCookie(req) {
  return (req.headers.cookie ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1) ?? '';
}

function signedIn(req, key) {
  const token = sessionCookie(req);
  const parts = /^(\d{10})\.([\w-]{43})$/.exec(token);
  if (!parts) return false;
  const [, expiry, supplied] = parts;
  return Number(expiry) > Date.now() / 1000 && equal(supplied, signature(key, `session:${expiry}`));
}

function render(res, file, status, message = '') {
  const page = readFileSync(join(__dirname, '..', 'views', file), 'utf8');
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(page.replace('<!-- login-message -->', message));
}

function redirect(res) {
  res.statusCode = 303;
  res.setHeader('Location', '/');
  res.end();
}

module.exports = async function tracker(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  const key = process.env.TRACKER_ACCESS_KEY;
  if (!key || key.length < 32) {
    res.statusCode = 503;
    return res.end('Tracker sign-in is awaiting configuration.');
  }
  if (req.method === 'GET' || req.method === 'HEAD') {
    return signedIn(req, key) ? render(res, 'tracker.html', 200) : render(res, 'login.html', 200);
  }
  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Allow', 'GET, HEAD, POST');
    return res.end();
  }
  if (req.headers.origin !== `https://${req.headers.host}`) {
    res.statusCode = 403;
    return res.end('Open the tracker and submit the form there.');
  }
  const body = typeof req.body === 'string' ? Object.fromEntries(new URLSearchParams(req.body)) : req.body;
  if (body?.action === 'logout') {
    res.setHeader('Set-Cookie', `${cookieName}=; Max-Age=0; ${cookieOptions}`);
    return redirect(res);
  }
  const password = body?.password;
  if (body?.action !== 'login' || typeof password !== 'string' || password.length > 512 ||
      !equal(signature(key, `login:${password}`), signature(key, `login:${key}`))) {
    return render(res, 'login.html', 401, '<p class="error" role="alert">That access password did not match.</p>');
  }
  const expiry = Math.floor(Date.now() / 1000) + duration;
  const token = `${expiry}.${signature(key, `session:${expiry}`)}`;
  res.setHeader('Set-Cookie', `${cookieName}=${token}; Max-Age=${duration}; ${cookieOptions}`);
  return redirect(res);
};
