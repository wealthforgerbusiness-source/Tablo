import {
  $,
  $$,
  el,
  clear,
  icon,
  api,
  ApiError,
  errorMessage,
  createDrawer,
  toast,
  setBusy,
  setFormError,
  fetchPublicMenu,
  formatMoney,
  getParams,
  stripParams,
  sessionStore,
  observeReveal,
  staggerIn,
  prefersReducedMotion,
  isIos,
  isStandalone,
  canPromptInstall,
  promptInstall,
  registerServiceWorker,
  wakeServer,
  onResume,
  sleep,
  clamp
} from '/core.js';

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
const MAX_QTY = 20;
const MAX_LINES = 30;
const ORDER_TTL_MS = 12 * 3600 * 1000;
const SPLASH_MIN_MS = prefersReducedMotion() ? 500 : 1900;
const DEFAULT_LOGO = '/icons/icon-192.png';

const cents = (value) => {
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
};

const centsToString = (value) => `${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}`;

function safeImageUrl(url) {
  if (typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch (error) {
    return null;
  }
}

function hydrateIcons(root = document) {
  $$('[data-icon]', root).forEach((node) => {
    if (!node.firstChild) node.append(icon(node.dataset.icon, Number(node.dataset.size) || 20));
  });
}

function finishLoading() {
  const loader = $('#page-loader');
  if (!loader) return;
  loader.classList.add('is-done');
  setTimeout(() => loader.remove(), 600);
}

function setupInstall() {
  const section = $('#installer');
  const button = $('#install-button');
  if (!section || !button || isStandalone()) return;
  if (isIos()) {
    $('#install-title').textContent = 'Installer Tablo sur iPhone';
    $('#install-text').textContent =
      'Dans Safari, touchez le bouton Partager, puis « Sur l\'écran d\'accueil ». Le logo Tablo apparaîtra sur votre écran.';
    section.hidden = false;
    return;
  }
  const reveal = () => {
    if (!canPromptInstall()) return;
    button.hidden = false;
    section.hidden = false;
  };
  button.addEventListener('click', async () => {
    const accepted = await promptInstall();
    if (accepted) section.hidden = true;
    else reveal();
  });
  window.addEventListener('tablo:install-available', reveal);
  window.addEventListener('tablo:installed', () => {
    section.hidden = true;
  });
  reveal();
}

function startHome() {
  $('#view-home').hidden = false;
  const drawer = createDrawer({ panel: $('#drawer'), overlay: $('#drawer-overlay'), openers: [$('#nav-toggle')], side: 'right' });
  $('#drawer-close').addEventListener('click', () => drawer.close());
  $$('#drawer a').forEach((link) => {
    link.addEventListener('click', (event) => {
      const href = link.getAttribute('href') || '';
      drawer.close();
      if (!href.startsWith('#')) return;
      event.preventDefault();
      const target = document.getElementById(href.slice(1));
      setTimeout(() => {
        if (target) target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
      }, 80);
    });
  });

  const header = $('#site-header');
  const cta = $('#header-cta');
  let ticking = false;
  const update = () => {
    const scrolled = window.scrollY > 24;
    header.classList.toggle('is-scrolled', scrolled);
    cta.classList.toggle('btn--primary', scrolled);
    cta.classList.toggle('btn--light', !scrolled);
    ticking = false;
  };
  window.addEventListener(
    'scroll',
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    },
    { passive: true }
  );
  update();

  setupInstall();
  observeReveal();
  finishLoading();
}

function readCredentials(slug, params) {
  const key = `tablo:table:${slug}`;
  const table = Number(params.get('t'));
  const token = params.get('k');
  if (Number.isInteger(table) && table >= 1 && table <= 999 && typeof token === 'string' && KEY_RE.test(token)) {
    sessionStore.set(key, { t: table, k: token });
  }
  stripParams(['t', 'k']);
  const saved = sessionStore.get(key, null);
  if (saved && Number.isInteger(saved.t) && saved.t >= 1 && saved.t <= 999 && KEY_RE.test(String(saved.k))) return saved;
  return null;
}

