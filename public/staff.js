import {
  $,
  $$,
  el,
  clear,
  icon,
  api,
  ApiError,
  errorMessage,
  confirmDialog,
  toast,
  setBusy,
  setFormError,
  formValues,
  formatMoney,
  formatDate,
  formatDateTime,
  formatTime,
  timeAgo,
  daysUntil,
  todayKey,
  isEmail,
  passwordIssues,
  passwordStrength,
  normalizeMoneyInput,
  copyText,
  downloadDataUrl,
  countUp,
  observeReveal,
  staggerIn,
  uid,
  store,
  getParams,
  stripParams,
  getSession,
  login,
  logout,
  registerRestaurant,
  joinTeam,
  fetchMe,
  fetchTodayOrders,
  fetchTodayStats,
  fetchMenuDocument,
  fetchTables,
  watchOrders,
  watchStats,
  onResume,
  uploadImage,
  playAlert,
  isStandalone,
  isIos,
  canPromptInstall,
  promptInstall,
  registerServiceWorker,
  wakeServer,
  prefersReducedMotion,
  sleep,
  ROLE_LABELS,
  STATE_LABELS,
  ORDER_LABELS
} from '/core.js';
import {
  saveSnapshot,
  loadSnapshot,
  clearSnapshot,
  newClientId,
  queuedOrders,
  enqueueOrder,
  updateQueued,
  removeQueued,
  isNetworkError,
  syncQueue
} from '/offline.js';

const NAV = [
  { id: 'orders', label: 'Commandes', icon: 'list', roles: ['owner', 'waiter', 'kitchen'] },
  { id: 'tables', label: 'Tables', icon: 'grid', roles: ['owner', 'waiter'] },
  { id: 'cash', label: 'Caisse', icon: 'chart', roles: ['owner'] },
  { id: 'menu', label: 'Menu', icon: 'utensils', roles: ['owner'] },
  { id: 'qr', label: 'Tables et QR', icon: 'qr', roles: ['owner'] },
  { id: 'team', label: 'Équipe', icon: 'users', roles: ['owner'] },
  { id: 'billing', label: 'Abonnement', icon: 'wallet', roles: ['owner'] },
  { id: 'settings', label: 'Mon restaurant', icon: 'home', roles: ['owner'] },
  { id: 'profile', label: 'Profil', icon: 'user', roles: ['owner', 'waiter', 'kitchen'], sidebar: false }
];
const PROFILE_SHORTCUTS = ['qr', 'team', 'billing', 'settings'];

const STATUSES = ['new', 'preparing', 'delivered'];
const BADGE_BY_STATUS = { new: 'badge--new', preparing: 'badge--prep', delivered: 'badge--done' };
const SOUND_KEY = 'tablo:sound';
const IOS_HINT_KEY = 'tablo:ios-hint';
const DAY_MS = 86400000;
const BASE_TITLE = 'Espace restaurant - Tablo';
const DELIVERED_LIMIT = 40;

const state = {
  me: null,
  role: null,
  restaurant: null,
  currency: 'USD',
  orders: new Map(),
  tables: [],
  stats: null,
  view: null,
  unsubscribe: [],
  soundOn: store.get(SOUND_KEY, true) !== false,
  online: true,
  fresh: new Set(),
  cards: new Map(),
  tiles: new Map(),
  menu: { draft: null, dirty: false, version: 0 },
  qr: new Map(),
  billing: null,
  drawer: null,
  timers: [],
  ready: false,
  offline: false,
  offlineMenu: null
};

let cashMode = 'day';
let cashMonthValue = '';
let cashMonthReport = null;

function currentMonthKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function aggregateItemsFromOrders(ordersList) {
  const map = new Map();
  let ordersCount = 0;
  let totalAmount = 0;
  let paidAmount = 0;
  for (const order of ordersList) {
    ordersCount += 1;
    const total = Number(order.total) || 0;
    totalAmount += total;
    if (order.paid) paidAmount += total;
    for (const item of order.items || []) {
      const name = String(item.name || 'Article').trim();
      const qty = Math.max(0, Number(item.qty) || 0);
      const price = Number(item.price) || 0;
      const revenue = qty * price;
      const current = map.get(name) || { name, qty: 0, revenue: 0 };
      current.qty += qty;
      current.revenue += revenue;
      map.set(name, current);
    }
  }
  const items = Array.from(map.values()).sort((a, b) => b.revenue - a.revenue || b.qty - a.qty);
  return { orders_count: ordersCount, total_amount: totalAmount, paid_amount: paidAmount, items };
}

function renderDays(list) {
  if (cashMode !== 'month' || !cashMonthReport || !Array.isArray(cashMonthReport.days)) return;
  if (cashMonthReport.days.length) list.append(el('div', { class: 'list-item text-strong', text: 'Historique par jour' }));
  for (const day of cashMonthReport.days) {
    list.append(
      el(
        'details',
        { class: 'list-item' },
        el('summary', { text: `${day.date.split('-').reverse().join('/')} · ${day.orders} commande(s) · ${money(day.total)}` }),
        Object.entries(day.dishes).map(([name, qty]) => el('div', { class: 'text-xs', text: `${qty} × ${name}` })),
        (day.list || []).map((order) =>
          el(
            'div',
            { class: 'row row--between' },
            el('span', { class: 'text-sm', text: `${formatTime(order.created_at)} · Table ${order.table_number} · ${money(order.total)}` }),
            el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Supprimer', on: { click: () => openRemove(order) } })
          )
        )
      )
    );
  }
}

function renderSoldItems(items, grandTotal) {
  const list = $('#cash-items-list');
  const empty = $('#cash-items-empty');
  const badge = $('#cash-items-total');
  if (!list || !empty) return;
  clear(list);
  const totalQty = items.reduce((sum, item) => sum + (Number(item.qty) || 0), 0);
  if (badge) badge.textContent = `${totalQty} plat${totalQty > 1 ? 's' : ''}`;
  empty.hidden = items.length > 0;
  for (const item of items) {
    const rev = Number(item.revenue) || 0;
    const share = grandTotal > 0 ? Math.round((rev / grandTotal) * 100) : 0;
    list.append(
      el(
        'div',
        { class: 'list-item row row--between' },
        el(
          'div',
          { class: 'grow' },
          el('div', { class: 'text-strong', text: item.name }),
          el('div', { class: 'text-xs text-muted', text: `${item.qty} vendu${item.qty > 1 ? 's' : ''} · ${share} % du total` })
        ),
        el('strong', { class: 'nowrap', text: money(rev) })
      )
    );
  }
  renderDays(list);
}

async function loadMonthlySales(monthKey) {
  if (!state.restaurant || state.role !== 'owner') return;
  try {
    const data = await api(`/api/sales?month=${encodeURIComponent(monthKey)}`);
    if (data) {
      cashMonthReport = data;
      renderCash(true);
      return;
    }
  } catch (error) {
    cashMonthReport = null;
    toast('Bilan mensuel pas encore activé côté serveur/Supabase. Le détail du jour reste actif.', { type: 'info' });
  }
  renderCash(false);
}

function bindCashControls() {
  const monthInput = $('#cash-month');
  if (monthInput && !monthInput.dataset.bound) {
    monthInput.dataset.bound = '1';
    if (!cashMonthValue) cashMonthValue = currentMonthKey();
    monthInput.value = cashMonthValue;
    monthInput.addEventListener('change', () => {
      if (!monthInput.value) return;
      cashMonthValue = monthInput.value;
      if (cashMode === 'month') loadMonthlySales(cashMonthValue);
    });
  }
  $$('[data-cash-mode]').forEach((btn) => {
    if (btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', () => {
      cashMode = btn.dataset.cashMode === 'month' ? 'month' : 'day';
      $$('[data-cash-mode]').forEach((node) => node.classList.toggle('is-active', node.dataset.cashMode === cashMode));
      if (monthInput) monthInput.hidden = cashMode !== 'month';
      const live = $('#cash-live');
      if (live) live.hidden = cashMode !== 'day';
      if (cashMode === 'month') {
        if (!cashMonthValue) cashMonthValue = currentMonthKey();
        if (monthInput) monthInput.value = cashMonthValue;
        loadMonthlySales(cashMonthValue);
      } else {
        renderCash(true);
      }
    });
  });
}

