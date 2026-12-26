const TIME_ZONE = 'Africa/Kinshasa';
const DAY_MS = 86400000;

export const ROLE_LABELS = Object.freeze({ owner: 'Gérant', waiter: 'Serveur', kitchen: 'Cuisine' });
export const STATE_LABELS = Object.freeze({
  active: 'Actif',
  grace: 'Période de grâce',
  blocked: 'Bloqué',
  pending: 'En attente de validation',
  rejected: 'Refusé'
});
export const ORDER_LABELS = Object.freeze({ new: 'Nouvelle', preparing: 'En préparation', delivered: 'Livrée' });

const ICONS = Object.freeze({
  menu: 'M3 12h18M3 6h18M3 18h18',
  x: 'M18 6L6 18M6 6l12 12',
  'arrow-right': 'M5 12h14M12 5l7 7-7 7',
  'arrow-left': 'M19 12H5M12 19l-7-7 7-7',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  check: 'M20 6L9 17l-5-5',
  bell: 'M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0',
  trash: 'M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2',
  edit: 'M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  users: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75',
  user: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  clock: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  refresh: 'M23 4v6h-6M1 20v-6h6M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15',
  copy: 'M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
  alert: 'M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0zM12 9v4M12 17h.01',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
  bag: 'M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  wallet: 'M21 4H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zM1 10h22',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  'chevron-down': 'M6 9l6 6 6-6',
  'chevron-right': 'M9 18l6-6-6-6',
  lock: 'M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2zM7 11V7a5 5 0 0 1 10 0v4',
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24M1 1l22 22',
  qr: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM20 14v3M14 20h3M20 20h1',
  utensils: 'M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 0-3 2.5-3 6 0 2 1 3 3 3v9',
  chart: 'M12 20V10M18 20V4M6 20v-4',
  home: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10',
  phone: 'M17 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zM12 18h.01',
  share: 'M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13',
  bolt: 'M13 2L3 14h9l-1 8 10-12h-9l1-8z',
  camera: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'
});

export class ApiError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.fields = Array.isArray(fields) ? fields : [];
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function debounce(fn, delay = 250) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function uid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 14);
  }
  return Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
}

