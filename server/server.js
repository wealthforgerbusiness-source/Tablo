'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const { createClient } = require('@supabase/supabase-js');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');

const env = process.env;

function fatal(name) {
  console.error(JSON.stringify({ level: 'fatal', msg: 'variable_environnement_invalide', name }));
  process.exit(1);
}

function requireEnv(name, minLength = 1) {
  const value = String(env[name] || '').trim();
  if (value.length < minLength) fatal(name);
  return value;
}

const PORT = Number(env.PORT) || 10000;
const APP_URL = requireEnv('APP_URL').replace(/\/+$/, '');
const SUPABASE_URL = requireEnv('SUPABASE_URL').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = requireEnv('SUPABASE_ANON_KEY');
const SUPABASE_SERVICE_ROLE_KEY = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
const ADMIN_SESSION_SECRET = requireEnv('ADMIN_SESSION_SECRET', 16);
const TOTP_ENCRYPTION_KEY = requireEnv('TOTP_ENCRYPTION_KEY', 16);
const ADMIN_REQUIRE_TOTP = String(env.ADMIN_REQUIRE_TOTP || 'false').trim().toLowerCase() === 'true';
const SUPERADMIN_EMAILS = new Set(
  requireEnv('SUPERADMIN_EMAILS')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean)
);

let appOrigin;
let supabaseHost;
try {
  appOrigin = new URL(APP_URL);
  supabaseHost = new URL(SUPABASE_URL).host;
} catch (error) {
  fatal('APP_URL_ou_SUPABASE_URL');
}
if (!['https:', 'http:'].includes(appOrigin.protocol)) fatal('APP_URL');
const IS_HTTPS = appOrigin.protocol === 'https:';

const SESSION_KEY = crypto.createHash('sha256').update(`session:${ADMIN_SESSION_SECRET}`).digest();
const ENCRYPTION_KEY = crypto.createHash('sha256').update(`totp:${TOTP_ENCRYPTION_KEY}`).digest();

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const DAY_MS = 86400000;
const GRACE_ALERT_DAYS = 3;
const PAYMENT_WINDOW_DAYS = 3;

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
});

const newAnonClient = () =>
  createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
  });

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function log(level, msg, meta) {
  const line = { t: new Date().toISOString(), level, msg };
  if (meta) line.meta = meta;
  (level === 'error' ? console.error : console.log)(JSON.stringify(line));
}

const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

const newToken = () => crypto.randomBytes(24).toString('base64url');

const toCents = (value) => {
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
};

const centsToString = (cents) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

const priceToCents = (price) => toCents(Number(price).toFixed(2));

function subscriptionState(restaurant) {
  if (restaurant.status !== 'approved') return restaurant.status;
  if (restaurant.blocked_manually) return 'blocked';
  if (!restaurant.paid_until) return 'blocked';
  const end = Date.parse(restaurant.paid_until);
  const now = Date.now();
  if (now <= end) return 'active';
  if (now <= end + restaurant.grace_days * DAY_MS) return 'grace';
  return 'blocked';
}

const graceEndsAt = (restaurant) =>
  restaurant.paid_until ? new Date(Date.parse(restaurant.paid_until) + restaurant.grace_days * DAY_MS).toISOString() : null;

function shapeRestaurant(restaurant, isOwner) {
  return {
    id: restaurant.id,
    slug: restaurant.slug,
    name: restaurant.name,
    logoUrl: restaurant.logo_url,
    status: restaurant.status,
    state: subscriptionState(restaurant),
    paidUntil: restaurant.paid_until,
    graceDays: restaurant.grace_days,
    graceEndsAt: graceEndsAt(restaurant),
    blockedManually: restaurant.blocked_manually,
    address: restaurant.address || '',
    phone: restaurant.phone || '',
    contactEmail: restaurant.contact_email || '',
    receiptFooter: restaurant.receipt_footer || '',
    ...(isOwner ? { priceUsd: Number(restaurant.price_usd) } : {})
  };
}

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const txt = (min, max) =>
  z
    .string()
    .transform((value) => value.replace(CONTROL_CHARS, '').trim())
    .pipe(z.string().min(min).max(max));

const uuidSchema = z.string().uuid();
const slugSchema = z.string().regex(SLUG_RE);
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
const emailSchema = z.string().trim().toLowerCase().email().max(254);
const passwordSchema = z
  .string()
  .min(10)
  .max(72)
  .refine((value) => Buffer.byteLength(value) <= 72)
  .refine((value) => /[A-Za-z]/.test(value) && /\d/.test(value));
const moneySchema = z
  .preprocess((value) => (typeof value === 'number' ? String(value) : value), z.string().trim().regex(/^\d{1,7}(\.\d{1,2})?$/))
  .refine((value) => toCents(value) > 0);
const currencySchema = z.enum(['USD', 'CDF']);

const registerSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
    name: txt(2, 80),
    ownerName: txt(1, 80),
    currency: currencySchema.default('USD')
  })
  .strict();

const loginSchema = z.object({ email: emailSchema, password: z.string().min(1).max(72) }).strict();

const joinSchema = z
  .object({
    code: z.string().trim().min(8).max(20),
    email: emailSchema,
    password: passwordSchema,
    name: txt(1, 80)
  })
  .strict();
const menuSchema = z
  .object({
    currency: currencySchema,
    categories: z
      .array(
        z
          .object({
            id: idSchema,
            name: txt(1, 60),
            items: z
              .array(
                z
                  .object({
                    id: idSchema,
                    name: txt(1, 80),
                    description: txt(0, 300).default(''),
                    price: moneySchema,
                    image: z.string().max(500).nullable().default(null),
                    available: z.boolean()
                  })
                  .strict()
              )
              .max(100)
          })
          .strict()
      )
      .max(30)
  })
  .strict();

const orderSchema = z
  .object({
    slug: slugSchema,
    table: z.number().int().min(1).max(999),
    token: z.string().min(32).max(64),
    items: z
      .array(z.object({ id: idSchema, qty: z.number().int().min(1).max(20) }).strict())
      .min(1)
      .max(30),
    note: txt(0, 300).optional()
  })
  .strict();

const imagePrefix = (restaurantId) => `${SUPABASE_URL}/storage/v1/object/public/menu-images/${restaurantId}/`;

function isValidImage(url, restaurantId) {
  if (url === null) return true;
  if (typeof url !== 'string') return false;
  const prefix = imagePrefix(restaurantId);
  if (!url.startsWith(prefix)) return false;
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(url.slice(prefix.length));
}

async function audit(actor, action, restaurantId, meta) {
  const { error } = await db.from('audit_log').insert({
    actor_id: actor ? actor.id : null,
    actor_email: actor ? actor.email : null,
    action,
    restaurant_id: restaurantId || null,
    meta: meta || {}
  });
  if (error) log('error', 'audit_echec', { code: error.code });
}

function encryptText(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map((part) => part.toString('base64')).join('.');
}