function printOrderReceipt(order) {
  const zone = $('#receipt-print');
  if (!zone) {
    toast('Zone de reçu introuvable dans app.html.', { type: 'error' });
    return;
  }
  clear(zone);
  const restName = (state.restaurant && state.restaurant.name) || 'Tablo';
  const rows = (order.items || []).map((item) => {
    const qty = Number(item.qty) || 0;
    const price = Number(item.price) || 0;
    return el(
      'div',
      { class: 'receipt__row' },
      el('span', { text: `${qty}× ${String(item.name || 'Article')}` }),
      el('span', { text: money(qty * price) })
    );
  });
  zone.append(
    el(
      'div',
      { class: 'receipt' },
      el('h2', { class: 'receipt__title', text: restName }),
      [state.restaurant.address, state.restaurant.phone && `Tél : ${state.restaurant.phone}`, state.restaurant.contactEmail]
        .filter(Boolean)
        .map((text) => el('div', { class: 'receipt__meta', text })),
      el('div', { class: 'receipt__line' }),
      el('div', { class: 'receipt__meta', text: `Table ${order.table_number} · ${formatDateTime(order.created_at)}` }),
      el('div', { class: 'receipt__meta', text: `Commande #${order.ref || String(order.id).slice(0, 8).toUpperCase()}` }),
      el('div', { class: 'receipt__line' }),
      el('div', { class: 'receipt__items' }, rows),
      el('div', { class: 'receipt__line' }),
      el('div', { class: 'receipt__row receipt__total' }, el('span', { text: 'TOTAL' }), el('span', { text: money(order.total) })),
      el('div', { class: 'receipt__meta', text: order.paid ? 'Statut : PAYÉ' : 'Statut : À PAYER' }),
      order.note ? el('div', { class: 'receipt__note', text: `Note : ${order.note}` }) : null,
      el('div', { class: 'receipt__foot', text: state.restaurant.receiptFooter || 'Merci pour votre visite !' })
    )
  );
  document.body.classList.add('is-printing-receipt');
  const cleanup = () => {
    document.body.classList.remove('is-printing-receipt');
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  setTimeout(() => window.print(), 60);
}

const cents = (value) => {
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
};

const money = (value) => formatMoney(value, state.currency);

function computeState(restaurant) {
  if (restaurant.status !== 'approved') return restaurant.status;
  if (restaurant.blockedManually) return 'blocked';
  if (!restaurant.paidUntil) return 'blocked';
  const end = Date.parse(restaurant.paidUntil);
  const now = Date.now();
  if (now <= end) return 'active';
  if (now <= end + restaurant.graceDays * DAY_MS) return 'grace';
  return 'blocked';
}

const canWrite = () => Boolean(state.restaurant) && state.restaurant.status === 'approved' && computeState(state.restaurant) !== 'blocked';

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

function openDialog(dialog) {
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

function closeDialog(dialog) {
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

function setupDialogs() {
  $$('dialog.dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
    $$('[data-close]', dialog).forEach((button) => button.addEventListener('click', () => closeDialog(dialog)));
  });
}

function authPanelFromHash() {
  const hash = window.location.hash;
  if (hash === '#inscription') return 'register';
  if (hash === '#invitation') return 'join';
  return 'login';
}

function switchPanel(name) {
  for (const panel of $$('[data-panel]')) {
    const active = panel.dataset.panel === name;
    panel.hidden = !active;
    if (active) {
      panel.classList.remove('view-enter');
      void panel.offsetWidth;
      panel.classList.add('view-enter');
    }
  }
  const base = window.location.pathname + window.location.search;
  const hash = name === 'register' ? '#inscription' : name === 'join' ? '#invitation' : '';
  window.history.replaceState(null, '', base + hash);
  const first = $(`[data-panel="${name}"] input`);
  if (first && name !== 'success' && window.matchMedia && window.matchMedia('(min-width: 960px)').matches) first.focus();
}

function showAuth(panel, message) {
  stopRealtime();
  state.ready = false;
  $('#view-app').hidden = true;
  $('#view-auth').hidden = false;
  switchPanel(panel || authPanelFromHash());
  if (message) setFormError($('#login-form'), message);
  finishLoading();
}

function setupAuthForms() {
  $$('[data-go]').forEach((button) => button.addEventListener('click', () => switchPanel(button.dataset.go)));
  $$('[data-toggle-password]').forEach((button) => {
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      const input = document.getElementById(button.dataset.togglePassword);
      const visible = input.type === 'text';
      input.type = visible ? 'password' : 'text';
      button.setAttribute('aria-label', visible ? 'Afficher le mot de passe' : 'Masquer le mot de passe');
      clear(button);
      button.append(icon(visible ? 'eye' : 'lock', 20));
    });
  });
  for (const [inputId, meterId] of [['reg-password', 'reg-meter'], ['join-password', 'join-meter']]) {
    $(`#${inputId}`).addEventListener('input', (event) => {
      $(`#${meterId}`).dataset.level = String(passwordStrength(event.target.value));
    });
  }
  window.addEventListener('hashchange', () => {
    if (!$('#view-auth').hidden) switchPanel(authPanelFromHash());
  });

  const loginForm = $('#login-form');
  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(loginForm, '');
    const values = formValues(loginForm);
    if (!isEmail(values.email) || !values.password) {
      setFormError(loginForm, 'Saisissez votre adresse e-mail et votre mot de passe.');
      return;
    }
    const button = $('button[type="submit"]', loginForm);
    setBusy(button, true);
    try {
      await login(values.email.toLowerCase(), values.password);
      await loadApp();
    } catch (error) {
      setFormError(loginForm, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  });

  const registerForm = $('#register-form');
  registerForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(registerForm, '');
    const values = formValues(registerForm);
    const issues = passwordIssues(values.password || '');
    if (!values.name || values.name.length < 2) return setFormError(registerForm, 'Indiquez le nom de votre restaurant.');
    if (!values.ownerName) return setFormError(registerForm, 'Indiquez votre nom.');
    if (!isEmail(values.email)) return setFormError(registerForm, 'Adresse e-mail invalide.');
    if (issues.length > 0) return setFormError(registerForm, `Mot de passe : ${issues.join(', ')}.`);
    if (!$('#reg-accept').checked) return setFormError(registerForm, 'Cochez la case pour accepter les conditions et la politique de confidentialité.');
    const button = $('button[type="submit"]', registerForm);
    setBusy(button, true);
    try {
      await registerRestaurant({
        email: values.email.toLowerCase(),
        password: values.password,
        name: values.name,
        ownerName: values.ownerName,
        currency: values.currency === 'CDF' ? 'CDF' : 'USD'
      });
      await finishSignup(values.email.toLowerCase(), values.password, 'Votre restaurant est créé. Connexion en cours...');
    } catch (error) {
      setFormError(registerForm, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
    return undefined;
  });

  const joinForm = $('#join-form');
  joinForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(joinForm, '');
    const values = formValues(joinForm);
    const issues = passwordIssues(values.password || '');
    if (!values.code || values.code.length < 8) return setFormError(joinForm, 'Saisissez votre code d\'invitation.');
    if (!values.name) return setFormError(joinForm, 'Indiquez votre nom.');
    if (!isEmail(values.email)) return setFormError(joinForm, 'Adresse e-mail invalide.');
    if (issues.length > 0) return setFormError(joinForm, `Mot de passe : ${issues.join(', ')}.`);
    if (!$('#join-accept').checked) return setFormError(joinForm, 'Cochez la case pour accepter les conditions et la politique de confidentialité.');
    const button = $('button[type="submit"]', joinForm);
    setBusy(button, true);
    try {
      await joinTeam({ code: values.code, email: values.email.toLowerCase(), password: values.password, name: values.name });
      await finishSignup(values.email.toLowerCase(), values.password, 'Bienvenue dans l\'équipe. Connexion en cours...');
    } catch (error) {
      setFormError(joinForm, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
    return undefined;
  });
}

async function finishSignup(email, password, text) {
  $('#success-text').textContent = text;
  switchPanel('success');
  try {
    await login(email, password);
    await sleep(prefersReducedMotion() ? 200 : 1100);
    await loadApp();
  } catch (error) {
    switchPanel('login');
    setFormError($('#login-form'), 'Compte créé. Connectez-vous pour continuer.');
  }
}

function buildNav() {
  const approved = state.restaurant.status === 'approved';
  const items = approved ? NAV.filter((item) => item.roles.includes(state.role)) : [];
  const sidebar = $('#sidebar-nav');
  clear(sidebar);
  for (const item of items.filter((entry) => entry.sidebar !== false)) {
    sidebar.append(
      el(
        'button',
        { type: 'button', class: 'nav-link', dataset: { view: item.id }, on: { click: () => showView(item.id) } },
        icon(item.icon, 20),
        el('span', { text: item.label }),
        item.id === 'orders' ? el('span', { class: 'badge badge--new badge--plain', id: 'nav-orders-badge', hidden: true, text: '0' }) : null
      )
    );
  }
  const mobileTabs = $('#mobile-tabs');
  if (mobileTabs) {
    mobileTabs.hidden = !approved;
    const visible = $$('[data-view]', mobileTabs).filter((tab) => {
      const allowed = items.some((item) => item.id === tab.dataset.view);
      tab.hidden = !allowed;
      return allowed;
    });
    mobileTabs.style.setProperty('--tabs', String(Math.max(visible.length, 1)));
  }
  renderProfileLinks(items);
}

function renderProfileLinks(items) {
  const root = $('#profile-links');
  if (!root) return;
  clear(root);
  const shortcuts = items.filter((item) => PROFILE_SHORTCUTS.includes(item.id));
  root.hidden = shortcuts.length === 0;
  for (const item of shortcuts) {
    root.append(
      el(
        'button',
        { type: 'button', class: 'menu-list__item', on: { click: () => showView(item.id) } },
        el('span', { class: 'menu-list__icon' }, icon(item.icon, 20)),
        el('span', { class: 'menu-list__label', text: item.label }),
        icon('chevron-right', 18)
      )
    );
  }
}

function scrollToTop() {
  const main = $('#main');
  if (main) main.scrollTo({ top: 0 });
  window.scrollTo({ top: 0 });
}

function setActiveNav(id) {
  $$('[data-view]').forEach((node) => node.classList.toggle('is-active', node.dataset.view === id));
  const secondary = PROFILE_SHORTCUTS.includes(id);
  $$('#mobile-tabs [data-view="profile"]').forEach((node) => node.classList.toggle('is-active', id === 'profile' || secondary));
}

function safeAvatar(url) {
  return typeof url === 'string' && /^https:\/\//.test(url) ? url : null;
}

function paintAvatar(node, name, url) {
  if (!node) return;
  clear(node);
  const safe = safeAvatar(url);
  node.classList.toggle('has-photo', Boolean(safe));
  if (safe) {
    const img = el('img', { src: safe, alt: '', width: 80, height: 80, loading: 'lazy' });
    node.append(img);
  } else {
    node.textContent = (name || '?').trim().charAt(0).toUpperCase() || '?';
  }
}

function renderIdentity() {
  const { me, restaurant } = state;
  $('#side-restaurant').textContent = restaurant.name;
  $('#user-name').textContent = me.member.displayName;
  $('#user-role').textContent = ROLE_LABELS[me.member.role] || me.member.role;
  paintAvatar($('#user-avatar'), me.member.displayName, me.member.avatarUrl);
  const logo = $('#side-logo');
  logo.src = restaurant.logoUrl && /^https:\/\//.test(restaurant.logoUrl) ? restaurant.logoUrl : '/icons/icon-96.png';
  const tabAvatar = $('#tab-avatar');
  if (tabAvatar) {
    const photo = safeAvatar(me.member.avatarUrl);
    tabAvatar.hidden = !photo;
    const tabIcon = tabAvatar.parentElement.querySelector('.mobile-tabs__icon');
    if (tabIcon) tabIcon.hidden = Boolean(photo);
    clear(tabAvatar);
    if (photo) tabAvatar.append(el('img', { src: photo, alt: '', width: 24, height: 24 }));
  }
  if (state.view === 'profile') renderProfile();
}

function renderProfile() {
  const { me, restaurant } = state;
  $('#profile-name').textContent = me.member.displayName;
  $('#profile-meta').textContent = `${ROLE_LABELS[me.member.role] || me.member.role} · ${restaurant.name}`;
  $('#profile-display').value = me.member.displayName;
  $('#profile-email').value = (me.user && me.user.email) || '';
  const badge = $('#profile-state');
  badge.className = `badge badge--${restaurant.state || 'active'}`;
  badge.textContent = STATE_LABELS[restaurant.state] || '';
  const photo = safeAvatar(me.member.avatarUrl);
  const img = $('#profile-avatar-img');
  img.hidden = !photo;
  if (photo) img.src = photo;
  const fallback = $('#profile-avatar-fallback');
  fallback.hidden = Boolean(photo);
  fallback.textContent = (me.member.displayName || '?').trim().charAt(0).toUpperCase() || '?';
}