function makeStore(getStore) {
  return {
    get(key, fallback = null) {
      try {
        const raw = getStore().getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    set(key, value) {
      try {
        getStore().setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      try {
        getStore().removeItem(key);
      } catch {
        return;
      }
    }
  };
}

export const store = makeStore(() => window.localStorage);
export const sessionStore = makeStore(() => window.sessionStorage);

const moneyFormats = new Map();

export function formatMoney(value, currency = 'USD') {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  let format = moneyFormats.get(currency);
  if (!format) {
    const digits = currency === 'CDF' ? 0 : 2;
    format = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    });
    moneyFormats.set(currency, format);
  }
  return format.format(number);
}

export function normalizeMoneyInput(raw) {
  const value = String(raw).trim().replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null;
  if (Number(value) <= 0) return null;
  const [whole, fraction = ''] = value.split('.');
  return `${Number(whole)}.${(fraction + '00').slice(0, 2)}`;
}

export const todayKey = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const dateFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, day: '2-digit', month: 'long', year: 'numeric' });
const timeFormat = new Intl.DateTimeFormat('fr-FR', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit' });
const dateTimeFormat = new Intl.DateTimeFormat('fr-FR', {
  timeZone: TIME_ZONE,
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit'
});

export const formatDate = (iso) => (iso ? dateFormat.format(new Date(iso)) : '');
export const formatTime = (iso) => (iso ? timeFormat.format(new Date(iso)) : '');
export const formatDateTime = (iso) => (iso ? dateTimeFormat.format(new Date(iso)) : '');

export const daysUntil = (iso) => Math.ceil((Date.parse(iso) - Date.now()) / DAY_MS);

export function timeAgo(iso) {
  const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 1000));
  if (seconds < 45) return "à l'instant";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `il y a ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `il y a ${hours} h`;
  return formatDateTime(iso);
}

export const isEmail = (value) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(String(value).trim());

export function passwordIssues(password) {
  const issues = [];
  const value = String(password);
  if (value.length < 10) issues.push('10 caractères minimum');
  if (!/[A-Za-z]/.test(value)) issues.push('au moins une lettre');
  if (!/\d/.test(value)) issues.push('au moins un chiffre');
  if (value.length > 72) issues.push('72 caractères maximum');
  return issues;
}

export function passwordStrength(password) {
  const value = String(password);
  let score = 0;
  if (value.length >= 10) score += 1;
  if (value.length >= 14) score += 1;
  if (/[A-Z]/.test(value) && /[a-z]/.test(value)) score += 1;
  if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score += 1;
  return score;
}

export function safeUrl(value, attribute = 'href') {
  const raw = String(value).trim();
  if (raw === '') return null;
  if (raw.startsWith('//')) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  if (attribute === 'href' && /^(mailto|tel):/i.test(raw)) return raw;
  if (attribute === 'src' && /^(data:image\/(png|jpeg|webp);base64,|blob:)/i.test(raw)) return raw;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  return raw;
}

const SAFE_ATTRIBUTES = new Set([
  'id', 'type', 'name', 'value', 'placeholder', 'for', 'alt', 'role', 'title', 'tabindex', 'autocomplete', 'inputmode',
  'maxlength', 'minlength', 'min', 'max', 'step', 'rows', 'cols', 'disabled', 'checked', 'selected', 'required',
  'readonly', 'multiple', 'accept', 'target', 'rel', 'download', 'width', 'height', 'loading', 'decoding', 'lang',
  'hidden', 'open', 'colspan', 'rowspan', 'pattern', 'spellcheck', 'autocapitalize', 'enterkeyhint', 'draggable',
  'autofocus', 'fetchpriority'
]);

function appendChildren(node, children) {
  for (const child of children) {
    if (child === null || child === undefined || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (child instanceof Node) node.append(child);
    else node.append(document.createTextNode(String(child)));
  }
}

export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  const isProps = props && typeof props === 'object' && !Array.isArray(props) && !(props instanceof Node);
  if (isProps) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class' || key === 'className') {
        node.className = Array.isArray(value) ? value.filter(Boolean).join(' ') : String(value);
      } else if (key === 'text') {
        node.textContent = String(value);
      } else if (key === 'dataset') {
        for (const [name, item] of Object.entries(value)) if (item !== undefined && item !== null) node.dataset[name] = String(item);
      } else if (key === 'aria') {
        for (const [name, item] of Object.entries(value)) if (item !== undefined && item !== null) node.setAttribute(`aria-${name}`, String(item));
      } else if (key === 'on') {
        for (const [type, handler] of Object.entries(value)) node.addEventListener(type, handler);
      } else if (key === 'styles') {
        for (const [name, item] of Object.entries(value)) node.style.setProperty(name, String(item));
      } else if (key === 'href' || key === 'src') {
        const safe = safeUrl(value, key);
        if (safe) node.setAttribute(key, safe);
      } else if (SAFE_ATTRIBUTES.has(key)) {
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
    if (node.getAttribute('target') === '_blank') node.setAttribute('rel', 'noopener noreferrer');
    appendChildren(node, children);
  } else {
    appendChildren(node, [props, ...children]);
  }
  return node;
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
export const clear = (node) => node.replaceChildren();

export function icon(name, size = 20) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name] || ICONS.info);
  svg.append(path);
  return svg;
}

export function logoImage(size = 40) {
  return el('img', { src: '/icons/icon-96.png', alt: 'Tablo', width: size, height: size, decoding: 'async', class: 'logo-img' });
}

export const prefersReducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function animate(node, keyframes, options) {
  if (!node || prefersReducedMotion() || typeof node.animate !== 'function') return null;
  return node.animate(keyframes, { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both', ...options });
}

export function staggerIn(nodes, { step = 55, from = 14, start = 0 } = {}) {
  Array.from(nodes).forEach((node, index) => {
    animate(node, [{ opacity: 0, transform: `translateY(${from}px)` }, { opacity: 1, transform: 'translateY(0)' }], {
      delay: start + index * step
    });
  });
}

export function countUp(node, target, { duration = 800, format = (value) => String(Math.round(value)) } = {}) {
  const end = Number(target);
  if (!Number.isFinite(end) || prefersReducedMotion()) {
    node.textContent = format(Number.isFinite(end) ? end : 0);
    return;
  }
  const started = performance.now();
  const frame = (now) => {
    const progress = clamp((now - started) / duration, 0, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    node.textContent = format(end * eased);
    if (progress < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function observeReveal(root = document) {
  const nodes = $$('[data-reveal]:not(.is-visible)', root);
  if (typeof IntersectionObserver !== 'function' || prefersReducedMotion()) {
    nodes.forEach((node) => node.classList.add('is-visible'));
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const delay = Number(entry.target.dataset.revealDelay || 0);
        setTimeout(() => entry.target.classList.add('is-visible'), delay);
        observer.unobserve(entry.target);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -6% 0px' }
  );
  nodes.forEach((node) => observer.observe(node));
}

let toastRoot = null;

export function toast(message, { type = 'info', duration = 4200 } = {}) {
  if (!toastRoot) {
    toastRoot = el('div', { class: 'toasts', role: 'region', aria: { label: 'Notifications', live: 'polite' } });
    document.body.append(toastRoot);
  }
  const iconName = type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info';
  const node = el(
    'div',
    { class: ['toast', `toast--${type}`], role: type === 'error' ? 'alert' : 'status' },
    el('span', { class: 'toast__icon' }, icon(iconName, 18)),
    el('span', { class: 'toast__text', text: message })
  );
  toastRoot.append(node);
  requestAnimationFrame(() => node.classList.add('is-visible'));
  const remove = () => {
    node.classList.remove('is-visible');
    setTimeout(() => node.remove(), 320);
  };
  const timer = setTimeout(remove, duration);
  node.addEventListener('click', () => {
    clearTimeout(timer);
    remove();
  });
  while (toastRoot.children.length > 4) toastRoot.firstChild.remove();
}

export function setBusy(button, busy) {
  if (!button) return;
  button.disabled = Boolean(busy);
  button.classList.toggle('is-busy', Boolean(busy));
  if (busy) button.setAttribute('aria-busy', 'true');
  else button.removeAttribute('aria-busy');
}

export function setFormError(form, message) {
  const target = $('[data-form-error]', form);
  if (!target) return;
  target.textContent = message || '';
  target.hidden = !message;
}

export function formValues(form) {
  const values = {};
  for (const [key, value] of new FormData(form)) values[key] = typeof value === 'string' ? value.trim() : value;
  return values;
}

export function confirmDialog({ title, message, confirmLabel = 'Confirmer', cancelLabel = 'Annuler', danger = false }) {
  return new Promise((resolve) => {
    const probe = document.createElement('dialog');
    if (typeof probe.showModal !== 'function') {
      resolve(window.confirm(`${title}\n\n${message}`));
      return;
    }
    const titleId = `dialog-${uid()}`;
    const dialog = el(
      'dialog',
      { class: 'dialog', aria: { labelledby: titleId } },
      el(
        'div',
        { class: 'dialog__body' },
        el('h2', { id: titleId, class: 'dialog__title', text: title }),
        el('p', { class: 'dialog__text', text: message }),
        el(
          'div',
          { class: 'dialog__actions' },
          el('button', { type: 'button', class: 'btn btn--ghost', text: cancelLabel, on: { click: () => dialog.close('cancel') } }),
          el('button', {
            type: 'button',
            class: ['btn', danger ? 'btn--danger' : 'btn--primary'],
            text: confirmLabel,
            on: { click: () => dialog.close('confirm') }
          })
        )
      )
    );
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close('cancel');
    });
    dialog.addEventListener('close', () => {
      const accepted = dialog.returnValue === 'confirm';
      dialog.remove();
      resolve(accepted);
    });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function createDrawer({ panel, overlay, openers = [], side = 'right' }) {
  if (!panel || !overlay) {
    return { open: () => {}, close: () => {}, toggle: () => {}, isOpen: () => false };
  }
  let opened = false;
  let lastFocus = null;
  let hideTimer = null;
  panel.dataset.side = side;

  const focusables = () =>
    $$('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])', panel).filter(
      (node) => node.getClientRects().length > 0
    );

  const onKey = (event) => {
    if (!opened) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  function open() {
    if (opened) return;
    opened = true;
    clearTimeout(hideTimer);
    lastFocus = document.activeElement;
    panel.hidden = false;
    overlay.hidden = false;
    document.documentElement.classList.add('no-scroll');
    openers.forEach((node) => node && node.setAttribute('aria-expanded', 'true'));
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        panel.classList.add('is-open');
        overlay.classList.add('is-open');
      });
    });
    setTimeout(() => {
      const items = focusables();
      if (items[0]) items[0].focus();
    }, 60);
  }

  function close() {
    if (!opened) return;
    opened = false;
    clearTimeout(hideTimer);
    panel.classList.remove('is-open');
    overlay.classList.remove('is-open');
    document.documentElement.classList.remove('no-scroll');
    openers.forEach((node) => node && node.setAttribute('aria-expanded', 'false'));
    hideTimer = setTimeout(() => {
      panel.hidden = true;
      overlay.hidden = true;
    }, 420);
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  }

  openers.forEach((node) => node && node.addEventListener('click', () => (opened ? close() : open())));
  overlay.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  panel.hidden = true;
  overlay.hidden = true;

  return { open, close, toggle: () => (opened ? close() : open()), isOpen: () => opened };
}

export function getParams() {
  return new URLSearchParams(window.location.search);
}

export function stripParams(keys) {
  const url = new URL(window.location.href);
  let changed = false;
  for (const key of keys) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  if (changed) window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export function redirect(target) {
  const safe = typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') ? target : '/';
  window.location.assign(safe);
}

export async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback ci-dessous (mobile / permissions restreintes)
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.setProperty('position', 'fixed');
  area.style.setProperty('opacity', '0');
  area.style.setProperty('left', '-9999px');
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  area.remove();
  return ok;
}

export function downloadDataUrl(dataUrl, filename) {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
}

export function errorMessage(error) {
  if (error instanceof ApiError) return error.message;
  if (error && error.message === 'sdk_indisponible') {
    return 'Service de connexion indisponible (/vendor/supabase.js manquant).';
  }
  if (error && error.message === 'config_invalide') {
    return 'Configuration Supabase incomplète sur le serveur.';
  }
  if (error && error.message === 'chemin_api_invalide') {
    return 'Requête API invalide.';
  }
  return 'Une erreur est survenue. Réessayez.';
}

export async function api(path, options = {}) {
  const { method = 'GET', body, auth = true, headers = {}, timeout = 25000 } = options;
  const retries = options.retries !== undefined ? options.retries : method === 'GET' ? 2 : 0;
  if (typeof path !== 'string' || !path.startsWith('/api/')) throw new Error('chemin_api_invalide');
  const finalHeaders = { Accept: 'application/json', ...headers };
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  if (auth) {
    let token = null;
    try {
      token = await getAccessToken();
    } catch (error) {
      throw new ApiError(0, errorMessage(error));
    }
    if (!token) {
      if (storedRefreshToken()) throw new ApiError(0, 'Connexion impossible. Vérifiez votre réseau et réessayez.');
      window.dispatchEvent(new CustomEvent('tablo:session-expired'));
      throw new ApiError(401, 'Session expirée. Reconnectez-vous.');
    }
    finalHeaders.Authorization = `Bearer ${token}`;
  }
  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const response = await fetch(path, {
        method,
        headers: finalHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        credentials: 'same-origin',
        cache: 'no-store'
      });
      clearTimeout(timer);
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok) {
        if (response.status === 401 && auth) window.dispatchEvent(new CustomEvent('tablo:session-expired'));
        if ([502, 503, 504].includes(response.status) && attempt < retries) {
          attempt += 1;
          await sleep(1500 * attempt);
          continue;
        }
        const serverMessage = data && (data.error || data.message);
        throw new ApiError(response.status, serverMessage || 'Une erreur est survenue. Réessayez.', data && data.fields);
      }
      return data;
    } catch (error) {
      clearTimeout(timer);
      if (error instanceof ApiError) throw error;
      if (attempt < retries) {
        attempt += 1;
        await sleep(1500 * attempt);
        continue;
      }
      if (error && error.name === 'AbortError') {
        throw new ApiError(0, 'Le serveur met trop de temps à répondre. Réessayez.');
      }
      throw new ApiError(0, 'Connexion impossible. Vérifiez votre réseau et réessayez.');
    }
  }
}

export function wakeServer() {
  return fetch('/health', { cache: 'no-store' }).catch(() => null);
}

let configPromise = null;
const CONFIG_KEY = 'tablo:config';

function storedRefreshToken() {
  const session = store.get('tablo-auth', null);
  return Boolean(session && session.refresh_token);
}

export function loadConfig() {
  if (!configPromise) {
    const request = () =>
      api('/api/config', { auth: false }).then((config) => {
        store.set(CONFIG_KEY, config);
        return config;
      });
    const saved = store.get(CONFIG_KEY, null);
    if (saved) {
      request().catch(() => null);
      configPromise = Promise.resolve(saved);
    } else {
      configPromise = request().catch((error) => {
        configPromise = null;
        throw error;
      });
    }
  }
  return configPromise;
}

let clientPromise = null;

export function getClient() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const config = await loadConfig();
      if (!config || !config.supabaseUrl || !config.supabaseAnonKey) {
        throw new Error('config_invalide');
      }
      const library = window.supabase;
      if (!library || typeof library.createClient !== 'function') throw new Error('sdk_indisponible');
      return library.createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'tablo-auth' },
        realtime: { params: { eventsPerSecond: 5 } }
      });
    })().catch((error) => {
      clientPromise = null;
      throw error;
    });
  }
  return clientPromise;
}

export async function getSession() {
  const client = await getClient();
  const { data, error } = await client.auth.getSession();
  if (error) return null;
  return data && data.session ? data.session : null;
}

export async function getAccessToken() {
  const session = await getSession();
  return session ? session.access_token : null;
}

export async function login(email, password) {
  const result = await api('/api/auth/login', { method: 'POST', body: { email, password }, auth: false });
  if (!result || !result.accessToken || !result.refreshToken) {
    throw new ApiError(502, 'Réponse de connexion incomplète.');
  }
  const client = await getClient();
  const { data, error } = await client.auth.setSession({
    access_token: result.accessToken,
    refresh_token: result.refreshToken
  });
  if (error) throw new ApiError(401, 'Connexion impossible. Réessayez.');
  return data && data.session ? data.session : null;
}

export async function loginWithGoogle(redirectPath = '/app.html') {
  let client;
  try {
    client = await getClient();
  } catch (error) {
    throw new ApiError(500, errorMessage(error));
  }
  const safePath = typeof redirectPath === 'string' && redirectPath.startsWith('/') && !redirectPath.startsWith('//') ? redirectPath : '/app.html';
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${window.location.origin}${safePath}` }
  });
  if (error) {
    throw new ApiError(400, 'Connexion avec Google indisponible. Vérifiez la configuration Google OAuth dans Supabase.');
  }
}