function decryptText(payload) {
  const [iv, tag, encrypted] = String(payload)
    .split('.')
    .map((part) => Buffer.from(part, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
}

function signToken(payload, ttlSeconds) {
  const body = Buffer.from(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_KEY).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function readToken(token, purpose) {
  if (typeof token !== 'string' || token.length > 2000) return null;
  const [body, signature] = token.split('.');
  if (!body || !signature) return null;
  const expected = crypto.createHmac('sha256', SESSION_KEY).update(body).digest('base64url');
  if (!safeEqual(signature, expected)) return null;
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch (error) {
    return null;
  }
  if (!payload || payload.purpose !== purpose || typeof payload.exp !== 'number') return null;
  if (payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

const SasPayAdapter = (() => {
  const apiKey = String(env.SASPAY_API_KEY || '').trim();
  const webhookSecret = String(env.SASPAY_WEBHOOK_SECRET || '').trim();
  const baseUrl = apiKey.startsWith('sk_test_') ? 'https://sandbox-api.saspay.me/api/v1' : 'https://api.saspay.me/api/v1';

  async function call(method, route, body) {
    if (!apiKey) throw new HttpError(503, 'Le paiement en ligne n\'est pas encore configuré.');
    let response;
    try {
      response = await fetch(baseUrl + route, {
        method,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(10000)
      });
    } catch (error) {
      throw new HttpError(502, 'Service de paiement injoignable. Réessayez dans un instant.');
    }
    let payload = null;
    try {
      payload = await response.json();
    } catch (error) {
      payload = null;
    }
    if (!response.ok || (payload && payload.success === false)) {
      log('error', 'saspay_erreur', { status: response.status, code: payload && payload.error ? payload.error.code : null });
      if (response.status === 429) throw new HttpError(503, 'Service de paiement saturé. Réessayez dans un instant.');
      throw new HttpError(502, 'Le service de paiement a refusé la demande.');
    }
    if (payload && payload.success === true && payload.data !== undefined) return payload.data;
    return payload;
  }

  return {
    createCheckout({ amount, currency, description, customerEmail, customerName, returnUrl, metadata }) {
      return call('POST', '/checkout-sessions/', {
        amount,
        currency,
        description,
        customer_email: customerEmail,
        customer_name: customerName,
        return_url: returnUrl,
        metadata
      });
    },
    checkoutStatus(checkoutId) {
      if (!UUID_RE.test(checkoutId)) throw new HttpError(400, 'Identifiant de paiement invalide');
      return call('GET', `/checkout-sessions/${checkoutId}/status/`);
    },
    verifyPayment(paymentId) {
      if (!UUID_RE.test(paymentId)) throw new HttpError(400, 'Identifiant de paiement invalide');
      return call('GET', `/payments/${paymentId}/verify/`);
    },
    verifyWebhook(rawBody, signature, timestamp) {
      if (!webhookSecret) return false;
      const seconds = Number(timestamp);
      if (!Number.isInteger(seconds)) return false;
      if (Math.abs(Math.floor(Date.now() / 1000) - seconds) > 300) return false;
      const expected = crypto.createHmac('sha256', webhookSecret).update(`${timestamp}.`).update(rawBody).digest('hex');
      return safeEqual(expected, String(signature || '').toLowerCase());
    },
    isConfigured: () => Boolean(apiKey)
  };
})();

function cdfAmountFor(usdCents) {
  const raw = String(env.CDF_PER_USD || '').trim();
  if (!/^\d{1,6}(\.\d{1,3})?$/.test(raw)) return null;
  const rateMilli = BigInt(Math.round(Number(raw) * 1000));
  const francs = (BigInt(usdCents) * rateMilli + 50000n) / 100000n;
  return `${francs}.00`;
}

async function reconcileRow(row) {
  const status = await SasPayAdapter.checkoutStatus(row.checkout_id);
  const transactionId = status && status.transaction_id;
  if (typeof transactionId !== 'string' || !UUID_RE.test(transactionId)) return { result: 'pending', transactionId: null };

  const transaction = await SasPayAdapter.verifyPayment(transactionId);
  if (transaction.status === 'FAILED') {
    await db
      .from('payments')
      .update({ status: 'FAILED', verified_at: new Date().toISOString() })
      .eq('id', row.id)
      .eq('applied', false);
    return { result: 'failed', transactionId };
  }
  if (transaction.status !== 'SUCCESS') return { result: 'pending', transactionId };

  const expectedCents = priceToCents(row.amount);
  const amountMismatch =
    transaction.requested_amount !== undefined && toCents(transaction.requested_amount) !== expectedCents;
  if (transaction.currency !== row.currency || amountMismatch) {
    await audit(null, 'paiement_incoherent', row.restaurant_id, { paymentId: row.id });
    return { result: 'mismatch', transactionId };
  }

  const { data: claimed, error } = await db
    .from('payments')
    .update({
      status: 'SUCCESS',
      applied: true,
      saspay_payment_id: transactionId,
      net_amount: transaction.net_amount ?? null,
      charged_amount: transaction.debited_amount ?? null,
      verified_at: new Date().toISOString()
    })
    .eq('id', row.id)
    .eq('applied', false)
    .select('id,restaurant_id,period_days')
    .maybeSingle();
  if (error) {
    if (error.code === '23505') return { result: 'duplicate', transactionId };
    throw error;
  }
  if (!claimed) return { result: 'done', transactionId };

  const extension = await db.rpc('extend_subscription', { p_restaurant: claimed.restaurant_id, p_days: claimed.period_days });
  if (extension.error) {
    await db.from('payments').update({ applied: false, status: 'PENDING', saspay_payment_id: null }).eq('id', row.id);
    throw extension.error;
  }
  await audit(null, 'abonnement_paye', claimed.restaurant_id, { paymentId: row.id, currency: row.currency });
  return { result: 'applied', transactionId };
}

async function reconcilePending(restaurantId) {
  const since = new Date(Date.now() - PAYMENT_WINDOW_DAYS * DAY_MS).toISOString();
  let query = db
    .from('payments')
    .select('id,restaurant_id,amount,currency,checkout_id,period_days')
    .eq('status', 'PENDING')
    .eq('source', 'saspay')
    .eq('applied', false)
    .not('checkout_id', 'is', null)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(25);
  if (restaurantId) query = query.eq('restaurant_id', restaurantId);
  const { data, error } = await query;
  if (error) throw error;
  const outcomes = [];
  for (const row of data || []) {
    try {
      outcomes.push(await reconcileRow(row));
    } catch (err) {
      if (err instanceof HttpError) outcomes.push({ result: 'error', transactionId: null });
      else throw err;
    }
  }
  return outcomes;
}

const menuCache = new Map();

async function getPublicMenu(slug) {
  const hit = menuCache.get(slug);
  if (hit && Date.now() - hit.at < 20000) return hit.value;
  const { data, error } = await db.rpc('get_public_menu', { p_slug: slug });
  if (error) throw error;
  if (menuCache.size > 500) menuCache.clear();
  menuCache.set(slug, { at: Date.now(), value: data });
  return data;
}

function slugify(value) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function randomSuffix() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 4; i += 1) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

async function createRestaurantRow(name, ownerId) {
  let base = slugify(name).slice(0, 30).replace(/-+$/g, '');
  if (base.length < 3) base = `${base}resto`.slice(0, 30);
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${randomSuffix()}`;
    const { data, error } = await db.from('restaurants').insert({ slug, name, owner_id: ownerId }).select('id,slug').single();
    if (!error) return data;
    if (error.code !== '23505') throw error;
  }
  throw new HttpError(409, 'Impossible de générer une adresse unique. Modifiez le nom du restaurant.');
}

function isEmailTaken(error) {
  return Boolean(error) && (error.code === 'email_exists' || /already|exists|registered/i.test(String(error.message)));
}

function bearerToken(req) {
  const header = String(req.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

async function authenticate(req) {
  const token = bearerToken(req);
  if (!token || token.length > 4096) throw new HttpError(401, 'Connexion requise');
  const { data, error } = await db.auth.getUser(token);
  if (error || !data || !data.user) throw new HttpError(401, 'Session invalide ou expirée');
  return data.user;
}

const staff = (roles, options = {}) =>
  wrap(async (req, res, next) => {
    const user = await authenticate(req);
    const { data: member, error } = await db
      .from('members')
      .select('id,restaurant_id,user_id,role,display_name,avatar_url,active')
      .eq('user_id', user.id)
      .maybeSingle();
    if (error) throw error;
    if (!member) throw new HttpError(403, 'Aucun restaurant associé à ce compte');
    if (!member.active) throw new HttpError(403, 'Ce compte a été désactivé par le gérant');
    if (!roles.includes(member.role)) throw new HttpError(403, 'Action non autorisée pour votre rôle');
    const { data: restaurant, error: restaurantError } = await db
      .from('restaurants')
      .select('*')
      .eq('id', member.restaurant_id)
      .single();
    if (restaurantError) throw restaurantError;
    const state = subscriptionState(restaurant);
    if (options.write) {
      if (restaurant.status !== 'approved') throw new HttpError(403, 'Votre restaurant est en attente de validation.');
      if (state === 'blocked') {
        throw new HttpError(403, 'Abonnement expiré ou restaurant bloqué : cette action est désactivée. Renouvelez votre abonnement.');
      }
    }
    req.ctx = { user, member, restaurant, state };
    next();
  });

const limiter = (windowMs, limit, extra = {}) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Trop de requêtes. Réessayez dans un instant.' },
    ...extra
  });

const byUser = (req) => (req.ctx && req.ctx.user ? `u:${req.ctx.user.id}` : `i:${req.ip}`);

const rl = {
  global: limiter(60000, 1200),
  webhook: limiter(60000, 120),
  order: limiter(60000, 10),
  // Une limite par commande : les clients d'un même Wi-Fi ne se bloquent pas entre eux.
  track: limiter(60000, 30, { keyGenerator: (req) => `t:${req.ip}:${String(req.params.id || '').slice(0, 64)}` }),
  publicMenu: limiter(60000, 120),
  register: limiter(3600000, 5),
  login: limiter(900000, 10),
  loginEmail: limiter(900000, 8, {
    keyGenerator: (req) => `e:${req.ip || 'noip'}:${String((req.body && req.body.email) || '').toLowerCase().slice(0, 254)}`
  }),
  join: limiter(3600000, 10),
  admin: limiter(900000, 10),
  adminApi: limiter(60000, 120),
  invite: limiter(3600000, 10, { keyGenerator: byUser }),
  upload: limiter(3600000, 40, { keyGenerator: byUser }),
  billing: limiter(600000, 6, { keyGenerator: byUser }),
  billingRefresh: limiter(60000, 20, { keyGenerator: byUser })
};

const templates = new Map();

function loadTemplate(name) {
  if (!templates.has(name)) templates.set(name, fs.readFileSync(path.join(PUBLIC_DIR, name), 'utf8'));
  return templates.get(name);
}

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const pageHandler = (name) =>
  wrap(async (req, res) => {
    let html;
    try {
      html = loadTemplate(name);
    } catch (error) {
      res.status(404).type('text/plain').send('Page introuvable');
      return;
    }
    let title = 'Tablo';
    let description = 'Menu, commandes et caisse pour restaurants. Scannez le QR code de votre table.';
    let image = `${APP_URL}/icons/og-image.png`;
    let pageUrl = `${APP_URL}/`;
    if (name === 'index.html' && typeof req.query.r === 'string' && SLUG_RE.test(req.query.r)) {
      const info = await getPublicMenu(req.query.r).catch(() => null);
      if (info && info.name) {
        title = `${info.name} - Menu`;
        description = `Consultez le menu de ${info.name} et commandez depuis votre table.`;
        pageUrl = `${APP_URL}/?r=${req.query.r}`;
        if (info.logo_url && String(info.logo_url).startsWith(`${SUPABASE_URL}/storage/`)) image = info.logo_url;
      }
    }
    const output = html
      .replaceAll('%%SUPPORT_PHONE%%', escapeHtml(String(env.SUPPORT_PHONE || '').replace(/[^+\d]/g, '')))
      .replaceAll('%%APP_URL%%', escapeHtml(APP_URL))
      .replaceAll('%%OG_TITLE%%', escapeHtml(title))
      .replaceAll('%%OG_DESCRIPTION%%', escapeHtml(description))
      .replaceAll('%%OG_IMAGE%%', escapeHtml(image))
      .replaceAll('%%OG_URL%%', escapeHtml(pageUrl));
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' }).send(output);
  });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const cspDirectives = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'"],
  'img-src': ["'self'", 'data:', `https://${supabaseHost}`],
  'font-src': ["'self'"],
  'connect-src': ["'self'", `https://${supabaseHost}`, `wss://${supabaseHost}`],
  'media-src': ["'self'"],
  'manifest-src': ["'self'"],
  'worker-src': ["'self'"],
  'object-src': ["'none'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'none'"]
};
if (IS_HTTPS) cspDirectives['upgrade-insecure-requests'] = [];

app.use(
  helmet({
    contentSecurityPolicy: { useDefaults: false, directives: cspDirectives },
    hsts: IS_HTTPS ? { maxAge: 31536000, includeSubDomains: true } : false,
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    crossOriginEmbedderPolicy: false
  })
);

app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  next();
});

app.use((req, res, next) => {
  const started = Date.now();
  res.on('finish', () => {
    if (req.path === '/health') return;
    log('info', 'http', { m: req.method, p: req.path.slice(0, 120), s: res.statusCode, ms: Date.now() - started });
  });
  next();
});

app.get('/health', (req, res) => {
  res.set('Cache-Control', 'no-store').json({ ok: true });
});

app.post(
  '/api/webhooks/saspay',
  rl.webhook,
  express.raw({ type: '*/*', limit: '100kb' }),
  wrap(async (req, res) => {
    if (!Buffer.isBuffer(req.body)) throw new HttpError(400, 'Requête invalide');
    if (!SasPayAdapter.verifyWebhook(req.body, req.get('x-webhook-signature'), req.get('x-webhook-timestamp'))) {
      throw new HttpError(401, 'Signature invalide');
    }
    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch (error) {
      throw new HttpError(400, 'Requête invalide');
    }
    const type = event && typeof event.event === 'string' ? event.event.slice(0, 100) : '';
    const transactionId = event && event.data && typeof event.data.id === 'string' ? event.data.id : '';
    if (!['transaction.success', 'transaction.failed'].includes(type) || !UUID_RE.test(transactionId)) {
      res.status(200).json({ received: true });
      return;
    }
    const eventKey = `${type}:${transactionId}`;
    const inserted = await db
      .from('webhook_events')
      .insert({ event_key: eventKey, event_type: type, payload: { id: transactionId } });
    if (inserted.error) {
      if (inserted.error.code === '23505') {
        res.status(200).json({ received: true, duplicate: true });
        return;
      }
      throw inserted.error;
    }
    try {
      const outcomes = await reconcilePending();
      const stillPending = outcomes.some((item) => item.transactionId === transactionId && item.result === 'pending');
      if (stillPending) throw new HttpError(503, 'Paiement en cours de confirmation');
    } catch (error) {
      await db.from('webhook_events').delete().eq('event_key', eventKey);
      throw error;
    }
    res.status(200).json({ received: true });
  })
);
app.use(
  '/api',
  cors({
    origin: APP_URL,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Admin-Session'],
    maxAge: 600
  })
);
app.use('/api', rl.global);

const smallJson = express.json({ limit: '32kb', strict: true });
const menuJson = express.json({ limit: '420kb', strict: true });
app.use('/api', (req, res, next) => (req.path === '/menu' ? menuJson : smallJson)(req, res, next));

app.get('/api/config', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300').json({
    supabaseUrl: SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    adminRequireTotp: ADMIN_REQUIRE_TOTP
  });
});