function renderSubscription() {
  const restaurant = state.restaurant;
  if (!restaurant) return;
  const current = computeState(restaurant);
  restaurant.state = current;
  const badge = $('#side-state');
  badge.className = `badge badge--${current}`;
  badge.textContent = STATE_LABELS[current] || current;
  const grace = $('#banner-grace');
  const blocked = $('#banner-blocked');
  grace.hidden = current !== 'grace';
  blocked.hidden = current !== 'blocked';
  if (current === 'grace') {
    $('#banner-grace-text').textContent =
      state.role === 'owner'
        ? `Votre abonnement a expiré le ${formatDate(restaurant.paidUntil)}. Tout continue de fonctionner jusqu'au ${formatDate(restaurant.graceEndsAt)}. Renouvelez-le pour éviter le blocage.`
        : 'L\'abonnement du restaurant a expiré. Prévenez le gérant pour éviter le blocage.';
  }
  if (current === 'blocked') {
    const manual = restaurant.blockedManually;
    $('#banner-blocked-title').textContent = manual ? 'Restaurant bloqué par l\'administration' : restaurant.paidUntil ? 'Abonnement expiré' : 'Abonnement à payer';
    $('#banner-blocked-text').textContent = manual
      ? 'Les données restent visibles, mais les commandes et les modifications sont désactivées. Contactez l\'équipe Tablo.'
      : state.role === 'owner'
        ? 'Les données restent visibles, mais les commandes et les modifications sont désactivées tant que l\'abonnement n\'est pas renouvelé.'
        : 'Les actions sont désactivées. Prévenez le gérant pour renouveler l\'abonnement.';
    $('#banner-pay').hidden = !(state.role === 'owner' && !manual);
  }
}

function showStateScreen() {
  $$('[data-panel-view]').forEach((node) => {
    node.hidden = true;
  });
  const status = state.restaurant.status;
  $('#state-pending').hidden = status !== 'pending';
  $('#state-rejected').hidden = status !== 'rejected';
  $('#topbar-title').textContent = status === 'pending' ? 'Validation en cours' : 'Inscription refusée';
  $('#live-indicator').hidden = true;
  $('#sound-toggle').hidden = true;
}

const TITLES = Object.fromEntries(NAV.map((item) => [item.id, item.label]));

function showView(id, { silent = false } = {}) {
  const allowed = NAV.find((item) => item.id === id && item.roles.includes(state.role));
  if (!allowed || state.restaurant.status !== 'approved') return;
  state.view = id;
  $('#state-pending').hidden = true;
  $('#state-rejected').hidden = true;
  $$('[data-panel-view]').forEach((node) => {
    const active = node.dataset.panelView === id;
    node.hidden = !active;
    if (active) {
      node.classList.remove('view-enter');
      void node.offsetWidth;
      node.classList.add('view-enter');
    }
  });
  $('#topbar-title').textContent = TITLES[id];
  setActiveNav(id);
  if (!silent) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#${id}`);
  scrollToTop();
  if (id === 'profile') renderProfile();
  if (id === 'orders') renderOrders();
  if (id === 'tables') renderTablesView();
  if (id === 'cash') renderCash(true);
  if (id === 'menu') renderMenuEditor();
  if (id === 'qr') loadQrView();
  if (id === 'team') loadTeam();
  if (id === 'billing') loadBilling();
  if (id === 'settings') renderSettings();
}

function setLive(online) {
  state.online = online;
  const indicator = $('#live-indicator');
  indicator.classList.toggle('is-offline', !online);
  indicator.textContent = online ? 'En direct' : state.offline && !navigator.onLine ? 'Hors ligne' : 'Reconnexion...';
}

function normalizeOrder(row) {
  return {
    id: row.id,
    table_number: Number(row.table_number),
    status: STATUSES.includes(row.status) ? row.status : 'new',
    paid: Boolean(row.paid),
    items: Array.isArray(row.items) ? row.items : [],
    total: Number(row.total),
    note: row.note || '',
    created_at: row.created_at,
    updated_at: row.updated_at,
    day: row.day
  };
}

function openSheet(title, ...content) {
  const dialog = el('dialog', { class: 'dialog' });
  dialog.append(
    el(
      'div',
      { class: 'dialog__body stack sheet' },
      el('h2', { class: 'dialog__title', text: title }),
      ...content,
      el('button', { type: 'button', class: 'btn btn--ghost', text: 'Fermer', on: { click: () => dialog.close() } })
    )
  );
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

function openRemove(order) {
  let dialog = null;
  const run = async (index, label) => {
    dialog.close();
    const ok = await confirmDialog({ title: 'Supprimer ?', message: label, confirmLabel: 'Supprimer', danger: true });
    if (!ok) return;
    try {
      await api(`/api/staff/orders/${order.id}/remove`, { method: 'POST', body: { index, count: order.items.length } });
      await Promise.all([loadOrders(), loadStats()]);
      if (cashMode === 'month') await loadMonthlySales(cashMonthValue);
      renderAll();
      toast('Vente mise à jour.', { type: 'success' });
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    }
  };
  const button = (text, index, label) =>
    el('button', { type: 'button', class: 'btn btn--secondary', text, on: { click: () => run(index, label) } });
  dialog = openSheet(
    `Table ${order.table_number}`,
    order.items.length > 1
      ? order.items.map((item, index) => button(`Retirer ${item.qty}× ${item.name}`, index, `${item.qty}× ${item.name} sera retiré.`))
      : null,
    button('Supprimer toute la commande', null, 'La commande entière sera supprimée.')
  );
}

const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

async function openNewOrder() {
  if (!canWrite()) {
    toast('Action indisponible : abonnement expiré ou restaurant bloqué.', { type: 'error' });
    return;
  }
  let menu = null;
  if (!state.offline && navigator.onLine) {
    try {
      menu = await api(`/api/public/menu/${encodeURIComponent(state.restaurant.slug)}`, { retries: 0, timeout: 4000 });
    } catch (error) {
      if (!isNetworkError(error)) {
        toast(errorMessage(error), { type: 'error' });
        return;
      }
    }
  }
  if (!menu && state.offlineMenu) menu = { menu: state.offlineMenu };
  if (!menu) {
    toast('Menu indisponible hors ligne. Ouvrez une fois l\'application avec Internet.', { type: 'error' });
    return;
  }
  const cart = new Map();
  const groups = [];
  let onlySelected = false;
  const total = el('strong', { class: 'order__total', text: money(0) });
  const table = el('input', { class: 'input', id: 'order-table', type: 'number', inputmode: 'numeric', min: '1', max: '999', value: '1', required: true });
  const search = el('input', { class: 'input', id: 'order-search', type: 'search', placeholder: 'Rechercher un plat', autocomplete: 'off', enterkeyhint: 'search', maxlength: '60' });
  const note = el('input', { class: 'input', type: 'text', maxlength: '300', placeholder: 'Note (facultatif)', aria: { label: 'Note' } });
  const empty = el('p', { class: 'order__empty', text: 'Aucun plat trouvé.', role: 'status' });
  const selection = el('button', { type: 'button', class: 'order__selection', aria: { pressed: 'false' } });
  const submit = el('button', { type: 'button', class: 'btn btn--primary order__submit', text: 'Valider la commande' });

  const filter = () => {
    const words = fold(search.value.trim()).split(/\s+/).filter(Boolean);
    let found = 0;
    for (const group of groups) {
      let visible = 0;
      for (const entry of group.entries) {
        const show = words.every((word) => entry.text.includes(word)) && (!onlySelected || cart.has(entry.id));
        entry.row.hidden = !show;
        if (show) visible += 1;
      }
      group.section.hidden = !visible;
      found += visible;
    }
    empty.hidden = found > 0;
  };

  const update = () => {
    let sum = 0;
    let count = 0;
    for (const line of cart.values()) {
      sum += Math.round(Number(line.price) * 100) * line.qty;
      count += line.qty;
    }
    total.textContent = money(sum / 100);
    submit.disabled = !count;
    selection.disabled = !count && !onlySelected;
    selection.textContent = onlySelected ? 'Voir tout le menu' : count ? `Voir la sélection (${count})` : 'Aucun plat choisi';
  };

  const sections = ((menu.menu && menu.menu.categories) || []).map((category) => {
    const entries = (category.items || [])
      .filter((item) => item.available)
      .map((item) => {
        const count = el('output', { class: 'order__qty', text: '0' });
        const step = (text, delta, label) => el('button', { type: 'button', class: 'btn btn--secondary order__step', text, aria: { label: `${label} ${item.name}` }, on: { click: () => change(delta) } });
        const minus = step('−', -1, 'Retirer');
        minus.disabled = true;
        const thumb = el('div', { class: 'order__thumb', aria: { hidden: 'true' } });
        const initial = String(item.name).trim().charAt(0).toUpperCase();
        if (item.image) {
          const photo = el('img', { src: item.image, alt: '', loading: 'lazy', decoding: 'async' });
          photo.addEventListener('error', () => thumb.replaceChildren(initial));
          thumb.append(photo);
        } else thumb.append(initial);
        const row = el(
          'div',
          { class: 'order__item' },
          thumb,
          el('div', { class: 'order__info' }, el('span', { class: 'order__name', text: item.name }), el('span', { class: 'order__price', text: money(item.price) })),
          el('div', { class: 'order__stepper' }, minus, count, step('+', 1, 'Ajouter'))
        );
        function change(delta) {
          const qty = Math.max(0, Math.min(20, ((cart.get(item.id) || {}).qty || 0) + delta));
          if (qty) cart.set(item.id, { price: item.price, qty });
          else cart.delete(item.id);
          count.textContent = String(qty);
          minus.disabled = !qty;
          row.classList.toggle('is-picked', qty > 0);
          update();
        }
        return { id: item.id, row, text: fold(`${item.name} ${category.name} ${item.description || ''}`) };
      });
    const section = el('section', null, el('h3', { class: 'order__category', text: category.name }), ...entries.map((entry) => entry.row));
    groups.push({ section, entries });
    return section;
  });

  const list = el('div', { class: 'order__list' }, ...sections, empty, note);
  const dialog = el('dialog', { class: 'dialog order-dialog', aria: { label: 'Nouvelle commande' } });
  dialog.append(
    el(
      'div',
      { class: 'order__head' },
      el('div', { class: 'order__title' }, el('h2', { class: 'dialog__title', text: 'Nouvelle commande' }), el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text: 'Fermer', on: { click: () => dialog.close() } })),
      el(
        'div',
        { class: 'order__fields' },
        el('div', null, el('label', { class: 'label', for: 'order-table', text: 'Table' }), table),
        el('div', null, el('label', { class: 'label', for: 'order-search', text: 'Recherche' }), search)
      )
    ),
    list,
    el('div', { class: 'order__foot' }, el('div', { class: 'order__summary' }, selection, total), submit)
  );

  search.addEventListener('input', () => {
    onlySelected = false;
    filter();
    update();
    list.scrollTop = 0;
  });
  search.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') search.blur();
  });
  selection.addEventListener('click', () => {
    onlySelected = !onlySelected;
    selection.setAttribute('aria-pressed', String(onlySelected));
    search.value = '';
    filter();
    update();
    list.scrollTop = 0;
  });
  submit.addEventListener('click', async () => {
    if (!cart.size || !table.reportValidity()) return;
    setBusy(submit, true);
    const clientId = newClientId();
    const body = { table: Number(table.value), items: Array.from(cart, ([id, line]) => ({ id, qty: line.qty })) };
    if (note.value.trim()) body.note = note.value.trim();
    try {
      let order = null;
      if (!state.offline && navigator.onLine) {
        try {
          order = await api('/api/staff/orders', { method: 'POST', body: { ...body, clientId }, timeout: 8000 });
        } catch (error) {
          if (!isNetworkError(error)) throw error;
        }
      }
      const queued = !order;
      if (queued) order = buildOfflineOrder(clientId, body, menu);
      if (queued && !enqueueOrder(order)) throw new ApiError(400, 'Mémoire du téléphone pleine : commande non enregistrée.');
      dialog.close();
      if (queued) renderQueue();
      else {
        await Promise.all([loadOrders(), loadStats()]).catch(() => null);
        renderAll();
      }
      const print = await confirmDialog({
        title: queued ? 'Commande enregistrée hors ligne' : 'Commande ajoutée',
        message: 'Imprimer le reçu maintenant ?',
        confirmLabel: 'Imprimer'
      });
      if (print) printOrderReceipt(order);
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    } finally {
      setBusy(submit, false);
    }
  });

  filter();
  update();
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
}