export async function logout() {
  try {
    const client = await getClient();
    await client.auth.signOut({ scope: 'local' });
  } catch {
    // Nettoyage local de secours ci-dessous
  } finally {
    try {
      window.localStorage.removeItem('tablo-auth');
    } catch {
      return;
    }
  }
}

export const registerRestaurant = (payload) => api('/api/auth/register', { method: 'POST', body: payload, auth: false });
export const joinTeam = (payload) => api('/api/auth/join', { method: 'POST', body: payload, auth: false });
export const fetchMe = () => api('/api/me');
export const fetchPublicMenu = (slug) => api(`/api/public/menu/${encodeURIComponent(slug)}`, { auth: false });

export async function fetchTodayOrders(restaurantId) {
  const client = await getClient();
  const { data, error } = await client
    .from('orders')
    .select('id,table_number,status,paid,items,total,note,created_at,updated_at,day')
    .eq('restaurant_id', restaurantId)
    .eq('day', todayKey())
    .order('created_at', { ascending: false })
    .limit(300);
  if (error) throw new ApiError(500, 'Impossible de charger les commandes.');
  return data || [];
}

export async function fetchTodayStats(restaurantId) {
  const client = await getClient();
  const { data, error } = await client
    .from('daily_stats')
    .select('orders_count,total_amount,paid_amount,updated_at')
    .eq('restaurant_id', restaurantId)
    .eq('day', todayKey())
    .maybeSingle();
  if (error) throw new ApiError(500, 'Impossible de charger la caisse.');
  return data || { orders_count: 0, total_amount: 0, paid_amount: 0 };
}