app.get(
  '/api/public/menu/:slug',
  rl.publicMenu,
  wrap(async (req, res) => {
    const slug = slugSchema.parse(req.params.slug);
    const data = await getPublicMenu(slug);
    if (!data) throw new HttpError(404, 'Restaurant introuvable');
    res.set('Cache-Control', 'public, max-age=10').json(data);
  })
);

app.post(
  '/api/orders',
  rl.order,
  wrap(async (req, res) => {
    const body = orderSchema.parse(req.body);
    const { data: restaurant, error } = await db
      .from('restaurants')
      .select('id,slug,name,status,paid_until,grace_days,blocked_manually')
      .eq('slug', body.slug)
      .maybeSingle();
    if (error) throw error;
    if (!restaurant || restaurant.status !== 'approved') throw new HttpError(404, 'Restaurant introuvable');
    if (subscriptionState(restaurant) === 'blocked') {
      throw new HttpError(403, 'Restaurant momentanément indisponible pour commander');
    }

    const { data: table, error: tableError } = await db
      .from('restaurant_tables')
      .select('token,active')
      .eq('restaurant_id', restaurant.id)
      .eq('number', body.table)
      .maybeSingle();
    if (tableError) throw tableError;
    if (!table || !table.active || !safeEqual(table.token, body.token)) {
      throw new HttpError(403, 'QR code invalide. Scannez à nouveau le code de votre table.');
    }

    const since = new Date(Date.now() - 60000).toISOString();
    const [tableRecent, tableOpen, restaurantRecent] = await Promise.all([
      db
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('restaurant_id', restaurant.id)
        .eq('table_number', body.table)
        .gte('created_at', since),
      db
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('restaurant_id', restaurant.id)
        .eq('table_number', body.table)
        .neq('status', 'delivered'),
      db
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('restaurant_id', restaurant.id)
        .gte('created_at', since)
    ]);
    if (tableRecent.error || tableOpen.error || restaurantRecent.error) throw tableRecent.error || tableOpen.error || restaurantRecent.error;
    if (tableRecent.count >= 3) throw new HttpError(429, 'Trop de commandes pour cette table. Patientez une minute.');
    if (tableOpen.count >= 12) throw new HttpError(429, 'Trop de commandes en attente pour cette table.');
    if (restaurantRecent.count >= 60) throw new HttpError(429, 'Le restaurant reçoit trop de commandes. Réessayez dans un instant.');

    const { data: menuRow, error: menuError } = await db
      .from('menus')
      .select('data')
      .eq('restaurant_id', restaurant.id)
      .maybeSingle();
    if (menuError) throw menuError;
    const menu = menuRow && menuRow.data ? menuRow.data : { categories: [] };
    const index = new Map();
    for (const category of menu.categories || []) {
      for (const item of category.items || []) index.set(item.id, item);
    }

    const seen = new Set();
    const lines = [];
    let totalCents = 0;
    for (const requested of body.items) {
      if (seen.has(requested.id)) throw new HttpError(400, 'Article en double dans la commande');
      seen.add(requested.id);
      const item = index.get(requested.id);
      if (!item) throw new HttpError(400, 'Un article de votre panier n\'existe plus. Actualisez le menu.');
      if (!item.available) throw new HttpError(409, `"${item.name}" n'est plus disponible.`);
      const unit = toCents(item.price);
      totalCents += unit * requested.qty;
      lines.push({ id: item.id, name: item.name, price: centsToString(unit), qty: requested.qty });
    }
    if (totalCents <= 0 || totalCents >= 10000000000) throw new HttpError(400, 'Montant de commande invalide');

    const trackingToken = newToken();
    const created = await db.rpc('create_order', {
      p_restaurant: restaurant.id,
      p_table: body.table,
      p_items: lines,
      p_total: centsToString(totalCents),
      p_note: body.note ? body.note : null,
      p_tracking_hash: sha256(trackingToken)
    });
    if (created.error) throw created.error;
    res.status(201).json({
      orderId: created.data,
      trackingToken,
      total: centsToString(totalCents),
      currency: menu.currency || 'USD'
    });
  })
);

app.get(
  '/api/orders/:id/status',
  rl.track,
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const key = z.string().min(20).max(80).parse(req.query.k);
    const { data, error } = await db.from('orders').select('status,paid,tracking_hash').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!data || !safeEqual(data.tracking_hash, sha256(key))) throw new HttpError(404, 'Commande introuvable');
    res.set('Cache-Control', 'no-store').json({ status: data.status, paid: data.paid });
  })
);

app.post(
  '/api/auth/register',
  rl.register,
  wrap(async (req, res) => {
    const body = registerSchema.parse(req.body);
    if (SUPERADMIN_EMAILS.has(body.email)) throw new HttpError(403, 'Cette adresse e-mail ne peut pas être utilisée ici.');
    const created = await db.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true,
      user_metadata: { name: body.ownerName }
    });
    if (created.error) {
      if (isEmailTaken(created.error)) throw new HttpError(409, 'Cette adresse e-mail est déjà utilisée.');
      log('error', 'inscription_utilisateur_echec', { code: created.error.code });
      throw new HttpError(400, 'Impossible de créer le compte. Vérifiez les informations saisies.');
    }
    const userId = created.data.user.id;
    let restaurantId = null;
    try {
      const restaurant = await createRestaurantRow(body.name, userId);
      restaurantId = restaurant.id;
      const member = await db
        .from('members')
        .insert({ restaurant_id: restaurant.id, user_id: userId, role: 'owner', display_name: body.ownerName, email: body.email });
      if (member.error) throw member.error;
      const menu = await db.from('menus').insert({ restaurant_id: restaurant.id, data: { currency: body.currency, categories: [] } });
      if (menu.error) throw menu.error;
      await audit({ id: userId, email: body.email }, 'restaurant_inscrit', restaurant.id, {});
      res.status(201).json({ ok: true, slug: restaurant.slug });
    } catch (error) {
      if (restaurantId) await db.from('restaurants').delete().eq('id', restaurantId);
      await db.auth.admin.deleteUser(userId);
      throw error;
    }
  })
);