function buildOfflineOrder(clientId, body, menu) {
  const index = new Map();
  for (const category of (menu.menu && menu.menu.categories) || []) {
    for (const item of category.items || []) index.set(item.id, item);
  }
  const items = body.items.map(({ id, qty }) => ({ id, qty, name: index.get(id).name, price: index.get(id).price }));
  const total = items.reduce((sum, item) => sum + cents(item.price) * item.qty, 0) / 100;
  return {
    id: clientId,
    clientId,
    ref: `HL-${clientId.slice(0, 6).toUpperCase()}`,
    restaurantId: state.restaurant.id,
    body,
    items,
    total,
    table_number: body.table,
    note: body.note || '',
    paid: false,
    created_at: new Date().toISOString()
  };
}

function renderQueue() {
  const box = $('#offline-queue');
  if (!box || !state.restaurant) return;
  const orders = queuedOrders(state.restaurant.id);
  clear(box);
  box.hidden = orders.length === 0;
  if (!orders.length) return;
  box.append(el('strong', { text: `En attente de synchronisation (${orders.length})` }));
  for (const order of orders) {
    const remove = async () => {
      const ok = await confirmDialog({ title: 'Supprimer ?', message: 'Cette commande ne sera jamais envoyée.', confirmLabel: 'Supprimer', danger: true });
      if (!ok) return;
      removeQueued(order.clientId);
      renderQueue();
    };
    const retry = () => {
      updateQueued(order.clientId, { error: null });
      renderQueue();
      flushQueue();
    };
    const button = (text, handler) => el('button', { type: 'button', class: 'btn btn--ghost btn--sm', text, on: { click: handler } });
    box.append(
      el(
        'div',
        { class: 'list-item stack stack--sm' },
        el('div', { class: 'text-sm', text: `${order.ref} · Table ${order.table_number} · ${formatTime(order.created_at)} · ${money(order.total)}` }),
        el('div', { class: 'text-xs text-muted', text: order.items.map((item) => `${item.qty}× ${item.name}`).join(', ') }),
        order.error ? el('div', { class: 'text-xs', text: `Refusée : ${order.error}` }) : null,
        el('div', { class: 'cluster' }, button('Reçu', () => printOrderReceipt(order)), order.error ? button('Réessayer', retry) : null, button('Supprimer', remove))
      )
    );
  }
}

async function flushQueue() {
  if (state.offline || !state.ready || !navigator.onLine) return;
  const result = await syncQueue(state.restaurant.id, (body) => api('/api/staff/orders', { method: 'POST', body, timeout: 15000 }));
  renderQueue();
  if (!result.sent) return;
  toast(`${result.sent} commande(s) synchronisée(s).`, { type: 'success' });
  if (result.changed) toast(`${result.changed} total(aux) recalculé(s) avec les prix actuels. Vérifiez.`, { type: 'error', duration: 9000 });
  await Promise.all([loadOrders(), loadStats()]).catch(() => null);
  renderAll();
}

function rememberState() {
  if (!state.ready || state.offline || !state.restaurant || state.restaurant.status !== 'approved') return;
  const previous = loadSnapshot();
  saveSnapshot({
    me: { ...state.me, restaurant: state.restaurant },
    menu: state.menu.dirty && previous ? previous.menu : state.menu.draft,
    tables: state.tables,
    orders: Array.from(state.orders.values())
  });
  state.offlineMenu = loadSnapshot()?.menu || state.menu.draft;
}

function showOffline(snapshot) {
  stopRealtime();
  state.offline = true;
  state.me = snapshot.me;
  state.role = snapshot.me.member.role;
  state.restaurant = snapshot.me.restaurant;
  state.currency = snapshot.menu.currency === 'CDF' ? 'CDF' : 'USD';
  state.offlineMenu = snapshot.menu;
  state.menu.draft = structuredClone(snapshot.menu);
  state.tables = snapshot.tables || [];
  state.orders = new Map((snapshot.orders || []).filter((order) => order.day === todayKey()).map((order) => [order.id, order]));
  state.ready = true;
  $('#view-auth').hidden = true;
  $('#view-app').hidden = false;
  buildNav();
  renderIdentity();
  renderSubscription();
  setLive(false);
  showView('orders');
  renderQueue();
  finishLoading();
}

let reconnecting = false;

async function reconnect() {
  if (!state.offline || reconnecting || !navigator.onLine) return;
  reconnecting = true;
  const snapshot = loadSnapshot();
  try {
    await loadApp();
  } catch (error) {
    if ([401, 403].includes(error.status)) await signOut(errorMessage(error));
    else if (snapshot) showOffline(snapshot);
  } finally {
    reconnecting = false;
  }
}

function setupExtras() {
  const view = $('[data-panel-view="orders"]');
  const add = el('button', { type: 'button', class: 'btn btn--primary', text: 'Nouvelle commande', on: { click: () => {
    if (!['owner', 'waiter'].includes(state.role)) {
      toast('Action réservée au gérant et aux serveurs.', { type: 'error' });
      return;
    }
    openNewOrder();
  } } });
  view.prepend(add);
  add.after(el('div', { class: 'card card--pad stack', id: 'offline-queue', hidden: true }));
  setInterval(() => {
    if ($('#view-app').hidden) return;
    if (state.offline) reconnect();
    else flushQueue().then(rememberState);
  }, 20000);
  window.addEventListener('offline', () => {
    if (state.ready) setLive(false);
  });
  const fields = [['address', 'Adresse', 'text', 200], ['phone', 'Téléphone', 'tel', 60], ['contactEmail', 'Email', 'email', 254], ['receiptFooter', 'Message en bas du reçu', 'text', 160]];
  const form = el('form', { class: 'card card--pad stack', id: 'infos-form' });
  for (const [name, label, type, max] of fields) {
    form.append(el('label', { class: 'label', for: `info-${name}`, text: label }), el('input', { class: 'input', id: `info-${name}`, name, type, maxlength: String(max) }));
  }
  form.append(el('button', { class: 'btn btn--primary', type: 'submit', text: 'Enregistrer les informations' }));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const body = Object.fromEntries(fields.map(([name]) => [name, form.elements[name].value.trim()]));
    try {
      await api('/api/restaurant/infos', { method: 'PATCH', body });
      Object.assign(state.restaurant, body);
      toast('Informations enregistrées.', { type: 'success' });
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    }
  });
  $('#settings-form').after(form);
  setInterval(async () => {
    if (document.hidden || $('#view-app').hidden || !state.restaurant) return;
    const known = Array.from(state.orders.keys());
    try {
      const alive = new Set((await fetchTodayOrders(state.restaurant.id)).map((row) => row.id));
      const gone = known.filter((id) => !alive.has(id));
      if (!gone.length) return;
      gone.forEach((id) => state.orders.delete(id));
      renderAll();
    } catch {
      return;
    }
  }, 30000);
}

async function loadOrders() {
  const rows = await fetchTodayOrders(state.restaurant.id);
  state.orders = new Map(rows.map((row) => [row.id, normalizeOrder(row)]));
}

async function loadStats() {
  if (state.role !== 'owner') return;
  state.stats = await fetchTodayStats(state.restaurant.id);
}

async function loadTables() {
  if (!['owner', 'waiter'].includes(state.role)) return;
  state.tables = await fetchTables(state.restaurant.id);
}

async function loadMenuDocument() {
  const doc = await fetchMenuDocument(state.restaurant.id);
  const data = doc.data || {};
  state.currency = data.currency === 'CDF' ? 'CDF' : 'USD';
  state.menu.version = doc.version || 0;
  state.menu.draft = {
    currency: state.currency,
    categories: (Array.isArray(data.categories) ? data.categories : []).map((category) => ({
      id: String(category.id),
      name: String(category.name || ''),
      items: (Array.isArray(category.items) ? category.items : []).map((item) => ({
        id: String(item.id),
        name: String(item.name || ''),
        description: String(item.description || ''),
        price: String(item.price || ''),
        image: typeof item.image === 'string' ? item.image : null,
        available: item.available !== false
      }))
    }))
  };
  state.menu.dirty = false;
}

function stopRealtime() {
  for (const stop of state.unsubscribe) {
    try {
      stop();
    } catch (error) {
      continue;
    }
  }
  state.unsubscribe = [];
  state.timers.forEach((timer) => clearInterval(timer));
  state.timers = [];
}

async function startRealtime() {
  stopRealtime();
  const id = state.restaurant.id;
  let wasOffline = false;
  state.unsubscribe.push(
    await watchOrders(id, onOrderChange, (status) => {
      if (status === 'SUBSCRIBED') {
        setLive(true);
        if (wasOffline) {
          wasOffline = false;
          loadOrders().then(renderAll).catch(() => null);
        }
      } else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) {
        wasOffline = true;
        setLive(false);
      }
    })
  );
  if (state.role === 'owner') state.unsubscribe.push(await watchStats(id, onStatsChange, () => null));
  state.timers.push(setInterval(refreshClock, 30000));
}

function refreshClock() {
  renderSubscription();
  $$('[data-time]').forEach((node) => {
    node.textContent = timeLabel(node.dataset.time);
  });
}

function renderAll() {
  renderOrders();
  renderTablesView();
  if (state.view === 'cash' && cashMode === 'day') renderCash(false);
}