function createMenuApp(slug, credentials) {
  const state = {
    data: null,
    items: new Map(),
    cart: new Map(),
    creds: credentials,
    order: null,
    canOrder: false,
    currency: 'USD',
    loadedAt: 0,
    submitting: false,
    pollTimer: null,
    pollFailures: 0
  };
  const cartKey = `tablo:cart:${slug}`;
  const orderKey = `tablo:order:${slug}`;
  const controls = new Map();
  const nodes = {
    sections: $('#menu-sections'),
    chips: $('#chips'),
    cartBar: $('#cart-bar'),
    cartSheet: $('#cart-sheet'),
    trackOpen: $('#track-open'),
    timeline: $('#timeline')
  };
  let spy = null;

  const cartDrawer = createDrawer({ panel: nodes.cartSheet, overlay: $('#cart-overlay'), openers: [$('#cart-open')], side: 'bottom' });
  const trackDrawer = createDrawer({ panel: $('#track-sheet'), overlay: $('#track-overlay'), openers: [nodes.trackOpen], side: 'bottom' });

  const money = (value) => formatMoney(value, state.currency);

  function persistCart() {
    sessionStore.set(cartKey, Array.from(state.cart.entries()));
  }

  function restoreCart() {
    const saved = sessionStore.get(cartKey, []);
    if (!Array.isArray(saved)) return;
    for (const entry of saved.slice(0, MAX_LINES)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Number.isInteger(entry[1])) continue;
      state.cart.set(entry[0], clamp(entry[1], 1, MAX_QTY));
    }
  }

  function restoreOrder() {
    const saved = sessionStore.get(orderKey, null);
    const valid =
      saved &&
      typeof saved.id === 'string' &&
      UUID_RE.test(saved.id) &&
      typeof saved.token === 'string' &&
      saved.token.length >= 20 &&
      Array.isArray(saved.lines) &&
      Date.now() - saved.createdAt < ORDER_TTL_MS;
    if (valid) {
      state.order = saved;
    } else {
      sessionStore.remove(orderKey);
      state.order = null;
    }
  }

  function persistOrder() {
    if (state.order) sessionStore.set(orderKey, state.order);
    else sessionStore.remove(orderKey);
  }

  function indexMenu() {
    state.items = new Map();
    const menu = state.data.menu || {};
    state.currency = menu.currency === 'CDF' ? 'CDF' : 'USD';
    for (const category of menu.categories || []) {
      for (const item of category.items || []) state.items.set(item.id, item);
    }
    state.canOrder = state.data.ordering_open === true && state.creds !== null;
  }

  function pruneCart() {
    let changed = false;
    for (const [id, qty] of Array.from(state.cart.entries())) {
      const item = state.items.get(id);
      if (!state.canOrder || !item || !item.available) {
        state.cart.delete(id);
        changed = true;
      } else if (qty > MAX_QTY) {
        state.cart.set(id, MAX_QTY);
        changed = true;
      }
    }
    if (changed) persistCart();
  }

  function applyRestaurant() {
    const data = state.data;
    const name = String(data.name || 'Menu');
    $('#menu-name').textContent = name;
    $('#splash-name').textContent = name;
    $('#splash-tag').textContent = state.creds ? `Table ${state.creds.t}` : 'Bienvenue';
    const logo = safeImageUrl(data.logo_url) || DEFAULT_LOGO;
    for (const image of [$('#menu-logo'), $('#splash-logo')]) {
      image.addEventListener(
        'error',
        () => {
          image.src = DEFAULT_LOGO;
        },
        { once: true }
      );
      image.src = logo;
    }
    const tableChip = $('#menu-table');
    tableChip.hidden = !state.creds;
    if (state.creds) tableChip.textContent = `Table ${state.creds.t}`;
    $('#closed-banner').hidden = data.ordering_open === true;
    $('#table-banner').hidden = !(data.ordering_open === true && !state.creds);
  }

  function stepper(id, quantity, name) {
    return el(
      'div',
      { class: 'stepper', role: 'group', aria: { label: `Quantité de ${name}` } },
      el('button', { type: 'button', dataset: { action: 'minus' }, aria: { label: `Retirer ${name}` }, on: { click: () => changeQty(id, -1) } }, icon('minus', 16)),
      el('output', { text: String(quantity), aria: { live: 'polite' } }),
      el('button', { type: 'button', dataset: { action: 'plus' }, aria: { label: `Ajouter ${name}` }, on: { click: () => changeQty(id, 1) } }, icon('plus', 16))
    );
  }

  function renderControl(id, keepFocus) {
    const item = state.items.get(id);
    const node = controls.get(id);
    if (!item || !node) return;
    clear(node);
    if (!item.available) {
      node.append(el('span', { class: 'badge badge--plain', text: 'Indisponible' }));
      return;
    }
    if (!state.canOrder) return;
    const quantity = state.cart.get(id) || 0;
    if (quantity === 0) {
      node.append(
        el('button', { type: 'button', class: 'add-btn', dataset: { action: 'add' }, aria: { label: `Ajouter ${item.name}` }, on: { click: () => changeQty(id, 1) } }, icon('plus', 20))
      );
      return;
    }
    node.append(stepper(id, quantity, item.name));
    const output = node.querySelector('output');
    if (output && !prefersReducedMotion()) {
      output.classList.add('bump');
      output.addEventListener('animationend', () => output.classList.remove('bump'), { once: true });
    }
    if (keepFocus) {
      const plus = node.querySelector('[data-action="plus"]');
      if (plus) plus.focus();
    }
  }

  function renderAllControls() {
    for (const id of controls.keys()) renderControl(id, false);
  }

  function dishCard(item) {
    const media = el('div', { class: 'dish__media' }, icon('utensils', 28));
    const url = safeImageUrl(item.image);
    if (url) {
      const image = el('img', { src: url, alt: item.name, loading: 'lazy', decoding: 'async', width: 104, height: 104 });
      image.addEventListener('load', () => image.classList.add('is-loaded'));
      image.addEventListener('error', () => image.remove());
      media.append(image);
      if (image.complete && image.naturalWidth > 0) image.classList.add('is-loaded');
    }
    const control = el('div', { class: 'dish__control' });
    controls.set(item.id, control);
    const info = el('div', { class: 'dish__info' }, el('h3', { class: 'dish__name', text: item.name }));
    if (item.description) info.append(el('p', { class: 'dish__desc', text: item.description }));
    info.append(el('div', { class: 'dish__foot' }, el('span', { class: 'dish__price', text: money(item.price) }), control));
    return el('article', { class: ['dish', item.available ? '' : 'is-unavailable'], dataset: { id: item.id } }, media, info);
  }

  function scrollToSection(sectionId) {
    const target = document.getElementById(sectionId);
    if (!target) return;
    const top = target.getBoundingClientRect().top + window.scrollY - 78;
    window.scrollTo({ top, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }

  function setActiveChip(sectionId) {
    for (const chip of $$('.chip', nodes.chips)) {
      const active = chip.dataset.target === sectionId;
      chip.classList.toggle('is-active', active);
      if (active) {
        const left = chip.offsetLeft - nodes.chips.clientWidth / 2 + chip.clientWidth / 2;
        nodes.chips.scrollTo({ left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }
    }
  }

  function observeSections() {
    if (spy) spy.disconnect();
    if (typeof IntersectionObserver !== 'function') return;
    spy = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) if (entry.isIntersecting) setActiveChip(entry.target.id);
      },
      { rootMargin: '-25% 0px -65% 0px' }
    );
    $$('.menu-section').forEach((section) => spy.observe(section));
  }

  function renderMenu() {
    clear(nodes.sections);
    clear(nodes.chips);
    controls.clear();
    $('#menu-error').hidden = true;
    const categories = ((state.data.menu || {}).categories || []).filter((category) => Array.isArray(category.items) && category.items.length > 0);
    $('#menu-empty').hidden = categories.length > 0;
    nodes.chips.hidden = categories.length < 2;
    categories.forEach((category, index) => {
      const sectionId = `cat-${index}`;
      nodes.chips.append(
        el('button', {
          type: 'button',
          class: ['chip', index === 0 ? 'is-active' : ''],
          text: category.name,
          dataset: { target: sectionId },
          on: { click: () => scrollToSection(sectionId) }
        })
      );
      nodes.sections.append(
        el(
          'section',
          { class: 'menu-section', id: sectionId },
          el('h2', { class: 'menu-section__title', text: category.name }),
          el('div', { class: 'dishes' }, category.items.map((item) => dishCard(item)))
        )
      );
    });
    renderAllControls();
    observeSections();
  }

  function cartSummary() {
    let count = 0;
    let total = 0;
    for (const [id, quantity] of state.cart) {
      const item = state.items.get(id);
      if (!item) continue;
      count += quantity;
      total += cents(item.price) * quantity;
    }
    return { count, total };
  }

  function renderCart() {
    const { count, total } = cartSummary();
    const totalText = money(centsToString(total));
    $('#cart-count').textContent = String(count);
    $('#cart-total').textContent = totalText;
    $('#cart-sheet-total').textContent = totalText;
    nodes.cartBar.classList.toggle('is-visible', count > 0 && state.canOrder);
    const lines = $('#cart-lines');
    clear(lines);
    for (const [id, quantity] of state.cart) {
      const item = state.items.get(id);
      if (!item) continue;
      lines.append(
        el(
          'div',
          { class: 'cart-line' },
          el(
            'div',
            { class: 'grow' },
            el('div', { class: 'text-strong', text: item.name }),
            el('div', { class: 'text-sm text-muted', text: `${money(item.price)} l'unité` })
          ),
          stepper(id, quantity, item.name),
          el('strong', { class: 'nowrap', text: money(centsToString(cents(item.price) * quantity)) })
        )
      );
    }
    if (count === 0 && cartDrawer.isOpen()) cartDrawer.close();
  }

  function changeQty(id, delta) {
    if (!state.canOrder) return;
    const item = state.items.get(id);
    if (!item || !item.available) return;
    const current = state.cart.get(id) || 0;
    const next = clamp(current + delta, 0, MAX_QTY);
    if (next === current) {
      if (delta > 0) toast(`Maximum ${MAX_QTY} par article`);
      return;
    }
    if (current === 0 && state.cart.size >= MAX_LINES) {
      toast('Panier complet : 30 articles différents maximum', { type: 'error' });
      return;
    }
    const focused = Boolean(controls.get(id) && controls.get(id).contains(document.activeElement));
    if (next === 0) state.cart.delete(id);
    else state.cart.set(id, next);
    persistCart();
    renderControl(id, focused);
    renderCart();
  }

  function showError(error) {
    const notFound = error instanceof ApiError && error.status === 404;
    $('#menu-error-title').textContent = notFound ? 'Restaurant introuvable' : 'Connexion impossible';
    $('#menu-error-text').textContent = notFound
      ? 'Ce lien n\'est plus valide. Scannez à nouveau le QR code de votre table.'
      : errorMessage(error);
    $('#menu-retry').hidden = notFound;
    $('#menu-error').hidden = false;
    $('#menu-empty').hidden = true;
    nodes.chips.hidden = true;
  }

  async function loadMenu(silent) {
    try {
      state.data = await fetchPublicMenu(slug);
      state.loadedAt = Date.now();
      indexMenu();
      pruneCart();
      applyRestaurant();
      renderMenu();
      renderCart();
      return true;
    } catch (error) {
      if (!silent) showError(error);
      return false;
    }
  }

  async function leaveSplash(startedAt) {
    await sleep(Math.max(0, SPLASH_MIN_MS - (performance.now() - startedAt)));
    const splash = $('#splash');
    if (!splash) return;
    splash.classList.add('is-leaving');
    setTimeout(() => splash.remove(), 900);
    staggerIn($$('.dish').slice(0, 12), { step: 45, start: 250 });
  }

  function statusStep(status) {
    if (status === 'preparing') return 2;
    if (status === 'delivered') return 3;
    return 1;
  }

  function renderTrack() {
    const order = state.order;
    nodes.trackOpen.hidden = !order;
    if (!order) return;
    const step = statusStep(order.status);
    nodes.timeline.dataset.step = String(step);
    $$('.timeline__step', nodes.timeline).forEach((node) => {
      const position = Number(node.dataset.step);
      const done = position < step || (step === 3 && position === 3);
      node.classList.toggle('is-done', done);
      node.classList.toggle('is-current', position === step && !done);
    });
    const texts = {
      new: ['Commande envoyée', 'La cuisine a bien reçu votre commande.'],
      preparing: ['En préparation', 'Votre commande est en cours de préparation.'],
      delivered: ['Bon appétit', 'Votre commande a été livrée à votre table.']
    };
    const [title, subtitle] = texts[order.status] || texts.new;
    $('#track-title').textContent = title;
    $('#track-subtitle').textContent = subtitle;
    const lines = $('#track-lines');
    clear(lines);
    const format = (value) => formatMoney(value, order.currency);
    for (const line of order.lines) {
      lines.append(
        el(
          'div',
          { class: 'list-item' },
          el('span', { class: 'text-strong nowrap', text: `${line.qty} ×` }),
          el('span', { class: 'grow', text: line.name }),
          el('span', { class: 'nowrap', text: format(centsToString(cents(line.price) * line.qty)) })
        )
      );
    }
    $('#track-total').textContent = format(order.total);
    $('#track-table').textContent = `Table ${order.table}`;
    $('#track-paid').textContent = order.paid ? 'Payée' : 'À régler auprès du restaurant';
  }

  function schedulePoll(delay) {
    clearTimeout(state.pollTimer);
    if (!state.order) return;
    if (state.order.status === 'delivered' && state.order.paid) return;
    state.pollTimer = setTimeout(poll, delay);
  }

  async function poll() {
    const order = state.order;
    if (!order || document.hidden) return;
    try {
      const result = await api(`/api/orders/${order.id}/status?k=${encodeURIComponent(order.token)}`, { auth: false, retries: 0, timeout: 15000 });
      state.pollFailures = 0;
      const changed = result.status !== order.status;
      order.status = result.status;
      order.paid = Boolean(result.paid);
      persistOrder();
      renderTrack();
      if (changed && !trackDrawer.isOpen()) {
        if (result.status === 'preparing') toast('Votre commande est en préparation');
        if (result.status === 'delivered') toast('Votre commande est servie. Bon appétit !', { type: 'success' });
      }
      schedulePoll(order.status === 'delivered' ? 20000 : 5000);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) {
        state.order = null;
        persistOrder();
        renderTrack();
        return;
      }
      state.pollFailures += 1;
      schedulePoll(Math.min(60000, 5000 * 2 ** state.pollFailures));
    }
  }

  async function submitOrder(event) {
    event.preventDefault();
    if (state.submitting) return;
    const form = nodes.cartSheet;
    setFormError(form, '');
    if (!state.canOrder || !state.creds) {
      setFormError(form, 'Scannez le QR code de votre table pour commander.');
      return;
    }
    if (state.cart.size === 0) return;
    const items = Array.from(state.cart.entries()).map(([id, qty]) => ({ id, qty }));
    const note = $('#cart-note').value.trim();
    const snapshot = Array.from(state.cart.entries())
      .map(([id, qty]) => {
        const item = state.items.get(id);
        return item ? { name: item.name, price: item.price, qty } : null;
      })
      .filter(Boolean);
    const submit = $('#cart-submit');
    state.submitting = true;
    setBusy(submit, true);
    try {
      const body = { slug, table: state.creds.t, token: state.creds.k, items };
      if (note) body.note = note;
      const result = await api('/api/orders', { method: 'POST', auth: false, body });
      state.order = {
        id: result.orderId,
        token: result.trackingToken,
        table: state.creds.t,
        lines: snapshot,
        total: result.total,
        currency: result.currency === 'CDF' ? 'CDF' : 'USD',
        status: 'new',
        paid: false,
        createdAt: Date.now()
      };
      persistOrder();
      state.cart.clear();
      persistCart();
      $('#cart-note').value = '';
      renderAllControls();
      renderCart();
      cartDrawer.close();
      renderTrack();
      setTimeout(() => trackDrawer.open(), 380);
      schedulePoll(4000);
    } catch (error) {
      setFormError(form, errorMessage(error));
      if (error instanceof ApiError && [400, 409].includes(error.status)) {
        await loadMenu(true);
        renderCart();
      }
    } finally {
      state.submitting = false;
      setBusy(submit, false);
    }
  }

  async function start() {
    const startedAt = performance.now();
    restoreCart();
    restoreOrder();
    $('#view-menu').hidden = false;
    $('#view-home').hidden = true;
    const initialName = document.title.endsWith(' - Menu') ? document.title.slice(0, -7) : null;
    if (initialName) {
      $('#splash-name').textContent = initialName;
      $('#menu-name').textContent = initialName;
    }
    const sharedImage = document.querySelector('meta[property="og:image"]');
    const sharedUrl = sharedImage ? safeImageUrl(sharedImage.content) : null;
    if (sharedUrl && sharedUrl.includes('/storage/')) $('#splash-logo').src = sharedUrl;
    if (state.creds) $('#splash-tag').textContent = `Table ${state.creds.t}`;
    finishLoading();

    $('#cart-close').addEventListener('click', () => cartDrawer.close());
    $('#track-close').addEventListener('click', () => trackDrawer.close());
    $('#track-new').addEventListener('click', () => trackDrawer.close());
    $('#cart-clear').addEventListener('click', () => {
      state.cart.clear();
      persistCart();
      renderAllControls();
      renderCart();
    });
    $('#cart-open').addEventListener('click', () => {
      if (trackDrawer.isOpen()) trackDrawer.close();
    });
    nodes.trackOpen.addEventListener('click', () => {
      if (cartDrawer.isOpen()) cartDrawer.close();
      renderTrack();
    });
    nodes.cartSheet.addEventListener('submit', submitOrder);
    $('#menu-retry').addEventListener('click', async () => {
      $('#menu-error').hidden = true;
      await loadMenu(false);
    });
    onResume(() => {
      if (state.data && Date.now() - state.loadedAt > 60000) loadMenu(true);
      if (state.order) schedulePoll(300);
    });

    await loadMenu(false);
    renderTrack();
    if (state.order) schedulePoll(1500);
    await leaveSplash(startedAt);
  }

  return { start };
}

function startMenu(slug, params) {
  const credentials = readCredentials(slug, params);
  return createMenuApp(slug, credentials).start();
}

function boot() {
  registerServiceWorker();
  hydrateIcons();
  wakeServer();
  const params = getParams();
  const slug = params.get('r');
  if (slug && SLUG_RE.test(slug)) {
    startMenu(slug, params).catch(() => {
      finishLoading();
      toast('Impossible de charger le menu. Réessayez.', { type: 'error' });
    });
    return;
  }
  startHome();
}

try {
  boot();
} catch (error) {
  finishLoading();
  $('#view-home').hidden = false;
}