app.post(
  '/api/auth/login',
  rl.login,
  rl.loginEmail,
  wrap(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const { data, error } = await newAnonClient().auth.signInWithPassword({ email: body.email, password: body.password });
    if (error || !data || !data.session) throw new HttpError(401, 'E-mail ou mot de passe incorrect');
    res.set('Cache-Control', 'no-store').json({
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresAt: data.session.expires_at
    });
  })
);

app.post(
  '/api/auth/join',
  rl.join,
  wrap(async (req, res) => {
    const body = joinSchema.parse(req.body);
    if (SUPERADMIN_EMAILS.has(body.email)) throw new HttpError(403, 'Cette adresse e-mail ne peut pas être utilisée ici.');
    const codeHash = sha256(body.code.toUpperCase().replace(/[^A-Z0-9]/g, ''));
    const { data: invitation, error } = await db
      .from('invitations')
      .update({ used_at: new Date().toISOString() })
      .eq('code_hash', codeHash)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString())
      .select('id,restaurant_id,role')
      .maybeSingle();
    if (error) throw error;
    if (!invitation) throw new HttpError(400, 'Code d\'invitation invalide ou expiré.');

    const release = () => db.from('invitations').update({ used_at: null, used_by: null }).eq('id', invitation.id);
    const created = await db.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true,
      user_metadata: { name: body.name }
    });
    if (created.error) {
      await release();
      if (isEmailTaken(created.error)) throw new HttpError(409, 'Cette adresse e-mail est déjà utilisée.');
      throw new HttpError(400, 'Impossible de créer le compte. Vérifiez les informations saisies.');
    }
    const userId = created.data.user.id;
    const member = await db.from('members').insert({
      restaurant_id: invitation.restaurant_id,
      user_id: userId,
      role: invitation.role,
      display_name: body.name,
      email: body.email
    });
    if (member.error) {
      await db.auth.admin.deleteUser(userId);
      await release();
      throw member.error;
    }
    await db.from('invitations').update({ used_by: userId }).eq('id', invitation.id);
    await audit({ id: userId, email: body.email }, 'invitation_acceptee', invitation.restaurant_id, { role: invitation.role });
    res.status(201).json({ ok: true });
  })
);

app.get(
  '/api/me',
  staff(['owner', 'waiter', 'kitchen']),
  wrap(async (req, res) => {
    const { user, member, restaurant } = req.ctx;
    res.set('Cache-Control', 'no-store').json({
      user: { id: user.id, email: user.email },
      member: {
        role: member.role,
        displayName: member.display_name,
        avatarUrl: member.avatar_url || null
      },
      restaurant: shapeRestaurant(restaurant, member.role === 'owner')
    });
  })
);

const mePatchSchema = z
  .object({
    displayName: txt(1, 80).optional(),
    avatarUrl: z.string().max(500).nullable().optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0);

app.patch(
  '/api/me',
  staff(['owner', 'waiter', 'kitchen']),
  smallJson,
  wrap(async (req, res) => {
    const body = mePatchSchema.parse(req.body);
    const { member, restaurant } = req.ctx;
    const patch = {};
    if (body.displayName !== undefined) patch.display_name = body.displayName;
    if (body.avatarUrl !== undefined) {
      if (!isValidImage(body.avatarUrl, restaurant.id)) throw new HttpError(400, 'Image invalide');
      patch.avatar_url = body.avatarUrl;
    }
    const { data, error } = await db
      .from('members')
      .update(patch)
      .eq('id', member.id)
      .eq('restaurant_id', restaurant.id)
      .select('role,display_name,avatar_url')
      .single();
    if (error) throw error;
    res.set('Cache-Control', 'no-store').json({
      member: {
        role: data.role,
        displayName: data.display_name,
        avatarUrl: data.avatar_url || null
      }
    });
  })
);

app.patch(
  '/api/restaurant',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const body = z
      .object({ name: txt(2, 80).optional(), logoUrl: z.string().max(500).nullable().optional() })
      .strict()
      .refine((value) => Object.keys(value).length > 0)
      .parse(req.body);
    const rid = req.ctx.restaurant.id;
    const update = {};
    if (body.name !== undefined) update.name = body.name;
    if (body.logoUrl !== undefined) {
      if (!isValidImage(body.logoUrl, rid)) throw new HttpError(400, 'Image invalide');
      update.logo_url = body.logoUrl;
    }
    const { error } = await db.from('restaurants').update(update).eq('id', rid);
    if (error) throw error;
    menuCache.delete(req.ctx.restaurant.slug);
    res.json({ ok: true });
  })
);

app.put(
  '/api/menu',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const menu = menuSchema.parse(req.body);
    const restaurant = req.ctx.restaurant;
    const ids = new Set();
    let itemCount = 0;
    const normalized = {
      currency: menu.currency,
      categories: menu.categories.map((category) => {
        if (ids.has(category.id)) throw new HttpError(400, 'Identifiants en double dans le menu');
        ids.add(category.id);
        return {
          id: category.id,
          name: category.name,
          items: category.items.map((item) => {
            if (ids.has(item.id)) throw new HttpError(400, 'Identifiants en double dans le menu');
            ids.add(item.id);
            itemCount += 1;
            if (!isValidImage(item.image, restaurant.id)) throw new HttpError(400, 'Image de plat invalide');
            return {
              id: item.id,
              name: item.name,
              description: item.description,
              price: centsToString(toCents(item.price)),
              image: item.image,
              available: item.available
            };
          })
        };
      })
    };
    if (itemCount > 400) throw new HttpError(400, 'Maximum 400 plats par menu');
    const { data: current } = await db.from('menus').select('version').eq('restaurant_id', restaurant.id).maybeSingle();
    const { error } = await db
      .from('menus')
      .upsert({ restaurant_id: restaurant.id, data: normalized, version: ((current && current.version) || 0) + 1 }, { onConflict: 'restaurant_id' });
    if (error) throw error;
    menuCache.delete(restaurant.slug);
    res.json({ ok: true });
  })
);

app.post(
  '/api/uploads/sign',
  staff(['owner'], { write: true }),
  rl.upload,
  wrap(async (req, res) => {
    const body = z.object({ contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']) }).strict().parse(req.body);
    const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[body.contentType];
    const objectPath = `${req.ctx.restaurant.id}/${crypto.randomUUID()}.${extension}`;
    const { data, error } = await db.storage.from('menu-images').createSignedUploadUrl(objectPath);
    if (error || !data) throw error || new HttpError(502, 'Envoi d\'image indisponible');
    res.json({
      path: objectPath,
      token: data.token,
      signedUrl: data.signedUrl,
      publicUrl: `${SUPABASE_URL}/storage/v1/object/public/menu-images/${objectPath}`
    });
  })
);

app.patch(
  '/api/orders/:id/status',
  staff(['owner', 'waiter', 'kitchen'], { write: true }),
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = z.object({ status: z.enum(['preparing', 'delivered']) }).strict().parse(req.body);
    const rules = {
      preparing: { roles: ['kitchen', 'owner'], from: ['new'] },
      delivered: { roles: ['waiter', 'owner'], from: ['new', 'preparing'] }
    };
    const rule = rules[body.status];
    if (!rule.roles.includes(req.ctx.member.role)) throw new HttpError(403, 'Action non autorisée pour votre rôle');
    const { data, error } = await db
      .from('orders')
      .update({ status: body.status })
      .eq('id', id)
      .eq('restaurant_id', req.ctx.restaurant.id)
      .in('status', rule.from)
      .select('id,status')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(409, 'Cette commande a déjà changé d\'état. Actualisez la liste.');
    res.json({ ok: true, status: data.status });
  })
);

app.post(
  '/api/tables/:number/pay',
  staff(['owner', 'waiter'], { write: true }),
  wrap(async (req, res) => {
    const number = z.coerce.number().int().min(1).max(999).parse(req.params.number);
    const { error } = await db.rpc('mark_table_paid', { p_restaurant: req.ctx.restaurant.id, p_table: number });
    if (error) throw error;
    res.json({ ok: true });
  })
);

app.get(
  '/api/tables',
  staff(['owner']),
  wrap(async (req, res) => {
    const { data, error } = await db
      .from('restaurant_tables')
      .select('number,label,active,created_at')
      .eq('restaurant_id', req.ctx.restaurant.id)
      .order('number', { ascending: true });
    if (error) throw error;
    res.json({ tables: data });
  })
);

app.post(
  '/api/tables',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const body = z.object({ count: z.number().int().min(1).max(50) }).strict().parse(req.body);
    const rid = req.ctx.restaurant.id;
    const { data: last, error } = await db
      .from('restaurant_tables')
      .select('number')
      .eq('restaurant_id', rid)
      .order('number', { ascending: false })
      .limit(1);
    if (error) throw error;
    const start = ((last && last[0] && last[0].number) || 0) + 1;
    if (start + body.count - 1 > 200) throw new HttpError(400, 'Maximum 200 tables par restaurant');
    const rows = Array.from({ length: body.count }, (_, i) => ({ restaurant_id: rid, number: start + i, token: newToken() }));
    const inserted = await db.from('restaurant_tables').insert(rows).select('number,label,active,created_at');
    if (inserted.error) throw inserted.error;
    res.status(201).json({ tables: inserted.data });
  })
);