function onStatsChange(payload) {
  const row = payload.new;
  if (!row || row.day !== todayKey()) return;
  state.stats = row;
  if (state.view === 'cash' && cashMode === 'day') renderCash(false);
}

function onOrderChange(payload) {
  if (payload.eventType === 'DELETE') {
    const id = payload.old && payload.old.id;
    if (id) state.orders.delete(id);
    renderAll();
    return;
  }
  const row = payload.new;
  if (!row || row.day !== todayKey()) return;
  const existed = state.orders.has(row.id);
  const order = normalizeOrder(row);
  state.orders.set(order.id, order);
  if (payload.eventType === 'INSERT' && !existed) {
    state.fresh.add(order.id);
    setTimeout(() => state.fresh.delete(order.id), 3500);
    if (state.soundOn) playAlert();
    toast(`Nouvelle commande : table ${order.table_number}`, { type: 'success' });
  }
  renderAll();
}

const timeLabel = (iso) => `${formatTime(iso)} · ${timeAgo(iso)}`;

async function setStatus(order, status) {
  try {
    await api(`/api/orders/${order.id}/status`, { method: 'PATCH', body: { status } });
    order.status = status;
    state.orders.set(order.id, order);
    renderAll();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
    if (error instanceof ApiError && error.status === 409) {
      await loadOrders();
      renderAll();
    }
  }
}

async function payTable(number) {
  const accepted = await confirmDialog({
    title: `Table ${number} payée ?`,
    message: 'Toutes les commandes en attente de paiement de cette table seront marquées comme payées.',
    confirmLabel: 'Oui, table payée'
  });
  if (!accepted) return;
  try {
    await api(`/api/tables/${number}/pay`, { method: 'POST' });
    for (const order of state.orders.values()) if (order.table_number === number) order.paid = true;
    renderAll();
    toast(`Table ${number} marquée comme payée`, { type: 'success' });
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

function actionButton(label, variant, handler, forceEnabled = false) {
  const writable = forceEnabled || canWrite();
  return el('button', {
    type: 'button',
    class: ['btn', 'btn--sm', variant],
    text: label,
    disabled: !writable,
    title: writable ? null : 'Action indisponible : abonnement expiré ou restaurant bloqué',
    on: {
      click: async (event) => {
        const button = event.currentTarget;
        setBusy(button, true);
        try {
          await handler();
        } finally {
          setBusy(button, false);
        }
      }
    }
  });
}

function orderActions(order) {
  const actions = [];
  const kitchen = state.role === 'kitchen' || state.role === 'owner';
  const waiter = state.role === 'waiter' || state.role === 'owner';
  if (order.status === 'new' && kitchen) actions.push(actionButton('Préparer', 'btn--primary', () => setStatus(order, 'preparing')));
  if ((order.status === 'new' || order.status === 'preparing') && waiter) {
    actions.push(actionButton('Livrée', order.status === 'new' ? 'btn--secondary' : 'btn--primary', () => setStatus(order, 'delivered')));
  }
  if (order.status === 'delivered' && !order.paid && waiter) {
    actions.push(actionButton('Table payée', 'btn--primary', () => payTable(order.table_number)));
  }
  if (waiter) {
    if (!order.paid || state.role === 'owner') actions.push(actionButton('Supprimer', 'btn--danger', async () => openRemove(order)));
    actions.push(actionButton('Reçu', 'btn--ghost', async () => printOrderReceipt(order), true));
  }
  return actions;
}

function buildOrderCard(order) {
  const items = order.items.map((item) => el('li', null, el('b', { text: `${item.qty}×` }), el('span', { text: String(item.name) })));
  return el(
    'article',
    { class: ['order-card', state.fresh.has(order.id) ? 'is-fresh' : ''], dataset: { status: order.status, id: order.id } },
    el(
      'div',
      { class: 'order-card__head' },
      el('span', { class: 'order-card__table' }, el('small', { text: 'Table' }), String(order.table_number)),
      el('span', { class: 'text-xs text-muted nowrap', dataset: { time: order.created_at }, text: timeLabel(order.created_at) })
    ),
    el('ul', { class: 'order-card__items' }, items),
    order.note ? el('div', { class: 'order-card__note', text: order.note }) : null,
    el(
      'div',
      { class: 'order-card__foot' },
      el(
        'div',
        { class: 'stack stack--sm' },
        el('strong', { text: money(order.total) }),
        el('div', { class: 'cluster' }, [
          el('span', { class: ['badge', BADGE_BY_STATUS[order.status]], text: ORDER_LABELS[order.status] }),
          el('span', { class: ['badge', order.paid ? 'badge--paid' : 'badge--unpaid'], text: order.paid ? 'Payée' : 'À payer' })
        ])
      ),
      el('div', { class: 'cluster' }, orderActions(order))
    )
  );
}

function renderOrders() {
  if (!state.ready) return;
  const groups = { new: [], preparing: [], delivered: [] };
  for (const order of state.orders.values()) groups[order.status].push(order);
  groups.new.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  groups.preparing.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  groups.delivered.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  groups.delivered = groups.delivered.slice(0, DELIVERED_LIMIT);
  const keep = new Set();
  const writable = canWrite();
  for (const status of STATUSES) {
    const list = $(`#list-${status}`);
    const sorted = groups[status];
    sorted.forEach((order, index) => {
      const signature = `${order.status}|${order.paid}|${writable}|${state.role}`;
      let entry = state.cards.get(order.id);
      if (!entry || entry.signature !== signature) {
        const node = buildOrderCard(order);
        if (entry && entry.node.parentNode) entry.node.replaceWith(node);
        entry = { node, signature };
        state.cards.set(order.id, entry);
      }
      keep.add(order.id);
      if (list.children[index] !== entry.node) list.insertBefore(entry.node, list.children[index] || null);
    });
    while (list.children.length > sorted.length) list.lastElementChild.remove();
    $(`#count-${status}`).textContent = String(sorted.length);
    $(`#filter-count-${status}`).textContent = String(sorted.length);
  }
  for (const [id, entry] of state.cards) {
    if (keep.has(id)) continue;
    entry.node.remove();
    state.cards.delete(id);
  }
  const total = state.orders.size;
  $('#orders-empty').hidden = total > 0;
  $('#board').hidden = total === 0;
  $('#orders-subtitle').textContent = `Aujourd'hui, ${formatDate(new Date().toISOString())}`;
  const pending = groups.new.length;
  const badge = $('#nav-orders-badge');
  if (badge) {
    badge.hidden = pending === 0;
    badge.textContent = String(pending);
  }
  const tabBadge = $('#tab-badge-orders');
  if (tabBadge) {
    tabBadge.hidden = pending === 0;
    tabBadge.textContent = String(pending);
  }
  document.title = pending > 0 ? `(${pending}) ${BASE_TITLE}` : BASE_TITLE;
}

function renderTablesView() {
  if (state.view !== 'tables') return;
  const grid = $('#table-grid');
  const numbers = new Set(state.tables.map((table) => table.number));
  for (const order of state.orders.values()) numbers.add(order.table_number);
  const sorted = Array.from(numbers).sort((a, b) => a - b);
  $('#tables-empty').hidden = sorted.length > 0;
  const writable = canWrite();
  const canPay = state.role === 'owner' || state.role === 'waiter';
  const keep = new Set();
  sorted.forEach((number, index) => {
    const meta = state.tables.find((table) => table.number === number);
    let count = 0;
    let open = 0;
    let unpaid = 0;
    for (const order of state.orders.values()) {
      if (order.table_number !== number) continue;
      count += 1;
      if (order.status !== 'delivered') open += 1;
      if (!order.paid) unpaid += cents(order.total.toFixed(2));
    }
    const signature = `${count}|${open}|${unpaid}|${meta ? meta.active : 'x'}|${meta ? meta.label : ''}|${writable}`;
    let entry = state.tiles.get(number);
    if (!entry || entry.signature !== signature) {
      const kind = unpaid > 0 ? 'is-unpaid' : count > 0 ? 'is-paid' : 'is-empty';
      const badgeClass = unpaid > 0 ? 'badge--unpaid' : count > 0 ? 'badge--paid' : 'badge--plain';
      const badgeText = unpaid > 0 ? 'À payer' : count > 0 ? 'Payée' : 'Libre';
      const node = el(
        'article',
        { class: ['table-tile', kind], dataset: { table: number } },
        el('div', { class: 'row row--between' }, el('span', { class: 'table-tile__num', text: String(number) }), el('span', { class: ['badge', badgeClass], text: badgeText })),
        meta && meta.label ? el('div', { class: 'text-sm text-strong truncate', text: meta.label }) : null,
        el('div', { class: 'text-sm text-muted', text: meta && meta.active === false ? 'Table désactivée' : count === 0 ? 'Aucune commande' : `${count} commande${count > 1 ? 's' : ''}${open > 0 ? `, ${open} en cours` : ''}` }),
        unpaid > 0 ? el('div', { class: 'text-strong', text: `${money(unpaid / 100)} à encaisser` }) : null,
        unpaid > 0 && canPay
          ? el('button', {
              type: 'button',
              class: 'btn btn--primary btn--sm',
              text: 'Table payée',
              disabled: !writable,
              on: { click: () => payTable(number) }
            })
          : null
      );
      if (entry && entry.node.parentNode) entry.node.replaceWith(node);
      entry = { node, signature };
      state.tiles.set(number, entry);
    }
    keep.add(number);
    if (grid.children[index] !== entry.node) grid.insertBefore(entry.node, grid.children[index] || null);
  });
  while (grid.children.length > sorted.length) grid.lastElementChild.remove();
  for (const [number, entry] of state.tiles) {
    if (keep.has(number)) continue;
    entry.node.remove();
    state.tiles.delete(number);
  }
}

function renderCash(animate) {
  bindCashControls();
  const isMonth = cashMode === 'month';
  const dayAgg = aggregateItemsFromOrders(Array.from(state.orders.values()));
  const stats = isMonth
    ? cashMonthReport || { orders_count: 0, total_amount: 0, paid_amount: 0, items: [] }
    : state.stats || dayAgg;
  const total = Number(stats.total_amount) || 0;
  const paid = Number(stats.paid_amount) || 0;
  const remaining = Math.max(0, total - paid);
  const percent = total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0;
  if (isMonth) {
    const [y, m] = (cashMonthValue || currentMonthKey()).split('-');
    $('#cash-date').textContent = `Bilan du mois ${m}/${y}`;
  } else {
    $('#cash-date').textContent = formatDate(new Date().toISOString());
  }
  const apply = (selector, value, formatter) => {
    const node = $(selector);
    if (animate) countUp(node, value, { format: formatter });
    else node.textContent = formatter(value);
  };
  apply('#stat-orders', Number(stats.orders_count) || 0, (value) => String(Math.round(value)));
  apply('#stat-total', total, money);
  apply('#stat-paid', paid, money);
  apply('#stat-remaining', remaining, money);
  $('#cash-percent').textContent = `${percent} %`;
  $('#cash-progress').style.setProperty('width', `${percent}%`);
  renderSoldItems(isMonth ? (stats.items || []) : dayAgg.items, total || dayAgg.total_amount);
}

function markDirty() {
  state.menu.dirty = true;
  $('#menu-dirty').hidden = false;
}

function iconButton(name, label, handler, extraStyles) {
  const button = el(
    'button',
    { type: 'button', class: 'btn btn--ghost btn--icon btn--sm', aria: { label }, title: label, on: { click: handler } },
    icon(name, 18)
  );
  if (extraStyles) button.firstChild.style.setProperty('transform', extraStyles);
  return button;
}

function moveItem(list, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= list.length) return false;
  [list[index], list[target]] = [list[target], list[index]];
  return true;
}

function setUploaderImage(label, url) {
  const existing = $('img', label);
  if (existing) existing.remove();
  if (typeof url === 'string' && /^https:\/\//.test(url)) {
    const image = el('img', { src: url, alt: '', width: 96, height: 96, decoding: 'async' });
    image.addEventListener('error', () => image.remove());
    label.append(image);
  }
}

function itemRow(category, item) {
  const input = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', aria: { label: 'Choisir une photo du plat' } });
  const uploader = el('label', { class: 'uploader' }, icon('image', 24), input);
  setUploaderImage(uploader, item.image);
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    uploader.classList.add('is-loading');
    try {
      item.image = await uploadImage(file);
      setUploaderImage(uploader, item.image);
      markDirty();
      toast('Photo ajoutée. Pensez à enregistrer le menu.', { type: 'success' });
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    } finally {
      uploader.classList.remove('is-loading');
    }
  });
  const name = el('input', { class: 'input', type: 'text', value: item.name, maxlength: 80, placeholder: 'Nom du plat', aria: { label: 'Nom du plat' } });
  name.addEventListener('input', () => {
    item.name = name.value;
    name.removeAttribute('aria-invalid');
    markDirty();
  });
  const price = el('input', { class: 'input', type: 'text', inputmode: 'decimal', value: item.price, maxlength: 10, placeholder: 'Prix', aria: { label: 'Prix' } });
  price.addEventListener('input', () => {
    item.price = price.value;
    price.removeAttribute('aria-invalid');
    markDirty();
  });
  const description = el('textarea', { class: 'textarea', rows: 2, maxlength: 300, placeholder: 'Description (facultatif)', aria: { label: 'Description' } });
  description.value = item.description;
  description.addEventListener('input', () => {
    item.description = description.value;
    markDirty();
  });
  const available = el('input', { type: 'checkbox', checked: item.available });
  available.addEventListener('change', () => {
    item.available = available.checked;
    markDirty();
  });
  const list = category.items;
  const position = list.indexOf(item);
  return el(
    'div',
    { class: 'editor-item', dataset: { id: item.id } },
    uploader,
    el(
      'div',
      { class: 'stack stack--sm' },
      el('div', { class: 'form-grid form-grid--price' }, name, price),
      description,
      el(
        'div',
        { class: 'row row--wrap' },
        el('label', { class: 'switch' }, available, el('span', { class: 'switch__track' }), el('span', { class: 'text-sm', text: 'Disponible' })),
        el('span', { class: 'grow' }),
        item.image
          ? el('button', {
              type: 'button',
              class: 'btn btn--ghost btn--sm',
              text: 'Retirer la photo',
              on: {
                click: () => {
                  item.image = null;
                  markDirty();
                  renderMenuEditor();
                }
              }
            })
          : null,
        iconButton(
          'chevron-down',
          'Monter le plat',
          () => {
            if (moveItem(list, position, -1)) {
              markDirty();
              renderMenuEditor();
            }
          },
          'rotate(180deg)'
        ),
        iconButton('chevron-down', 'Descendre le plat', () => {
          if (moveItem(list, position, 1)) {
            markDirty();
            renderMenuEditor();
          }
        }),
        iconButton('trash', 'Supprimer le plat', async () => {
          const accepted = await confirmDialog({
            title: 'Supprimer ce plat ?',
            message: item.name ? `« ${item.name} » sera retiré du menu après l'enregistrement.` : 'Ce plat sera retiré du menu après l\'enregistrement.',
            confirmLabel: 'Supprimer',
            danger: true
          });
          if (!accepted) return;
          list.splice(list.indexOf(item), 1);
          markDirty();
          renderMenuEditor();
        })
      )
    )
  );
}