export async function fetchMenuDocument(restaurantId) {
  const client = await getClient();
  const { data, error } = await client.from('menus').select('data,version').eq('restaurant_id', restaurantId).maybeSingle();
  if (error) throw new ApiError(500, 'Impossible de charger le menu.');
  return data || { data: { currency: 'USD', categories: [] }, version: 0 };
}

export async function fetchTables(restaurantId) {
  const client = await getClient();
  const { data, error } = await client
    .from('restaurant_tables')
    .select('number,label,active')
    .eq('restaurant_id', restaurantId)
    .order('number', { ascending: true });
  if (error) throw new ApiError(500, 'Impossible de charger les tables.');
  return data || [];
}

async function subscribe(name, table, restaurantId, onChange, onStatus) {
  const client = await getClient();
  const channel = client
    .channel(`${name}:${restaurantId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table, filter: `restaurant_id=eq.${restaurantId}` }, onChange)
    .subscribe((status) => {
      if (onStatus) onStatus(status);
    });
  return () => client.removeChannel(channel);
}

export const watchOrders = (restaurantId, onChange, onStatus) => subscribe('orders', 'orders', restaurantId, onChange, onStatus);
export const watchStats = (restaurantId, onChange, onStatus) => subscribe('stats', 'daily_stats', restaurantId, onChange, onStatus);

export function onResume(callback) {
  const handler = () => {
    if (document.visibilityState === 'visible') callback();
  };
  document.addEventListener('visibilitychange', handler);
  window.addEventListener('online', callback);
  return () => {
    document.removeEventListener('visibilitychange', handler);
    window.removeEventListener('online', callback);
  };
}

export async function prepareImage(file, { maxSide = 1280, maxBytes = 2 * 1024 * 1024 } = {}) {
  if (!(file instanceof Blob)) throw new ApiError(400, 'Fichier invalide.');
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new ApiError(400, 'Format non pris en charge. Utilisez JPG, PNG ou WebP.');
  if (file.size > 15 * 1024 * 1024) throw new ApiError(400, 'Image trop lourde (15 Mo maximum).');
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ApiError(400, 'Impossible de lire cette image.');
  }
  const ratio = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * ratio));
  const height = Math.max(1, Math.round(bitmap.height * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) {
    if (typeof bitmap.close === 'function') bitmap.close();
    throw new ApiError(500, 'Traitement d\'image indisponible sur cet appareil.');
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  if (typeof bitmap.close === 'function') bitmap.close();
  for (const type of ['image/webp', 'image/jpeg']) {
    for (const quality of [0.86, 0.74, 0.62, 0.5]) {
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, quality));
      if (blob && blob.type === type && blob.size <= maxBytes) return { blob, contentType: type };
    }
  }
  throw new ApiError(400, 'Impossible de réduire cette image sous 2 Mo.');
}

export async function uploadImage(file) {
  const { blob, contentType } = await prepareImage(file);
  const signed = await api('/api/uploads/sign', { method: 'POST', body: { contentType } });
  const client = await getClient();
  const { error } = await client.storage.from('menu-images').uploadToSignedUrl(signed.path, signed.token, blob, { contentType });
  if (error) throw new ApiError(502, "Envoi de l'image impossible. Réessayez.");
  return signed.publicUrl;
}

let audioContext = null;

export function unlockAudio() {
  try {
    if (!audioContext) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (Context) audioContext = new Context();
    }
    if (audioContext && audioContext.state === 'suspended') audioContext.resume();
  } catch {
    return;
  }
}

export function playAlert() {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate([120, 60, 120]);
    if (!audioContext) return;
    const now = audioContext.currentTime;
    [880, 1175, 880].forEach((frequency, index) => {
      const start = now + index * 0.2;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.28, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.17);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.19);
    });
  } catch {
    return;
  }
}

let installPrompt = null;

export const isStandalone = () =>
  (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;

export const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const canPromptInstall = () => installPrompt !== null && !isStandalone();

export async function promptInstall() {
  if (!installPrompt) return false;
  installPrompt.prompt();
  const choice = await installPrompt.userChoice;
  installPrompt = null;
  return choice.outcome === 'accepted';
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const register = () => navigator.serviceWorker.register('/sw.js').catch(() => null);
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    window.dispatchEvent(new CustomEvent('tablo:install-available'));
  });
  window.addEventListener('appinstalled', () => {
    installPrompt = null;
    window.dispatchEvent(new CustomEvent('tablo:installed'));
  });
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { once: true });
}