app.patch(
  '/api/tables/:number',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const number = z.coerce.number().int().min(1).max(999).parse(req.params.number);
    const body = z
      .object({ label: txt(0, 40).optional(), active: z.boolean().optional() })
      .strict()
      .refine((value) => Object.keys(value).length > 0)
      .parse(req.body);
    const update = {};
    if (body.label !== undefined) update.label = body.label || null;
    if (body.active !== undefined) update.active = body.active;
    const { data, error } = await db
      .from('restaurant_tables')
      .update(update)
      .eq('restaurant_id', req.ctx.restaurant.id)
      .eq('number', number)
      .select('number')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Table introuvable');
    res.json({ ok: true });
  })
);

app.delete(
  '/api/tables/:number',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const number = z.coerce.number().int().min(1).max(999).parse(req.params.number);
    const { error } = await db.from('restaurant_tables').delete().eq('restaurant_id', req.ctx.restaurant.id).eq('number', number);
    if (error) throw error;
    res.json({ ok: true });
  })
);

app.post(
  '/api/tables/:number/regenerate',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const number = z.coerce.number().int().min(1).max(999).parse(req.params.number);
    const { data, error } = await db
      .from('restaurant_tables')
      .update({ token: newToken() })
      .eq('restaurant_id', req.ctx.restaurant.id)
      .eq('number', number)
      .select('number')
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Table introuvable');
    await audit(req.ctx.user, 'table_jeton_regenere', req.ctx.restaurant.id, { table: number });
    res.json({ ok: true });
  })
);

app.get(
  '/api/tables/:number/qr',
  staff(['owner']),
  wrap(async (req, res) => {
    const number = z.coerce.number().int().min(1).max(999).parse(req.params.number);
    const { data, error } = await db
      .from('restaurant_tables')
      .select('token')
      .eq('restaurant_id', req.ctx.restaurant.id)
      .eq('number', number)
      .maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Table introuvable');
    const url = `${APP_URL}/?r=${req.ctx.restaurant.slug}&t=${number}&k=${data.token}`;
    const png = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 2, width: 768 });
    res.set('Cache-Control', 'no-store').json({ url, png, filename: `table-${number}.png` });
  })
);

app.get(
  '/api/team',
  staff(['owner']),
  wrap(async (req, res) => {
    const rid = req.ctx.restaurant.id;
    const [members, invitations] = await Promise.all([
      db.from('members').select('user_id,role,display_name,email,active,created_at').eq('restaurant_id', rid).order('created_at', { ascending: true }),
      db
        .from('invitations')
        .select('id,role,expires_at,created_at')
        .eq('restaurant_id', rid)
        .is('used_at', null)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
    ]);
    if (members.error) throw members.error;
    if (invitations.error) throw invitations.error;
    res.json({ members: members.data, invitations: invitations.data });
  })
);

app.post(
  '/api/team/invitations',
  staff(['owner'], { write: true }),
  rl.invite,
  wrap(async (req, res) => {
    const body = z.object({ role: z.enum(['waiter', 'kitchen']) }).strict().parse(req.body);
    const rid = req.ctx.restaurant.id;
    await db.from('invitations').delete().eq('restaurant_id', rid).lt('expires_at', new Date().toISOString());
    const pending = await db
      .from('invitations')
      .select('id', { count: 'exact', head: true })
      .eq('restaurant_id', rid)
      .is('used_at', null);
    if (pending.error) throw pending.error;
    if (pending.count >= 20) throw new HttpError(429, 'Trop d\'invitations en attente. Supprimez-en avant d\'en créer.');
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 12; i += 1) code += alphabet[crypto.randomInt(alphabet.length)];
    const expiresAt = new Date(Date.now() + 48 * 3600000).toISOString();
    const { error } = await db.from('invitations').insert({
      restaurant_id: rid,
      code_hash: sha256(code),
      role: body.role,
      expires_at: expiresAt,
      created_by: req.ctx.user.id
    });
    if (error) throw error;
    await audit(req.ctx.user, 'invitation_creee', rid, { role: body.role });
    res.status(201).set('Cache-Control', 'no-store').json({ code: `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`, role: body.role, expiresAt });
  })
);

app.delete(
  '/api/team/invitations/:id',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { error } = await db.from('invitations').delete().eq('id', id).eq('restaurant_id', req.ctx.restaurant.id);
    if (error) throw error;
    res.json({ ok: true });
  })
);

app.patch(
  '/api/team/members/:userId',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const userId = uuidSchema.parse(req.params.userId);
    const body = z.object({ active: z.boolean() }).strict().parse(req.body);
    const { data: target, error } = await db
      .from('members')
      .select('user_id,role')
      .eq('user_id', userId)
      .eq('restaurant_id', req.ctx.restaurant.id)
      .maybeSingle();
    if (error) throw error;
    if (!target) throw new HttpError(404, 'Membre introuvable');
    if (target.role === 'owner') throw new HttpError(400, 'Le compte gérant ne peut pas être modifié ici');
    const updated = await db.from('members').update({ active: body.active }).eq('user_id', userId);
    if (updated.error) throw updated.error;
    await db.auth.admin.updateUserById(userId, { ban_duration: body.active ? 'none' : '876000h' });
    await audit(req.ctx.user, body.active ? 'membre_reactive' : 'membre_desactive', req.ctx.restaurant.id, { userId });
    res.json({ ok: true });
  })
);

app.delete(
  '/api/team/members/:userId',
  staff(['owner'], { write: true }),
  wrap(async (req, res) => {
    const userId = uuidSchema.parse(req.params.userId);
    const { data: target, error } = await db
      .from('members')
      .select('user_id,role')
      .eq('user_id', userId)
      .eq('restaurant_id', req.ctx.restaurant.id)
      .maybeSingle();
    if (error) throw error;
    if (!target) throw new HttpError(404, 'Membre introuvable');
    if (target.role === 'owner') throw new HttpError(400, 'Le compte gérant ne peut pas être supprimé ici');
    const removed = await db.from('members').delete().eq('user_id', userId);
    if (removed.error) throw removed.error;
    await db.auth.admin.deleteUser(userId);
    await audit(req.ctx.user, 'membre_supprime', req.ctx.restaurant.id, { userId });
    res.json({ ok: true });
  })
);

app.get(
  '/api/billing',
  staff(['owner']),
  wrap(async (req, res) => {
    const restaurant = req.ctx.restaurant;
    const { data, error } = await db
      .from('payments')
      .select('amount,currency,status,source,period_days,created_at')
      .eq('restaurant_id', restaurant.id)
      .order('created_at', { ascending: false })
      .limit(12);
    if (error) throw error;
    res.set('Cache-Control', 'no-store').json({
      priceUsd: Number(restaurant.price_usd),
      state: req.ctx.state,
      paidUntil: restaurant.paid_until,
      graceEndsAt: graceEndsAt(restaurant),
      currencies: cdfAmountFor(100) ? ['USD', 'CDF'] : ['USD'],
      paymentsEnabled: SasPayAdapter.isConfigured(),
      payments: data
    });
  })
);

app.post(
  '/api/billing/checkout',
  staff(['owner']),
  rl.billing,
  wrap(async (req, res) => {
    const body = z.object({ currency: currencySchema.default('USD') }).strict().parse(req.body || {});
    const restaurant = req.ctx.restaurant;
    if (restaurant.status !== 'approved') throw new HttpError(403, 'Votre restaurant doit d\'abord être validé.');
    const usdCents = priceToCents(restaurant.price_usd);
    if (usdCents <= 0) throw new HttpError(400, 'Aucun montant d\'abonnement n\'est défini pour votre restaurant. Contactez le support.');
    let amount = centsToString(usdCents);
    if (body.currency === 'CDF') {
      amount = cdfAmountFor(usdCents);
      if (!amount) throw new HttpError(400, 'Le paiement en francs congolais n\'est pas disponible pour le moment.');
    }
    const { data: payment, error } = await db
      .from('payments')
      .insert({
        restaurant_id: restaurant.id,
        source: 'saspay',
        amount,
        currency: body.currency,
        status: 'PENDING',
        period_days: 30,
        idempotency_key: crypto.randomUUID(),
        created_by: req.ctx.user.id
      })
      .select('id')
      .single();
    if (error) throw error;
    try {
      const checkout = await SasPayAdapter.createCheckout({
        amount,
        currency: body.currency,
        description: `Abonnement mensuel Tablo - ${restaurant.name}`.slice(0, 120),
        customerEmail: req.ctx.user.email,
        customerName: req.ctx.member.display_name,
        returnUrl: `${APP_URL}/app.html?paid=1`,
        metadata: { restaurant_id: restaurant.id, payment_id: payment.id }
      });
      let checkoutUrl;
      try {
        checkoutUrl = new URL(checkout.checkout_url);
      } catch (parseError) {
        throw new HttpError(502, 'Le service de paiement a renvoyé une réponse invalide.');
      }
      if (checkoutUrl.protocol !== 'https:' || !/(^|\.)saspay\.me$/.test(checkoutUrl.hostname) || !UUID_RE.test(String(checkout.id))) {
        throw new HttpError(502, 'Le service de paiement a renvoyé une réponse invalide.');
      }
      const saved = await db.from('payments').update({ checkout_id: checkout.id }).eq('id', payment.id);
      if (saved.error) throw saved.error;
      res.json({ checkoutUrl: checkoutUrl.toString() });
    } catch (err) {
      await db.from('payments').update({ status: 'FAILED' }).eq('id', payment.id).eq('applied', false);
      throw err;
    }
  })
);