function categoryCard(category) {
  const categories = state.menu.draft.categories;
  const position = categories.indexOf(category);
  const name = el('input', { class: 'input', type: 'text', value: category.name, maxlength: 60, placeholder: 'Nom de la catégorie', aria: { label: 'Nom de la catégorie' } });
  name.addEventListener('input', () => {
    category.name = name.value;
    name.removeAttribute('aria-invalid');
    markDirty();
  });
  const place = el(
    'select',
    { class: 'input cat-place', aria: { label: 'Position de la catégorie' } },
    categories.map((entry, index) => el('option', { value: String(index), text: `Position ${index + 1}` }))
  );
  place.value = String(position);
  place.addEventListener('change', () => {
    categories.splice(position, 1);
    categories.splice(Number(place.value), 0, category);
    markDirty();
    renderMenuEditor();
    toast('Ordre modifié. Appuyez sur Enregistrer.', { type: 'success' });
  });
  const head = el(
    'div',
    { class: 'editor-cat__head' },
    place,
    el('div', { class: 'grow' }, name),
    iconButton(
      'chevron-down',
      'Monter la catégorie',
      () => {
        if (moveItem(categories, position, -1)) {
          markDirty();
          renderMenuEditor();
        }
      },
      'rotate(180deg)'
    ),
    iconButton('chevron-down', 'Descendre la catégorie', () => {
      if (moveItem(categories, position, 1)) {
        markDirty();
        renderMenuEditor();
      }
    }),
    iconButton('trash', 'Supprimer la catégorie', async () => {
      const accepted = await confirmDialog({
        title: 'Supprimer cette catégorie ?',
        message: 'La catégorie et tous ses plats seront retirés du menu après l\'enregistrement.',
        confirmLabel: 'Supprimer',
        danger: true
      });
      if (!accepted) return;
      categories.splice(categories.indexOf(category), 1);
      markDirty();
      renderMenuEditor();
    })
  );
  return el(
    'div',
    { class: 'card editor-cat', dataset: { id: category.id } },
    head,
    category.items.map((item) => itemRow(category, item)),
    el(
      'div',
      { class: 'card__body' },
      el(
        'button',
        {
          type: 'button',
          class: 'btn btn--secondary btn--sm',
          on: {
            click: () => {
              const total = categories.reduce((sum, entry) => sum + entry.items.length, 0);
              if (category.items.length >= 100 || total >= 400) {
                toast('Limite de plats atteinte.', { type: 'error' });
                return;
              }
              category.items.push({ id: uid(), name: '', description: '', price: '', image: null, available: true });
              markDirty();
              renderMenuEditor();
            }
          }
        },
        icon('plus', 16),
        'Ajouter un plat'
      )
    )
  );
}

function renderMenuEditor() {
  const draft = state.menu.draft;
  if (!draft) return;
  const root = $('#menu-editor');
  clear(root);
  $('#menu-currency').value = draft.currency;
  $('#menu-dirty').hidden = !state.menu.dirty;
  $('#menu-editor-empty').hidden = draft.categories.length > 0;
  draft.categories.forEach((category) => root.append(categoryCard(category)));
}

function validateMenu() {
  const draft = state.menu.draft;
  const problems = [];
  const categories = [];
  let invalidNode = null;
  draft.categories.forEach((category, categoryIndex) => {
    const cardNode = $$('.editor-cat', $('#menu-editor'))[categoryIndex];
    const categoryName = category.name.trim();
    if (!categoryName) {
      problems.push('Une catégorie n\'a pas de nom.');
      const field = cardNode && $('.editor-cat__head .input', cardNode);
      if (field) {
        field.setAttribute('aria-invalid', 'true');
        invalidNode = invalidNode || field;
      }
    }
    const items = [];
    category.items.forEach((item, itemIndex) => {
      const row = cardNode && $$('.editor-item', cardNode)[itemIndex];
      const itemName = item.name.trim();
      const price = normalizeMoneyInput(item.price);
      if (!itemName) {
        problems.push('Un plat n\'a pas de nom.');
        const field = row && $$('.input', row)[0];
        if (field) {
          field.setAttribute('aria-invalid', 'true');
          invalidNode = invalidNode || field;
        }
      }
      if (!price) {
        problems.push(`Prix invalide pour « ${itemName || 'plat sans nom'} ».`);
        const field = row && $$('.input', row)[1];
        if (field) {
          field.setAttribute('aria-invalid', 'true');
          invalidNode = invalidNode || field;
        }
      }
      items.push({ id: item.id, name: itemName, description: item.description.trim(), price: price || '0.00', image: item.image, available: item.available });
    });
    categories.push({ id: category.id, name: categoryName, items });
  });
  return { problems, invalidNode, payload: { currency: draft.currency, categories } };
}

async function saveMenu() {
  const { problems, invalidNode, payload } = validateMenu();
  if (problems.length > 0) {
    toast(problems[0], { type: 'error' });
    if (invalidNode) invalidNode.focus();
    return;
  }
  const button = $('#menu-save');
  setBusy(button, true);
  try {
    await api('/api/menu', { method: 'PUT', body: payload });
    state.menu.dirty = false;
    state.currency = payload.currency;
    $('#menu-dirty').hidden = true;
    renderAll();
    toast('Menu enregistré. Il est visible par vos clients.', { type: 'success' });
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  } finally {
    setBusy(button, false);
  }
}