app.post(
  '/api/billing/refresh',
  staff(['owner']),
  rl.billingRefresh,
  wrap(async (req, res) => {
    await reconcilePending(req.ctx.restaurant.id);
    const { data, error } = await db.from('restaurants').select('*').eq('id', req.ctx.restaurant.id).single();
    if (error) throw error;
    const confirmed = await db
      .from('payments')
      .select('id')
      .eq('restaurant_id', req.ctx.restaurant.id)
      .eq('status', 'SUCCESS')
      .eq('applied', true)
      .gte('verified_at', new Date(Date.now() - 15 * 60000).toISOString())
      .limit(1);
    if (confirmed.error) throw confirmed.error;
    res.set('Cache-Control', 'no-store').json({
      restaurant: shapeRestaurant(data, true),
      paymentConfirmed: confirmed.data.length > 0
    });
  })
);
const pendingStaffOrders = new Set();

app.post(
  '/api/staff/orders',
  staff(['owner', 'waiter'], { write: true }),
  limiter(60000, 30, { keyGenerator: byUser }),
  smallJson,
  wrap(async (req, res) => {
    const body = z
      .object({ table: orderSchema.shape.table, items: orderSchema.shape.items, note: orderSchema.shape.note, clientId: uuidSchema.optional() })
      .strict()
      .parse(req.body);
    const rid = req.ctx.restaurant.id;
    const trackingSecret = body.clientId
      ? crypto.createHmac('sha256', SESSION_KEY).update(`offline:${rid}:${body.clientId}`).digest('base64url')
      : newToken();
    const trackingHash = sha256(trackingSecret);
    if (body.clientId) {
      if (pendingStaffOrders.has(trackingHash)) throw new HttpError(503, 'Commande en cours d\'enregistrement.');
      pendingStaffOrders.add(trackingHash);
      res.once('close', () => pendingStaffOrders.delete(trackingHash));
      const existing = await db
        .from('orders')
        .select('id,table_number,items,total,note,paid,created_at')
        .eq('restaurant_id', rid)
        .eq('tracking_hash', trackingHash)
        .limit(1)
        .maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        res.status(200).json(existing.data);
        return;
      }
    }
    const { data: row, error } = await db.from('menus').select('data').eq('restaurant_id', rid).maybeSingle();
    if (error) throw error;
    const index = new Map();
    for (const category of (row && row.data && row.data.categories) || []) {
      for (const item of category.items || []) index.set(item.id, item);
    }
    const lines = [];
    let totalCents = 0;
    const seen = new Set();
    for (const requested of body.items) {
      const item = index.get(requested.id);
      if (!item || !item.available || seen.has(requested.id)) throw new HttpError(409, 'Un article n\'est plus disponible.');
      seen.add(requested.id);
      const unit = toCents(item.price);
      totalCents += unit * requested.qty;
      lines.push({ id: item.id, name: item.name, price: centsToString(unit), qty: requested.qty });
    }
    if (totalCents <= 0 || totalCents >= 10000000000) throw new HttpError(400, 'Montant de commande invalide');
    const created = await db.rpc('create_order', {
      p_restaurant: rid,
      p_table: body.table,
      p_items: lines,
      p_total: centsToString(totalCents),
      p_note: body.note || null,
      p_tracking_hash: trackingHash
    });
    if (created.error) throw created.error;
    res.status(201).json({ id: created.data, table_number: body.table, items: lines, total: centsToString(totalCents), note: body.note || null, paid: false, created_at: new Date().toISOString() });
  })
);

app.post(
  '/api/staff/orders/:id/remove',
  staff(['owner', 'waiter'], { write: true }),
  limiter(60000, 40, { keyGenerator: byUser }),
  smallJson,
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = z
      .object({ index: z.number().int().min(0).max(49).nullable(), count: z.number().int().min(1).max(50) })
      .strict()
      .parse(req.body);
    const { member, restaurant, user } = req.ctx;
    const { data: order, error } = await db
      .from('orders')
      .select('day,paid,items,total,table_number')
      .eq('id', id)
      .eq('restaurant_id', restaurant.id)
      .maybeSingle();
    if (error) throw error;
    if (!order) throw new HttpError(404, 'Commande introuvable');
    const today = new Date(Date.now() + 3600000).toISOString().slice(0, 10);
    if (member.role !== 'owner' && (order.paid || order.day !== today)) {
      throw new HttpError(403, 'Seul le gérant peut supprimer une vente payée ou ancienne.');
    }
    const result = await db.rpc('remove_order', { p_restaurant: restaurant.id, p_order: id, p_index: body.index, p_count: body.count });
    if (result.error) throw new HttpError(409, 'La commande a changé. Actualisez la liste.');
    await audit(user, 'order.remove', restaurant.id, { orderId: id, index: body.index, before: order });
    res.json({ ok: true });
  })
);

app.patch(
  '/api/restaurant/infos',
  staff(['owner'], { write: true }),
  smallJson,
  wrap(async (req, res) => {
    const body = z
      .object({ address: txt(0, 200), phone: txt(0, 60), contactEmail: z.union([z.literal(''), emailSchema]), receiptFooter: txt(0, 160) })
      .strict()
      .parse(req.body);
    const { error } = await db
      .from('restaurants')
      .update({ address: body.address || null, phone: body.phone || null, contact_email: body.contactEmail || null, receipt_footer: body.receiptFooter || null })
      .eq('id', req.ctx.restaurant.id);
    if (error) throw error;
    res.json({ ok: true });
  })
);

app.get(
  '/api/sales',
  staff(['owner']),
  wrap(async (req, res) => {
    const query = z
      .object({
        month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      })
      .strict()
      .parse(req.query);
    const [year, month] = query.month.split('-').map(Number);
    const from = new Date(Date.UTC(year, month - 1, 1, -1, 0, 0)).toISOString();
    const to = new Date(Date.UTC(year, month, 1, -1, 0, 0)).toISOString();
    const { data, error } = await db
      .from('orders')
      .select('id,table_number,items,total,paid,created_at')
      .eq('restaurant_id', req.ctx.restaurant.id)
      .gte('created_at', from)
      .lt('created_at', to)
      .limit(10000);
    if (error) throw error;
    const map = new Map();
    let ordersCount = 0;
    let totalAmount = 0;
    let paidAmount = 0;
    const days = new Map();
    for (const order of data || []) {
      ordersCount += 1;
      const orderTotal = Number(order.total) || 0;
      totalAmount += orderTotal;
      if (order.paid) paidAmount += orderTotal;
      const items = Array.isArray(order.items) ? order.items : [];
      const date = new Date(Date.parse(order.created_at) + 3600000).toISOString().slice(0, 10);
      const day = days.get(date) || { date, orders: 0, total: 0, dishes: {}, list: [] };
      day.list.push({ id: order.id, table_number: order.table_number, items, total: order.total, paid: order.paid, created_at: order.created_at });
      day.orders += 1;
      day.total = Math.round((day.total + orderTotal) * 100) / 100;
      for (const item of items) {
        const dish = String((item && item.name) || 'Article').trim();
        day.dishes[dish] = (Object.hasOwn(day.dishes, dish) ? day.dishes[dish] : 0) + (Number(item && item.qty) || 0);
      }
      days.set(date, day);
      for (const item of items) {
        const name = String((item && item.name) || 'Article').trim();
        const qty = Math.max(0, Number(item && item.qty) || 0);
        const price = Number(item && item.price) || 0;
        const revenue = Math.round(qty * price * 100) / 100;
        const current = map.get(name) || { name, qty: 0, revenue: 0 };
        current.qty += qty;
        current.revenue = Math.round((current.revenue + revenue) * 100) / 100;
        map.set(name, current);
      }
    }
    const items = Array.from(map.values()).sort((a, b) => b.revenue - a.revenue || b.qty - a.qty);
    res.set('Cache-Control', 'no-store').json({
      month: query.month,
      orders_count: ordersCount,
      total_amount: Math.round(totalAmount * 100) / 100,
      paid_amount: Math.round(paidAmount * 100) / 100,
      items,
      days: Array.from(days.values()).sort((a, b) => b.date.localeCompare(a.date))
    });
  })
);

const pendingAdmin = new Map();
const adminFailures = new Map();
const usedCodes = new Map();

authenticator.options = { window: 1 };

const adminRouter = express.Router();

adminRouter.post(
  '/register',
  rl.admin,
  wrap(async (req, res) => {
    const body = loginSchema.extend({ password: passwordSchema }).parse(req.body);
    if (!SUPERADMIN_EMAILS.has(body.email)) throw new HttpError(403, 'Inscription non autorisée');
    const created = await db.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true,
      app_metadata: { role: 'superadmin' }
    });
    if (created.error) {
      if (isEmailTaken(created.error)) throw new HttpError(409, 'Ce compte existe déjà. Connectez-vous.');
      throw new HttpError(400, 'Impossible de créer le compte administrateur.');
    }
    const row = await db.from('superadmins').insert({ user_id: created.data.user.id, email: body.email });
    if (row.error) {
      await db.auth.admin.deleteUser(created.data.user.id);
      throw row.error;
    }
    await audit({ id: created.data.user.id, email: body.email }, 'admin_inscrit', null, {});
    res.status(201).json({ ok: true });
  })
);

adminRouter.post(
  '/login',
  rl.admin,
  rl.loginEmail,
  wrap(async (req, res) => {
    const body = loginSchema.parse(req.body);
    const failure = new HttpError(401, 'E-mail ou mot de passe incorrect');
    if (!SUPERADMIN_EMAILS.has(body.email)) throw failure;
    const { data, error } = await newAnonClient().auth.signInWithPassword({ email: body.email, password: body.password });
    if (error || !data || !data.session || !data.user) throw failure;
    const user = data.user;
    if (!user.app_metadata || user.app_metadata.role !== 'superadmin') {
      await db.auth.admin.updateUserById(user.id, { app_metadata: { ...(user.app_metadata || {}), role: 'superadmin' } });
    }
    let { data: admin, error: adminError } = await db.from('superadmins').select('user_id,totp_secret,totp_enabled').eq('user_id', user.id).maybeSingle();
    if (adminError) throw adminError;
    if (!admin) {
      const inserted = await db.from('superadmins').insert({ user_id: user.id, email: body.email }).select('user_id,totp_secret,totp_enabled').single();
      if (inserted.error) throw inserted.error;
      admin = inserted.data;
    }
    if (!ADMIN_REQUIRE_TOTP) {
      await audit({ id: user.id, email: body.email }, 'admin_connecte', null, { mfa: false });
      res.set('Cache-Control', 'no-store').json({
        step: 'done',
        accessToken: data.session.access_token,
        adminSession: signToken({ sub: user.id, email: body.email, purpose: 'admin' }, 1800),
        expiresIn: 1800
      });
      return;
    }
    const challenge = newToken();
    pendingAdmin.set(challenge, {
      userId: user.id,
      email: body.email,
      accessToken: data.session.access_token,
      exp: Date.now() + 5 * 60000
    });
    if (admin.totp_enabled) {
      res.json({ step: 'totp', challenge });
      return;
    }
    let secret = admin.totp_secret ? decryptText(admin.totp_secret) : null;
    if (!secret) {
      secret = authenticator.generateSecret();
      const saved = await db.from('superadmins').update({ totp_secret: encryptText(secret) }).eq('user_id', user.id);
      if (saved.error) throw saved.error;
    }
    const otpauth = authenticator.keyuri(body.email, 'Tablo', secret);
    const qr = await QRCode.toDataURL(otpauth, { errorCorrectionLevel: 'M', margin: 2, width: 320 });
    res.set('Cache-Control', 'no-store').json({ step: 'enroll', challenge, secret, qr });
  })
);

adminRouter.post(
  '/totp',
  rl.admin,
  wrap(async (req, res) => {
    const body = z
      .object({ challenge: z.string().min(20).max(80), code: z.string().regex(/^\d{6}$/) })
      .strict()
      .parse(req.body);
    const pending = pendingAdmin.get(body.challenge);
    if (!pending || pending.exp < Date.now()) {
      pendingAdmin.delete(body.challenge);
      throw new HttpError(401, 'Session de connexion expirée. Recommencez.');
    }
    const failures = adminFailures.get(pending.userId);
    if (failures && failures.until > Date.now()) throw new HttpError(429, 'Trop d\'essais. Réessayez dans quelques minutes.');
    const codeKey = `${pending.userId}:${body.code}`;
    const { data: admin, error } = await db.from('superadmins').select('totp_secret,totp_enabled').eq('user_id', pending.userId).single();
    if (error) throw error;
    if (!admin.totp_secret) throw new HttpError(400, 'Double authentification non initialisée');
    const valid = !usedCodes.has(codeKey) && authenticator.check(body.code, decryptText(admin.totp_secret));
    if (!valid) {
      const count = (failures ? failures.count : 0) + 1;
      adminFailures.set(pending.userId, { count, until: count >= 5 ? Date.now() + 15 * 60000 : 0 });
      await audit({ id: pending.userId, email: pending.email }, 'admin_totp_echec', null, {});
      throw new HttpError(401, 'Code incorrect');
    }
    usedCodes.set(codeKey, Date.now() + 120000);
    adminFailures.delete(pending.userId);
    pendingAdmin.delete(body.challenge);
    if (!admin.totp_enabled) await db.from('superadmins').update({ totp_enabled: true }).eq('user_id', pending.userId);
    await audit({ id: pending.userId, email: pending.email }, 'admin_connecte', null, { mfa: true });
    res.set('Cache-Control', 'no-store').json({
      accessToken: pending.accessToken,
      adminSession: signToken({ sub: pending.userId, email: pending.email, purpose: 'admin' }, 1800),
      expiresIn: 1800
    });
  })
);

const adminOnly = wrap(async (req, res, next) => {
  const payload = readToken(req.headers['x-admin-session'], 'admin');
  if (!payload) throw new HttpError(401, 'Session administrateur expirée');
  const email = String(payload.email || '').toLowerCase();
  if (!SUPERADMIN_EMAILS.has(email)) throw new HttpError(403, 'Accès refusé');
  const user = await authenticate(req);
  if (user.id !== payload.sub || !user.app_metadata || user.app_metadata.role !== 'superadmin') {
    throw new HttpError(403, 'Accès refusé');
  }
  req.admin = { id: user.id, email };
  next();
});

adminRouter.use(rl.adminApi, adminOnly);

adminRouter.get(
  '/restaurants',
  wrap(async (req, res) => {
    const query = z
      .object({
        status: z.enum(['pending', 'approved', 'rejected']).optional(),
        state: z.enum(['pending', 'rejected', 'active', 'grace', 'blocked']).optional(),
        search: z.string().trim().max(60).regex(/^[\p{L}\p{N} .@_-]*$/u).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).max(10000).default(0)
      })
      .parse(req.query);
    let request = db.from('restaurants').select('*').order('created_at', { ascending: false });
    if (query.status) request = request.eq('status', query.status);
    if (query.search) request = request.ilike('name', `%${query.search}%`);
    request = query.state ? request.range(0, 499) : request.range(query.offset, query.offset + query.limit - 1);
    const { data, error } = await request;
    if (error) throw error;
    let rows = data.map((row) => ({ row, state: subscriptionState(row) }));
    if (query.state) rows = rows.filter((item) => item.state === query.state).slice(query.offset, query.offset + query.limit);
    const ids = rows.map((item) => item.row.id);
    const owners = ids.length
      ? await db.from('members').select('restaurant_id,email,display_name').eq('role', 'owner').in('restaurant_id', ids)
      : { data: [], error: null };
    if (owners.error) throw owners.error;
    const ownerMap = new Map(owners.data.map((owner) => [owner.restaurant_id, owner]));
    res.json({
      restaurants: rows.map(({ row, state }) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        status: row.status,
        state,
        priceUsd: Number(row.price_usd),
        paidUntil: row.paid_until,
        graceDays: row.grace_days,
        blockedManually: row.blocked_manually,
        createdAt: row.created_at,
        ownerEmail: ownerMap.get(row.id) ? ownerMap.get(row.id).email : null,
        ownerName: ownerMap.get(row.id) ? ownerMap.get(row.id).display_name : null
      }))
    });
  })
);

adminRouter.post(
  '/restaurants/:id/approve',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = z
      .object({
        priceUsd: z.number().min(0).max(100000).optional()
      })
      .strict()
      .parse(req.body || {});
    const { data: restaurant, error } = await db.from('restaurants').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!restaurant) throw new HttpError(404, 'Restaurant introuvable');
    if (restaurant.status === 'approved') throw new HttpError(409, 'Ce restaurant est déjà accepté');
    const update = { status: 'approved' };
    if (body.priceUsd !== undefined) update.price_usd = Math.round(body.priceUsd * 100) / 100;
    const updated = await db.from('restaurants').update(update).eq('id', id);
    if (updated.error) throw updated.error;
    menuCache.delete(restaurant.slug);
    await audit(req.admin, 'restaurant_accepte', id, {
      priceUsd: body.priceUsd !== undefined ? update.price_usd : Number(restaurant.price_usd)
    });
    res.json({ ok: true });
  })
);

const simpleAdminAction = (action, patch) =>
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data, error } = await db.from('restaurants').update(patch).eq('id', id).select('id,slug').maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Restaurant introuvable');
    menuCache.delete(data.slug);
    await audit(req.admin, action, id, {});
    res.json({ ok: true });
  });

adminRouter.post('/restaurants/:id/reject', simpleAdminAction('restaurant_refuse', { status: 'rejected' }));
adminRouter.post('/restaurants/:id/block', simpleAdminAction('restaurant_bloque', { blocked_manually: true }));
adminRouter.post('/restaurants/:id/unblock', simpleAdminAction('restaurant_reactive', { blocked_manually: false }));

adminRouter.patch(
  '/restaurants/:id/subscription',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = z
      .object({
        priceUsd: z.number().min(0).max(100000).optional(),
        graceDays: z.number().int().min(0).max(30).optional()
      })
      .strict()
      .refine((value) => Object.keys(value).length > 0)
      .parse(req.body);
    const update = {};
    if (body.priceUsd !== undefined) update.price_usd = Math.round(body.priceUsd * 100) / 100;
    if (body.graceDays !== undefined) update.grace_days = body.graceDays;
    const { data, error } = await db.from('restaurants').update(update).eq('id', id).select('id').maybeSingle();
    if (error) throw error;
    if (!data) throw new HttpError(404, 'Restaurant introuvable');
    await audit(req.admin, 'abonnement_modifie', id, update);
    res.json({ ok: true });
  })
);