function setupMenuEditor() {
  $('#menu-add-category').addEventListener('click', () => {
    const draft = state.menu.draft;
    if (draft.categories.length >= 30) {
      toast('Maximum 30 catégories.', { type: 'error' });
      return;
    }
    draft.categories.push({ id: uid(), name: '', items: [] });
    markDirty();
    renderMenuEditor();
    const inputs = $$('.editor-cat__head .input', $('#menu-editor'));
    if (inputs.length) inputs[inputs.length - 1].focus();
  });
  $('#menu-save').addEventListener('click', saveMenu);
  $('#menu-currency').addEventListener('change', (event) => {
    state.menu.draft.currency = event.target.value === 'CDF' ? 'CDF' : 'USD';
    markDirty();
  });
  window.addEventListener('beforeunload', (event) => {
    if (!state.menu.dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

async function loadQr(number, image, placeholder) {
  try {
    let data = state.qr.get(number);
    if (!data) {
      data = await api(`/api/tables/${number}/qr`);
      state.qr.set(number, data);
    }
    image.src = data.png;
    image.hidden = false;
    placeholder.remove();
  } catch (error) {
    placeholder.textContent = 'QR indisponible';
  }
}

async function loadQrView() {
  const grid = $('#qr-grid');
  try {
    const result = await api('/api/tables');
    state.qrTables = result.tables;
    state.tables = result.tables.map((table) => ({ number: table.number, label: table.label, active: table.active }));
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
    return;
  }
  clear(grid);
  const tables = state.qrTables;
  $('#qr-empty').hidden = tables.length > 0;
  const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        observer.unobserve(entry.target);
        entry.target.load();
      }
    },
    { rootMargin: '200px' }
  ) : null;
  for (const table of tables) {
    const image = el('img', { alt: `QR code de la table ${table.number}`, width: 190, height: 190 });
    image.hidden = true;
    const placeholder = el('div', { class: 'skeleton skeleton--card', aria: { hidden: 'true' } });
    const card = el(
      'article',
      { class: 'qr-card', dataset: { table: table.number } },
      el('div', { class: 'qr-card__title', text: `Table ${table.number}` }),
      table.label ? el('div', { class: 'text-sm text-muted', text: table.label }) : null,
      table.active ? null : el('span', { class: 'badge badge--blocked', text: 'Désactivée' }),
      placeholder,
      image,
      el(
        'div',
        { class: 'cluster no-print', styles: { 'justify-content': 'center' } },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn--secondary btn--sm',
            on: {
              click: async () => {
                await loadQr(table.number, image, placeholder);
                const data = state.qr.get(table.number);
                if (data) downloadDataUrl(data.png, data.filename);
              }
            }
          },
          icon('download', 16),
          'Télécharger'
        ),
        iconButton('edit', 'Nommer la table', () => openLabelDialog(table)),
        iconButton('refresh', 'Régénérer le jeton', () => regenerateToken(table.number, image, placeholder)),
        iconButton(table.active ? 'lock' : 'check', table.active ? 'Désactiver la table' : 'Réactiver la table', () => toggleTable(table)),
        iconButton('trash', 'Supprimer la table', () => deleteTable(table))
      )
    );
    card.load = () => loadQr(table.number, image, placeholder);
    grid.append(card);
    if (observer) observer.observe(card);
    else card.load();
  }
  staggerIn($$('.qr-card', grid).slice(0, 12), { step: 40 });
}