adminRouter.post(
  '/restaurants/:id/mark-paid',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const body = z
      .object({
        days: z.number().int().min(1).max(366).default(30),
        amount: moneySchema.optional(),
        currency: currencySchema.default('USD')
      })
      .strict()
      .parse(req.body || {});
    const { data: restaurant, error } = await db.from('restaurants').select('id,price_usd').eq('id', id).maybeSingle();
    if (error) throw error;
    if (!restaurant) throw new HttpError(404, 'Restaurant introuvable');
    let amount = body.amount ? centsToString(toCents(body.amount)) : null;
    if (!amount) {
      if (priceToCents(restaurant.price_usd) <= 0) throw new HttpError(400, 'Indiquez le montant reçu');
      amount = centsToString(priceToCents(restaurant.price_usd));
    }
    const inserted = await db.from('payments').insert({
      restaurant_id: id,
      source: 'manual',
      amount,
      currency: body.currency,
      status: 'SUCCESS',
      applied: true,
      period_days: body.days,
      idempotency_key: crypto.randomUUID(),
      created_by: req.admin.id,
      verified_at: new Date().toISOString()
    });
    if (inserted.error) throw inserted.error;
    const extension = await db.rpc('extend_subscription', { p_restaurant: id, p_days: body.days });
    if (extension.error) throw extension.error;
    await audit(req.admin, 'marque_paye', id, { days: body.days, amount, currency: body.currency });
    res.json({ ok: true });
  })
);

adminRouter.get(
  '/alerts',
  wrap(async (req, res) => {
    const { data, error } = await db
      .from('restaurants')
      .select('id,name,status,paid_until,grace_days,blocked_manually');
    if (error) throw error;
    const now = Date.now();
    const soon = now + GRACE_ALERT_DAYS * DAY_MS;
    let pendingCount = 0;
    const expiring = [];
    const grace = [];
    const blocked = [];
    for (const row of data || []) {
      if (row.status === 'pending') {
        pendingCount += 1;
        continue;
      }
      if (row.status !== 'approved') continue;
      const state = subscriptionState(row);
      if (state === 'active' && row.paid_until) {
        const end = Date.parse(row.paid_until);
        if (end <= soon) expiring.push({ id: row.id, name: row.name, paidUntil: row.paid_until });
      } else if (state === 'grace') {
        grace.push({ id: row.id, name: row.name, paidUntil: row.paid_until, graceEndsAt: graceEndsAt(row) });
      } else if (state === 'blocked') {
        blocked.push({ id: row.id, name: row.name, paidUntil: row.paid_until, blockedManually: row.blocked_manually });
      }
    }
    res.json({ pendingCount, expiring, grace, blocked });
  })
);

adminRouter.get(
  '/payments',
  wrap(async (req, res) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const { data, error } = await db
      .from('payments')
      .select('id,amount,currency,status,source,period_days,created_at,restaurants(name,slug)')
      .order('created_at', { ascending: false })
      .limit(query.limit);
    if (error) throw error;
    res.json({ payments: data || [] });
  })
);

adminRouter.post(
  '/payments/reconcile',
  wrap(async (req, res) => {
    const outcomes = await reconcilePending();
    const applied = outcomes.filter((item) => item.result === 'applied').length;
    await audit(req.admin, 'paiements_rapproches', null, { checked: outcomes.length, applied });
    res.json({ checked: outcomes.length, applied });
  })
);

adminRouter.get(
  '/audit',
  wrap(async (req, res) => {
    const query = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const { data, error } = await db
      .from('audit_log')
      .select('id,actor_email,action,restaurant_id,meta,created_at')
      .order('created_at', { ascending: false })
      .limit(query.limit);
    if (error) throw error;
    res.json({ entries: data || [] });
  })
);

adminRouter.get(
  '/restaurants/:id/members',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data: restaurant, error: restError } = await db
      .from('restaurants')
      .select('id')
      .eq('id', id)
      .maybeSingle();
    if (restError) throw restError;
    if (!restaurant) throw new HttpError(404, 'Restaurant introuvable');
    const { data: members, error } = await db
   .from('members')
      .select('user_id,role,display_name,email,active,created_at')
      .eq('restaurant_id', id)
      .order('created_at', { ascending: true });
    if (error) throw error;
    res.json({ members: members || [] });
  })
);

adminRouter.delete(
  '/restaurants/:id/members/:userId',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const userId = uuidSchema.parse(req.params.userId);
    const { data: target, error } = await db
      .from('members')
      .select('user_id,role')
      .eq('user_id', userId)
      .eq('restaurant_id', id)
      .maybeSingle();
    if (error) throw error;
    if (!target) throw new HttpError(404, 'Membre introuvable');
    if (target.role === 'owner') {
      throw new HttpError(400, 'Le gérant ne peut pas être supprimé individuellement. Supprimez le restaurant entier.');
    }
    const removed = await db.from('members').delete().eq('user_id', userId).eq('restaurant_id', id);
    if (removed.error) throw removed.error;
    const authRemoved = await db.auth.admin.deleteUser(userId);
    if (authRemoved.error) {
      log('error', 'admin_delete_member_auth_echec', { restaurantId: id, userId, code: authRemoved.error.status });
      throw new HttpError(502, 'Membre retiré du restaurant, mais la suppression du compte Auth Supabase a échoué');
    }
    await audit(req.admin, 'membre_supprime', id, { userId });
    res.json({ ok: true });
  })
);

adminRouter.delete(
  '/restaurants/:id',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const { data: restaurant, error: restError } = await db
      .from('restaurants')
      .select('id,name,slug')
      .eq('id', id)
      .maybeSingle();
    if (restError) throw restError;
    if (!restaurant) throw new HttpError(404, 'Restaurant introuvable');
    const { data: members, error: membersError } = await db
      .from('members')
      .select('user_id')
      .eq('restaurant_id', id);
    if (membersError) throw membersError;
    const userIds = (members || []).map((m) => m.user_id).filter(Boolean);
    const deleted = await db.from('restaurants').delete().eq('id', id);
    if (deleted.error) throw deleted.error;
    menuCache.delete(restaurant.slug);
    let usersDeleted = 0;
    const userErrors = [];
    for (const userId of userIds) {
      const authRemoved = await db.auth.admin.deleteUser(userId);
      if (authRemoved.error) {
        userErrors.push({ userId, status: authRemoved.error.status || null });
        log('error', 'admin_delete_restaurant_user_echec', { restaurantId: id, userId, code: authRemoved.error.status });
      } else {
        usersDeleted += 1;
      }
    }
    await audit(req.admin, 'restaurant_supprime', null, {
      deletedRestaurantId: id,
      name: restaurant.name,
      slug: restaurant.slug,
      usersDeleted,
      userErrorsCount: userErrors.length
    });
    res.json({ ok: true, usersDeleted, userErrorsCount: userErrors.length });
  })
);

adminRouter.post(
  '/restaurants/:id/members/:userId/password',
  wrap(async (req, res) => {
    const id = uuidSchema.parse(req.params.id);
    const userId = uuidSchema.parse(req.params.userId);
    const body = z.object({ password: passwordSchema }).strict().parse(req.body);
    const { data: target, error } = await db
      .from('members')
      .select('user_id,email')
      .eq('user_id', userId)
      .eq('restaurant_id', id)
      .maybeSingle();
    if (error) throw error;
    if (!target) throw new HttpError(404, 'Membre introuvable');
    if (SUPERADMIN_EMAILS.has(String(target.email).toLowerCase())) throw new HttpError(403, 'Action non autorisée');
    const updated = await db.auth.admin.updateUserById(userId, { password: body.password });
    if (updated.error) throw new HttpError(502, 'Impossible de modifier le mot de passe');
    await audit(req.admin, 'mot_de_passe_reinitialise', id, { userId });
    res.json({ ok: true });
  })
);

app.use('/api/admin', adminRouter);

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Route introuvable' });
});

const SUPABASE_UMD = path.join(require.resolve('@supabase/supabase-js').split(`${path.sep}dist${path.sep}`)[0], 'dist', 'umd', 'supabase.js');
app.get('/vendor/supabase.js', (req, res) => {
  res.type('application/javascript').set('Cache-Control', 'public, max-age=3600').sendFile(SUPABASE_UMD);
});

app.get('/', pageHandler('index.html'));
app.get('/index.html', pageHandler('index.html'));
app.get('/app.html', pageHandler('app.html'));
app.get('/admin.html', pageHandler('admin.html'));

app.use(
  express.static(PUBLIC_DIR, {
    index: false,
    dotfiles: 'ignore',
    maxAge: '1h',
    // Le code est revérifié à chaque visite : une mise à jour apparaît tout de suite.
    setHeaders: (res, file) => {
      if (/\.(js|css)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
    }
  })
);

app.use((req, res) => {
  res.status(404).type('text/plain').send('Page introuvable');
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof z.ZodError) {
    const fields = [...new Set(err.issues.map((issue) => issue.path.join('.')))].slice(0, 10);
    res.status(400).json({ error: 'Données invalides', fields });
    return;
  }
  if (err && err.type === 'entity.too.large') {
    res.status(413).json({ error: 'Requête trop volumineuse' });
    return;
  }
  if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) {
    res.status(400).json({ error: 'Requête invalide' });
    return;
  }
  log('error', 'erreur_non_geree', { message: String((err && err.message) || err).slice(0, 200), code: err && err.code });
  res.status(500).json({ error: 'Erreur interne. Réessayez plus tard.' });
});

setInterval(() => {
  const now = Date.now();
  for (const [key, value] of pendingAdmin) if (value.exp < now) pendingAdmin.delete(key);
  for (const [key, value] of usedCodes) if (value < now) usedCodes.delete(key);
  for (const [key, value] of adminFailures) if (value.until < now && value.count < 5) adminFailures.delete(key);
  for (const [key, value] of menuCache) if (now - value.at > 60000) menuCache.delete(key);
}, 60000).unref();

process.on('unhandledRejection', (reason) => {
  log('error', 'promesse_rejetee', { message: String((reason && reason.message) || reason).slice(0, 200) });
});

const server = app.listen(PORT, '0.0.0.0', () => {
  log('info', 'serveur_demarre', { port: PORT });
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 10000).unref();
});