async function regenerateToken(number, image, placeholder) {
  const accepted = await confirmDialog({
    title: `Régénérer la table ${number} ?`,
    message: 'L\'ancien QR code cessera de fonctionner. Il faudra imprimer le nouveau.',
    confirmLabel: 'Régénérer',
    danger: true
  });
  if (!accepted) return;
  try {
    await api(`/api/tables/${number}/regenerate`, { method: 'POST' });
    state.qr.delete(number);
    image.hidden = true;
    await loadQr(number, image, placeholder);
    toast('Nouveau QR code généré. Imprimez-le pour remplacer l\'ancien.', { type: 'success' });
    await loadQrView();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function toggleTable(table) {
  try {
    await api(`/api/tables/${table.number}`, { method: 'PATCH', body: { active: !table.active } });
    await loadQrView();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function deleteTable(table) {
  const accepted = await confirmDialog({
    title: `Supprimer la table ${table.number} ?`,
    message: 'Son QR code ne fonctionnera plus. Les commandes déjà passées restent dans la caisse.',
    confirmLabel: 'Supprimer',
    danger: true
  });
  if (!accepted) return;
  try {
    await api(`/api/tables/${table.number}`, { method: 'DELETE' });
    state.qr.delete(table.number);
    await loadQrView();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

let labelTarget = null;

function openLabelDialog(table) {
  labelTarget = table;
  $('#dlg-label-title').textContent = `Nom de la table ${table.number}`;
  $('#label-input').value = table.label || '';
  setFormError($('#form-label'), '');
  openDialog($('#dlg-label'));
}

function setupTableDialogs() {
  $('#tables-add').addEventListener('click', () => {
    setFormError($('#form-tables'), '');
    openDialog($('#dlg-tables'));
  });
  $('#form-tables').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const count = Number(new FormData(form).get('count'));
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      setFormError(form, 'Choisissez un nombre entre 1 et 50.');
      return;
    }
    const button = $('button[type="submit"]', form);
    setBusy(button, true);
    try {
      await api('/api/tables', { method: 'POST', body: { count } });
      closeDialog($('#dlg-tables'));
      toast(`${count} table${count > 1 ? 's' : ''} créée${count > 1 ? 's' : ''}.`, { type: 'success' });
      await loadQrView();
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  });
  $('#form-label').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!labelTarget) return;
    const button = $('button[type="submit"]', form);
    setBusy(button, true);
    try {
      await api(`/api/tables/${labelTarget.number}`, { method: 'PATCH', body: { label: $('#label-input').value.trim() } });
      closeDialog($('#dlg-label'));
      await loadQrView();
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  });
  $('#qr-print').addEventListener('click', async () => {
    const cards = $$('.qr-card');
    await Promise.all(cards.map((card) => card.load && card.load()));
    window.print();
  });
}

function initials(name) {
  return (String(name).trim().charAt(0) || '?').toUpperCase();
}

async function loadTeam() {
  try {
    const result = await api('/api/team');
    const members = $('#team-list');
    clear(members);
    for (const member of result.members) {
      const isOwner = member.role === 'owner';
      members.append(
        el(
          'div',
          { class: 'list-item' },
          el('span', { class: 'avatar', text: initials(member.display_name) }),
          el(
            'div',
            { class: 'grow' },
            el('div', { class: 'text-strong truncate', text: member.display_name }),
            el('div', { class: 'text-xs text-muted truncate', text: member.email })
          ),
          el('span', { class: 'badge badge--plain', text: ROLE_LABELS[member.role] || member.role }),
          member.active ? null : el('span', { class: 'badge badge--blocked', text: 'Désactivé' }),
          isOwner
            ? null
            : el(
                'div',
                { class: 'cluster' },
                el('button', {
                  type: 'button',
                  class: 'btn btn--secondary btn--sm',
                  text: member.active ? 'Désactiver' : 'Réactiver',
                  on: { click: () => toggleMember(member) }
                }),
                iconButton('trash', 'Supprimer le membre', () => deleteMember(member))
              )
        )
      );
    }
    const invitations = $('#invite-list');
    clear(invitations);
    $('#invite-empty').hidden = result.invitations.length > 0;
    for (const invitation of result.invitations) {
      invitations.append(
        el(
          'div',
          { class: 'list-item' },
          el('span', { class: 'badge badge--plain', text: ROLE_LABELS[invitation.role] || invitation.role }),
          el('div', { class: 'grow text-sm text-muted', text: `Expire le ${formatDateTime(invitation.expires_at)}` }),
          iconButton('trash', 'Annuler l\'invitation', async () => {
            try {
              await api(`/api/team/invitations/${invitation.id}`, { method: 'DELETE' });
              await loadTeam();
            } catch (error) {
              toast(errorMessage(error), { type: 'error' });
            }
          })
        )
      );
    }
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function toggleMember(member) {
  try {
    await api(`/api/team/members/${member.user_id}`, { method: 'PATCH', body: { active: !member.active } });
    await loadTeam();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function deleteMember(member) {
  const accepted = await confirmDialog({
    title: `Supprimer ${member.display_name} ?`,
    message: 'Son compte sera supprimé définitivement. Cette action est irréversible.',
    confirmLabel: 'Supprimer',
    danger: true
  });
  if (!accepted) return;
  try {
    await api(`/api/team/members/${member.user_id}`, { method: 'DELETE' });
    await loadTeam();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

function setupInviteDialog() {
  const dialog = $('#dlg-invite');
  const reset = () => {
    $('#invite-form-zone').hidden = false;
    $('#invite-result').hidden = true;
    $('#invite-submit').hidden = false;
    setFormError($('#form-invite'), '');
  };
  $('#invite-open').addEventListener('click', () => {
    reset();
    openDialog(dialog);
  });
  dialog.addEventListener('close', () => {
    $('#invite-code').textContent = '';
    if (state.view === 'team') loadTeam();
  });
  $('#form-invite').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('#invite-submit');
    setBusy(button, true);
    try {
      const result = await api('/api/team/invitations', { method: 'POST', body: { role: $('#invite-role').value } });
      $('#invite-code').textContent = result.code;
      $('#invite-form-zone').hidden = true;
      $('#invite-result').hidden = false;
      button.hidden = true;
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  });
  $('#invite-copy').addEventListener('click', async () => {
    const ok = await copyText($('#invite-code').textContent);
    toast(ok ? 'Code copié.' : 'Copie impossible. Recopiez le code à la main.', { type: ok ? 'success' : 'error' });
  });
}

function stateBadgeClass(value) {
  return `badge badge--${value}`;
}

async function loadBilling() {
  try {
    const data = await api('/api/billing');
    state.billing = data;
    $('#billing-badge').className = stateBadgeClass(data.state);
    $('#billing-badge').textContent = STATE_LABELS[data.state] || data.state;
    $('#billing-price').textContent = `${formatMoney(data.priceUsd, 'USD')} / mois`;
    let until = 'Aucune échéance enregistrée.';
    if (data.paidUntil) {
      const left = daysUntil(data.paidUntil);
      until =
        left >= 0
          ? `Abonnement valable jusqu'au ${formatDate(data.paidUntil)} (${left} jour${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}).`
          : `Abonnement expiré le ${formatDate(data.paidUntil)}.`;
      if (data.state === 'grace' && data.graceEndsAt) until += ` Période de grâce jusqu'au ${formatDate(data.graceEndsAt)}.`;
    }
    $('#billing-until').textContent = until;
    $('#pay-usd').hidden = !data.paymentsEnabled;
    $('#pay-cdf').hidden = !(data.paymentsEnabled && data.currencies.includes('CDF'));
    const history = $('#billing-history');
    clear(history);
    $('#billing-empty').hidden = data.payments.length > 0;
    const statusLabels = { SUCCESS: ['Payé', 'badge--done'], PENDING: ['En attente', 'badge--prep'], FAILED: ['Échoué', 'badge--new'] };
    for (const payment of data.payments) {
      const [label, cls] = statusLabels[payment.status] || [payment.status, 'badge--plain'];
      history.append(
        el(
          'div',
          { class: 'list-item' },
          el(
            'div',
            { class: 'grow' },
            el('div', { class: 'text-strong', text: formatMoney(payment.amount, payment.currency) }),
            el('div', { class: 'text-xs text-muted', text: `${formatDateTime(payment.created_at)} · ${payment.source === 'manual' ? 'Manuel' : 'SasPay'}` })
          ),
          el('span', { class: ['badge', cls], text: label })
        )
      );
    }
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function startCheckout(currency, button) {
  setBusy(button, true);
  try {
    const result = await api('/api/billing/checkout', { method: 'POST', body: { currency } });
    const target = new URL(result.checkoutUrl);
    if (target.protocol !== 'https:' || !/(^|\.)saspay\.me$/.test(target.hostname)) throw new ApiError(502, 'Adresse de paiement invalide.');
    window.location.assign(target.toString());
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
    setBusy(button, false);
  }
}

async function refreshBilling(button, silent = false) {
  setBusy(button, true);
  try {
    const result = await api('/api/billing/refresh', { method: 'POST' });
    state.restaurant = { ...state.restaurant, ...result.restaurant };
    renderSubscription();
    renderIdentity();
    renderAll();
    await loadBilling();
    if (result.paymentConfirmed) {
      $('#banner-paid').hidden = false;
      setTimeout(() => {
        $('#banner-paid').hidden = true;
      }, 12000);
    } else if (!silent) {
      toast('Aucun paiement confirmé pour le moment.', { type: 'info' });
    }
    return Boolean(result.paymentConfirmed);
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  } finally {
    setBusy(button, false);
  }
}

function setupBilling() {
  $('#pay-usd').addEventListener('click', (event) => startCheckout('USD', event.currentTarget));
  $('#pay-cdf').addEventListener('click', (event) => startCheckout('CDF', event.currentTarget));
  $('#billing-refresh').addEventListener('click', (event) => refreshBilling(event.currentTarget));
  $('#banner-pay').addEventListener('click', () => showView('billing'));
}

async function pollAfterPayment() {
  showView('billing');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (await refreshBilling($('#billing-refresh'), attempt < 4)) return;
    if (attempt < 4) await sleep(4000);
  }
}

function renderSettings() {
  const restaurant = state.restaurant;
  $('#settings-name').value = restaurant.name;
  setUploaderImage($('#logo-uploader'), restaurant.logoUrl);
  for (const name of ['address', 'phone', 'contactEmail', 'receiptFooter']) $(`#info-${name}`).value = restaurant[name] || '';
  $('#menu-link').value = `${window.location.origin}/?r=${restaurant.slug}`;
}

function setupSettings() {
  $('#logo-input').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const uploader = $('#logo-uploader');
    uploader.classList.add('is-loading');
    try {
      const url = await uploadImage(file);
      await api('/api/restaurant', { method: 'PATCH', body: { logoUrl: url } });
      state.restaurant.logoUrl = url;
      setUploaderImage(uploader, url);
      renderIdentity();
      toast('Logo mis à jour.', { type: 'success' });
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    } finally {
      uploader.classList.remove('is-loading');
    }
  });
  const form = $('#settings-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const name = $('#settings-name').value.trim();
    if (name.length < 2) {
      setFormError(form, 'Le nom doit contenir au moins 2 caractères.');
      return;
    }
    const button = $('button[type="submit"]', form);
    setBusy(button, true);
    try {
      await api('/api/restaurant', { method: 'PATCH', body: { name } });
      state.restaurant.name = name;
      renderIdentity();
      toast('Nom enregistré.', { type: 'success' });
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  });
  $('#copy-link').addEventListener('click', async () => {
    const ok = await copyText($('#menu-link').value);
    toast(ok ? 'Lien copié.' : 'Copie impossible.', { type: ok ? 'success' : 'error' });
  });
}

function setupProfile() {
  $('#avatar-input').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const label = $('#profile-avatar-label');
    label.classList.add('is-loading');
    try {
      const url = await uploadImage(file);
      await api('/api/me', { method: 'PATCH', body: { avatarUrl: url } });
      state.me.member.avatarUrl = url;
      renderIdentity();
      renderProfile();
      toast('Photo de profil mise à jour.', { type: 'success' });
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    } finally {
      label.classList.remove('is-loading');
    }
  });
  const form = $('#profile-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    setFormError(form, '');
    const displayName = $('#profile-display').value.trim();
    if (displayName.length < 1) {
      setFormError(form, 'Saisissez votre nom.');
      return;
    }
    const button = $('button[type="submit"]', form);
    setBusy(button, true);
    try {
      await api('/api/me', { method: 'PATCH', body: { displayName } });
      state.me.member.displayName = displayName;
      renderIdentity();
      renderProfile();
      toast('Profil enregistré.', { type: 'success' });
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
  });
}

function updateSoundButton() {
  const button = $('#sound-toggle');
  button.setAttribute('aria-pressed', String(state.soundOn));
  button.setAttribute('aria-label', state.soundOn ? 'Alerte sonore activée' : 'Alerte sonore désactivée');
  clear(button);
  button.append(icon(state.soundOn ? 'bell' : 'x', 20));
}

function setupChrome() {
  $$('#mobile-tabs [data-view]').forEach((tab) => {
    tab.addEventListener('click', () => showView(tab.dataset.view));
  });
  $('#side-profile').addEventListener('click', () => showView('profile'));
  setupProfile();
  $('#sound-toggle').addEventListener('click', () => {
    state.soundOn = !state.soundOn;
    store.set(SOUND_KEY, state.soundOn);
    updateSoundButton();
    if (state.soundOn) playAlert();
    toast(state.soundOn ? 'Alerte sonore activée.' : 'Alerte sonore désactivée.');
  });
  updateSoundButton();
  for (const node of $$('#logout-side, #logout-profile, [data-logout]')) {
    node.addEventListener('click', async () => {
      const waiting = state.restaurant ? queuedOrders(state.restaurant.id).length : 0;
      if (waiting || state.offline) {
        const ok = await confirmDialog({
          title: 'Se déconnecter ?',
          message: `Sans Internet, vous ne pourrez pas vous reconnecter. Commandes non synchronisées : ${waiting}.`,
          confirmLabel: 'Se déconnecter',
          danger: true
        });
        if (!ok) return;
      }
      signOut();
    });
  }
  $$('#orders-filter button').forEach((button) => {
    button.addEventListener('click', () => {
      $$('#orders-filter button').forEach((node) => node.classList.toggle('is-active', node === button));
      $('#board').dataset.mobileFilter = button.dataset.filter;
    });
  });
  $('#pending-refresh').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    setBusy(button, true);
    try {
      await loadApp();
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    } finally {
      setBusy(button, false);
    }
  });
  window.addEventListener('hashchange', () => {
    if ($('#view-app').hidden || !state.ready) return;
    const id = window.location.hash.slice(1);
    if (id && id !== state.view) showView(id, { silent: true });
  });
  setupInstall();
}

function setupInstall() {
  const buttons = [$('#install-side'), $('#install-profile')];
  const update = () => buttons.forEach((button) => {
    button.hidden = !canPromptInstall();
  });
  buttons.forEach((button) =>
    button.addEventListener('click', async () => {
      await promptInstall();
      update();
    })
  );
  window.addEventListener('tablo:install-available', update);
  window.addEventListener('tablo:installed', update);
  update();
  if (isIos() && !isStandalone() && !store.get(IOS_HINT_KEY, false)) $('#install-card').hidden = false;
  $('#install-dismiss').addEventListener('click', () => {
    store.set(IOS_HINT_KEY, true);
    $('#install-card').hidden = true;
  });
}

async function signOut(message) {
  stopRealtime();
  await logout();
  clearSnapshot();
  state.offline = false;
  state.offlineMenu = null;
  state.me = null;
  state.restaurant = null;
  state.orders = new Map();
  state.cards = new Map();
  state.tiles = new Map();
  state.qr = new Map();
  state.menu = { draft: null, dirty: false, version: 0 };
  $$('#list-new, #list-preparing, #list-delivered, #table-grid, #qr-grid').forEach((node) => clear(node));
  document.title = BASE_TITLE;
  showAuth('login', message);
}

function initialView() {
  const wanted = window.location.hash.slice(1);
  if (NAV.some((item) => item.id === wanted && item.roles.includes(state.role))) return wanted;
  return 'orders';
}

async function loadApp() {
  let me;
  try {
    me = await fetchMe();
  } catch (error) {
    if (error instanceof ApiError && [401, 403].includes(error.status)) {
      await logout();
      clearSnapshot();
    }
    throw error;
  }
  state.me = me;
  state.role = me.member.role;
  state.restaurant = me.restaurant;
  state.ready = false;
  $('#view-auth').hidden = true;
  $('#view-app').hidden = false;
  $('#live-indicator').hidden = false;
  $('#sound-toggle').hidden = false;
  buildNav();
  renderIdentity();
  renderSubscription();
  if (me.restaurant.status !== 'approved') {
    state.offline = false;
    clearSnapshot();
    stopRealtime();
    showStateScreen();
    finishLoading();
    return;
  }
  await Promise.all([loadMenuDocument(), loadOrders(), loadStats(), loadTables()]);
  state.ready = true;
  state.offline = false;
  setLive(true);
  rememberState();
  await startRealtime();
  const params = getParams();
  const paid = params.get('paid') === '1';
  if (paid) stripParams(['paid']);
  showView(initialView(), { silent: false });
  finishLoading();
  observeReveal();
  renderQueue();
  flushQueue();
  if (paid && state.role === 'owner') pollAfterPayment();
}

async function refreshOnResume() {
  if ($('#view-app').hidden || !state.ready) return;
  if (state.offline) {
    await reconnect();
    return;
  }
  try {
    await flushQueue();
    const me = await fetchMe();
    state.restaurant = me.restaurant;
    renderSubscription();
    renderIdentity();
    await Promise.all([loadOrders(), loadStats()]);
    renderAll();
    if (state.view === 'cash') renderCash(false);
    rememberState();
  } catch (error) {
    return;
  }
}

async function boot() {
  registerServiceWorker();
  hydrateIcons();
  setupDialogs();
  setupAuthForms();
  setupChrome();
  setupMenuEditor();
  setupTableDialogs();
  setupInviteDialog();
  setupBilling();
  setupSettings();
  setupExtras();
  wakeServer();
  window.addEventListener('tablo:session-expired', () => {
    if ($('#view-app').hidden) return;
    signOut('Votre session a expiré. Reconnectez-vous.');
  });
  onResume(refreshOnResume);
  const snapshot = loadSnapshot();
  if (snapshot) {
    showOffline(snapshot);
    await reconnect();
    return;
  }
  let session = null;
  try {
    session = await getSession();
  } catch (error) {
    session = null;
  }
  if (!session) {
    showAuth();
    return;
  }
  try {
    await loadApp();
  } catch (error) {
    showAuth('login', errorMessage(error));
  }
}

boot().catch(() => {
  finishLoading();
  $('#view-auth').hidden = false;
});
