const PAGE_SIZE = 5;
const TRACK_POLL_MS = 15000;
const STATUS_LABELS = {
  new: 'Reçue',
  preparing: 'En cours',
  ready: 'Prête',
  delivered: 'Servie'
};
const STATUS_ORDER = ['new', 'preparing', 'ready', 'delivered'];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const params = new URLSearchParams(window.location.search);
const slug = (params.get('r') || '').trim().toLowerCase();
const rawTable = params.get('t') || params.get('table') || '';
const parsedTable = Number.parseInt(rawTable, 10);
const tableNumber = Number.isInteger(parsedTable) && parsedTable >= 1 && parsedTable <= 999 ? parsedTable : null;
const tableToken = (params.get('k') || params.get('token') || '').trim();
const canOrderBase = Boolean(tableNumber && tableToken.length >= 32);

if ((params.has('k') || params.has('token')) && window.history && typeof window.history.replaceState === 'function') {
  const cleanParams = new URLSearchParams(window.location.search);
  cleanParams.delete('k');
  cleanParams.delete('token');
  const nextQuery = cleanParams.toString();
  const nextUrl = `${window.location.pathname}${nextQuery ? `?${nextQuery}` : ''}${window.location.hash}`;
  window.history.replaceState(null, '', nextUrl);
}

const state = {
  restaurant: null,
  currency: 'USD',
  categories: [],
  activeCategory: 'all',
  query: '',
  page: 0,
  totalPages: 1,
  cart: new Map(),
  itemMap: new Map(),
  turning: false,
  submitting: false,
  acceptingOrders: true,
  tracking: null,
  pollTimer: null,
  toastTimer: null
};

function cartStorageKey() {
  return `tablo_cart_${slug}`;
}

function trackStorageKey() {
  return `tablo_track_${slug}_${tableNumber || 0}`;
}

function formatMoney(value, currency = state.currency) {
  const amount = Number(value) || 0;
  const code = String(currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: code,
      minimumFractionDigits: code === 'CDF' ? 0 : 2,
      maximumFractionDigits: code === 'CDF' ? 0 : 2
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
}

function safeImageUrl(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/') || trimmed.startsWith('data:image/')) {
    return trimmed;
  }
  return null;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset' && typeof value === 'object') {
      for (const [dKey, dVal] of Object.entries(value)) node.dataset[dKey] = String(dVal);
    } else if (key === 'on' && typeof value === 'object') {
      for (const [ev, handler] of Object.entries(value)) node.addEventListener(ev, handler);
    } else if (value === true) node.setAttribute(key, '');
    else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function showState(name, title, message) {
  $('#state-loading').hidden = name !== 'loading';
  $('#state-empty').hidden = name !== 'empty';
  $('#state-error').hidden = name !== 'error';
  $('#menu-view').hidden = name !== 'menu';
  if (name === 'error') {
    if (title) $('#error-title').textContent = title;
    if (message) $('#error-message').textContent = message;
  }
  if (name !== 'menu') $('#cart-bar').hidden = true;
}

function toast(message, isError = false) {
  const box = $('#toast');
  box.textContent = message;
  box.classList.toggle('is-error', isError);
  box.hidden = false;
  box.classList.remove('is-visible');
  void box.offsetWidth;
  box.classList.add('is-visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    box.classList.remove('is-visible');
    setTimeout(() => {
      box.hidden = true;
    }, 240);
  }, 2800);
}

function loadCart() {
  state.cart.clear();
  try {
    const raw = localStorage.getItem(cartStorageKey());
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return;
    for (const entry of saved) {
      if (!entry || typeof entry.id !== 'string') continue;
      const item = state.itemMap.get(entry.id);
      const qty = Number.parseInt(entry.qty, 10);
      if (item && item.available && Number.isInteger(qty) && qty >= 1 && qty <= 20) {
        state.cart.set(entry.id, qty);
      }
    }
  } catch {
    state.cart.clear();
  }
}

function saveCart() {
  try {
    const serialized = Array.from(state.cart.entries()).map(([id, qty]) => ({ id, qty }));
    localStorage.setItem(cartStorageKey(), JSON.stringify(serialized));
  } catch {
    return;
  }
}

function canOrder() {
  return canOrderBase && state.acceptingOrders;
}

const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function setupSearch() {
  const input = el('input', {
    id: 'dish-search',
    type: 'search',
    class: 'fb-search',
    placeholder: 'Rechercher un plat ou une boisson',
    'aria-label': 'Rechercher dans le menu',
    autocomplete: 'off',
    enterkeyhint: 'search',
    maxlength: '60'
  });
  input.addEventListener('input', () => {
    clearTimeout(turnTimer);
    $('#book-page').classList.remove(...TURN_CLASSES);
    state.turning = false;
    state.query = fold(input.value.trim());
    state.page = 0;
    renderPageContent();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') input.blur();
    event.stopPropagation();
  });
  $('#category-bar').before(input);
}

function getFilteredItems() {
  if (state.query) {
    const words = state.query.split(/\s+/);
    return state.categories.flatMap((cat) =>
      cat.items
        .filter((item) => {
          const text = fold(`${item.name} ${item.description} ${cat.name}`);
          return words.every((word) => text.includes(word));
        })
        .map((item) => ({ ...item, categoryName: cat.name }))
    );
  }
  if (state.activeCategory === 'all') {
    const all = [];
    for (const cat of state.categories) {
      for (const item of cat.items) {
        all.push({ ...item, categoryName: cat.name });
      }
    }
    return all;
  }
  const found = state.categories.find((cat) => cat.id === state.activeCategory);
  if (!found) return [];
  return found.items.map((item) => ({ ...item, categoryName: found.name }));
}

function updateHero() {
  const r = state.restaurant;
  const name = r.name || 'Restaurant';
  $('#resto-name').textContent = name;
  document.title = `${name} - Menu`;

  const logoUrl = safeImageUrl(r.logo_url || r.logoUrl);
  const logoImg = $('#resto-logo');
  const monogram = $('#resto-monogram');
  if (logoUrl) {
    logoImg.src = logoUrl;
    logoImg.alt = `Logo de ${name}`;
    logoImg.hidden = false;
    monogram.hidden = true;
    logoImg.onerror = () => {
      logoImg.hidden = true;
      monogram.hidden = false;
    };
  } else {
    logoImg.hidden = true;
    monogram.textContent = name.trim().charAt(0).toUpperCase() || 'R';
    monogram.hidden = false;
  }

  const badge = $('#table-badge');
  if (tableNumber) {
    badge.textContent = `Table ${tableNumber}`;
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }

  const notice = $('#mode-notice');
  if (!state.acceptingOrders) {
    notice.textContent = 'Les commandes en ligne sont momentanément indisponibles pour ce restaurant.';
    notice.hidden = false;
  } else if (!canOrderBase) {
    notice.textContent = 'Mode consultation. Scannez le QR code de votre table pour commander.';
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }
}

function renderCategories() {
  const bar = $('#category-bar');
  const scrolled = bar.scrollLeft;
  clear(bar);
  if (state.categories.length <= 1) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;

  const makeChip = (id, label) => {
    const active = state.activeCategory === id;
    return el('button', {
      type: 'button',
      class: `fb-cat${active ? ' is-active' : ''}`,
      text: label,
      'aria-pressed': active ? 'true' : 'false',
      on: {
        click: () => {
          if (state.activeCategory === id && !state.query) return;
          state.activeCategory = id;
          renderCategories();
          showCategory();
        }
      }
    });
  };

  bar.appendChild(makeChip('all', 'Tout'));
  for (const cat of state.categories) {
    if (!cat.items || cat.items.length === 0) continue;
    bar.appendChild(makeChip(cat.id, cat.name));
  }

  // Garde la catégorie choisie visible dans la barre.
  bar.scrollLeft = scrolled;
  const current = bar.querySelector('.is-active');
  if (current) {
    bar.scrollTo({ left: current.offsetLeft - bar.offsetLeft - (bar.clientWidth - current.offsetWidth) / 2, behavior: 'smooth' });
  }
}

function buildDishCard(item, index) {
  const qty = state.cart.get(item.id) || 0;
  const imgUrl = safeImageUrl(item.image);
  const media = imgUrl
    ? el('img', {
        src: imgUrl,
        alt: item.name,
        loading: 'eager',
        decoding: 'async',
        class: 'fb-dish__img'
      })
    : el('div', { class: 'fb-dish__placeholder', 'aria-hidden': 'true' }, [
        el('span', { text: item.name.trim().charAt(0).toUpperCase() || 'P' })
      ]);

  const controls = !item.available
    ? el('span', { class: 'fb-soldout', text: 'Indisponible' })
    : canOrder()
      ? qty > 0
        ? el('div', { class: 'fb-qty', dataset: { qtyFor: item.id } }, [
            el('button', {
              type: 'button',
              class: 'fb-qty__btn',
              'aria-label': `Retirer ${item.name}`,
              text: '−',
              on: { click: () => changeQty(item.id, -1) }
            }),
            el('span', { class: 'fb-qty__val', text: String(qty) }),
            el('button', {
              type: 'button',
              class: 'fb-qty__btn fb-qty__btn--add',
              'aria-label': `Ajouter ${item.name}`,
              text: '+',
              on: { click: () => changeQty(item.id, 1) }
            })
          ])
        : el('button', {
            type: 'button',
            class: 'fb-add-btn',
            text: 'Ajouter',
            on: { click: () => changeQty(item.id, 1) }
          })
      : el('span', { class: 'fb-view-only', text: 'Sur place' });

  const card = el('div', {
    class: `fb-dish${item.available ? '' : ' is-unavailable'}${qty > 0 ? ' is-selected' : ''}`,
    dataset: { itemId: item.id, slot: String(index) }
  }, [
    el('div', { class: 'fb-dish__media' }, [media]),
    el('div', { class: 'fb-dish__body' }, [
      el('div', { class: 'fb-dish__top' }, [
        item.categoryName ? el('span', { class: 'fb-dish__cat', text: item.categoryName }) : null
      ]),
      el('h3', { class: 'fb-dish__name', text: item.name }),
      item.description ? el('p', { class: 'fb-dish__desc', text: item.description }) : null,
      el('div', { class: 'fb-dish__foot' }, [
        el('span', { class: 'fb-dish__price', text: formatMoney(item.price) }),
        controls
      ])
    ])
  ]);

  return card;
}

function renderPageContent() {
  const list = $('#dishes-list');
  const empty = $('#dishes-empty');
  const items = getFilteredItems();
  state.totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  if (state.page >= state.totalPages) state.page = state.totalPages - 1;
  if (state.page < 0) state.page = 0;

  const start = state.page * PAGE_SIZE;
  const slice = items.slice(start, start + PAGE_SIZE);

  clear(list);
  empty.textContent = state.query ? 'Aucun résultat pour votre recherche.' : 'Aucun plat dans cette catégorie.';
  if (slice.length === 0) {
    empty.hidden = false;
  } else {
    empty.hidden = true;
    slice.forEach((item, index) => {
      list.appendChild(buildDishCard(item, index));
    });
  }

  $('#book-count').textContent = items.length === 1 ? '1 plat' : `${items.length} plats`;
  $('#book-page-top').textContent = state.totalPages > 1 ? `Page ${state.page + 1} / ${state.totalPages}` : '';

  const controls = $('#book-controls');
  if (state.totalPages <= 1) {
    controls.hidden = true;
    return;
  }
  controls.hidden = false;
  $('#btn-prev').disabled = state.page === 0;
  $('#btn-next').disabled = state.page >= state.totalPages - 1;

  const dots = $('#book-dots');
  clear(dots);
  for (let i = 0; i < state.totalPages; i += 1) {
    const active = i === state.page;
    dots.appendChild(el('button', {
      type: 'button',
      class: `fb-dot${active ? ' is-active' : ''}`,
      'aria-label': `Page ${i + 1}`,
      'aria-current': active ? 'page' : 'false',
      on: {
        click: () => {
          if (i === state.page) return;
          turnToPage(i, i > state.page ? 'next' : 'prev');
        }
      }
    }));
  }
}

let turnTimer = null;
const TURN_CLASSES = ['is-exit-next', 'is-exit-prev', 'is-enter-next', 'is-enter-prev'];

function scrollToBook() {
  const bookTop = $('#book-stage').getBoundingClientRect().top + window.scrollY - 70;
  if (window.scrollY > bookTop) window.scrollTo({ top: bookTop, behavior: 'smooth' });
}

// Affiche la catégorie tout de suite, même si une page est en train de tourner.
function showCategory() {
  clearTimeout(turnTimer);
  state.query = '';
  $('#dish-search').value = '';
  const pageEl = $('#book-page');
  pageEl.classList.remove(...TURN_CLASSES);
  state.turning = false;
  state.page = 0;
  renderPageContent();
  void pageEl.offsetWidth;
  pageEl.classList.add('is-enter-next');
  scrollToBook();
  turnTimer = setTimeout(() => pageEl.classList.remove('is-enter-next'), 260);
}

function turnToPage(nextIndex, direction = 'next') {
  if (state.turning) return;
  const items = getFilteredItems();
  const maxPage = Math.max(0, Math.ceil(items.length / PAGE_SIZE) - 1);
  const target = Math.max(0, Math.min(maxPage, nextIndex));
  if (target === state.page && $('#dishes-list').childElementCount > 0) return;

  const pageEl = $('#book-page');
  state.turning = true;
  const outClass = direction === 'prev' ? 'is-exit-prev' : 'is-exit-next';
  const inClass = direction === 'prev' ? 'is-enter-prev' : 'is-enter-next';

  pageEl.classList.remove('is-exit-next', 'is-exit-prev', 'is-enter-next', 'is-enter-prev');
  pageEl.classList.add(outClass);

  turnTimer = setTimeout(() => {
    state.page = target;
    renderPageContent();
    pageEl.classList.remove(outClass);
    void pageEl.offsetWidth;
    pageEl.classList.add(inClass);

    scrollToBook();

    turnTimer = setTimeout(() => {
      pageEl.classList.remove(inClass);
      state.turning = false;
    }, 620);
  }, 420);
}

function cartSummary() {
  let count = 0;
  let total = 0;
  const lines = [];
  for (const [id, qty] of state.cart.entries()) {
    const item = state.itemMap.get(id);
    if (!item) continue;
    const unit = Number(item.price) || 0;
    const subtotal = unit * qty;
    count += qty;
    total += subtotal;
    lines.push({ item, qty, unit, subtotal });
  }
  return { count, total, lines };
}

function changeQty(itemId, delta) {
  if (!canOrder()) {
    toast('Scannez le QR code de votre table pour commander.', true);
    return;
  }
  const item = state.itemMap.get(itemId);
  if (!item || !item.available) return;
  const current = state.cart.get(itemId) || 0;
  const next = current + delta;
  if (next <= 0) {
    state.cart.delete(itemId);
  } else if (next > 20) {
    toast('Maximum 20 par plat dans une commande.');
    return;
  } else {
    state.cart.set(itemId, next);
  }
  saveCart();
  renderPageContent();
  updateCartUI(true);
  if ($('#dlg-cart').open) renderCartDialog();
}

function updateCartUI(bump = false) {
  const { count, total } = cartSummary();
  const bar = $('#cart-bar');
  if (!canOrder() || count === 0) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $('#cart-count').textContent = String(count);
  $('#cart-total').textContent = formatMoney(total);
  $('#dlg-cart-total').textContent = formatMoney(total);
  if (bump) {
    const btn = $('#btn-open-cart');
    btn.classList.remove('is-bump');
    void btn.offsetWidth;
    btn.classList.add('is-bump');
  }
}

function renderCartDialog() {
  const container = $('#cart-items');
  const { lines, total } = cartSummary();
  clear(container);
  $('#cart-error').hidden = true;
  $('#cart-table-label').textContent = tableNumber ? `Table ${tableNumber}` : 'Commande';
  $('#dlg-cart-total').textContent = formatMoney(total);
  $('#btn-submit-order').disabled = lines.length === 0 || state.submitting;

  if (lines.length === 0) {
    container.appendChild(el('p', { class: 'fb-cart-empty', text: 'Votre panier est vide.' }));
    return;
  }

  for (const line of lines) {
    const imgUrl = safeImageUrl(line.item.image);
    const thumb = imgUrl
      ? el('img', { src: imgUrl, alt: line.item.name, class: 'fb-cart-item__img' })
      : el('div', { class: 'fb-cart-item__placeholder', text: line.item.name.charAt(0).toUpperCase() });

    container.appendChild(el('div', { class: 'fb-cart-item' }, [
      thumb,
      el('div', { class: 'fb-cart-item__info' }, [
        el('div', { class: 'fb-cart-item__name', text: line.item.name }),
        el('div', { class: 'fb-cart-item__sub', text: `${formatMoney(line.unit)} × ${line.qty} = ${formatMoney(line.subtotal)}` })
      ]),
      el('div', { class: 'fb-qty fb-qty--compact' }, [
        el('button', {
          type: 'button',
          class: 'fb-qty__btn',
          'aria-label': `Retirer ${line.item.name}`,
          text: '−',
          on: { click: () => changeQty(line.item.id, -1) }
        }),
        el('span', { class: 'fb-qty__val', text: String(line.qty) }),
        el('button', {
          type: 'button',
          class: 'fb-qty__btn fb-qty__btn--add',
          'aria-label': `Ajouter ${line.item.name}`,
          text: '+',
          on: { click: () => changeQty(line.item.id, 1) }
        })
      ])
    ]));
  }
}

function askConfirm() {
  return new Promise((resolve) => {
    const busy = state.tracking && !state.tracking.paid && state.tracking.status !== 'delivered';
    const box = el('dialog', { class: 'fb-dialog fb-confirm' });
    const done = (value) => {
      box.close();
      box.remove();
      resolve(value);
    };
    box.append(
      el('h2', { text: 'Vous ne prenez rien d’autre ?' }),
      el('p', { text: busy ? 'Attention : vous avez déjà une commande en cours. Voulez-vous vraiment en envoyer une autre ?' : 'Vérifiez votre panier avant l’envoi. Tout sera préparé en une seule commande.' }),
      el('button', { type: 'button', class: 'fb-btn fb-btn--primary fb-btn--block', text: 'Oui, envoyer ma commande', on: { click: () => done(true) } }),
      el('button', { type: 'button', class: 'fb-link-btn', text: 'Non, j’ajoute autre chose', on: { click: () => done(false) } })
    );
    box.addEventListener('cancel', (event) => {
      event.preventDefault();
      done(false);
    });
    document.body.append(box);
    box.showModal();
  });
}

// Charge le logo avant d'afficher la couverture (1,5 s au maximum).
function loadCoverLogo(url) {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 1500);
    const done = (result) => {
      clearTimeout(timer);
      resolve(result);
    };
    img.onload = () => done(img);
    img.onerror = () => done(null);
    img.alt = '';
    img.src = url;
  });
}

function openBook(name, logo) {
  const badge = el('div', { class: 'fb-cover__logo' });
  if (logo) badge.appendChild(logo);
  else badge.textContent = name.trim().charAt(0).toUpperCase() || 'R';
  const cover = el('div', { class: 'fb-cover', 'aria-hidden': 'true' }, [
    el('div', { class: 'fb-cover__sheet' }, [badge, el('strong', { text: name }), el('span', { text: 'Le menu' })])
  ]);
  document.body.appendChild(cover);
  setTimeout(() => cover.remove(), 2600);
}

async function submitOrder() {
  if (state.submitting) return;
  if (!cartSummary().lines.length) return;
  state.submitting = true;
  $('#dlg-cart').close();
  const confirmed = await askConfirm();
  $('#dlg-cart').showModal();
  state.submitting = false;
  if (!confirmed) {
    $('#dlg-cart').close();
    return;
  }
  const { lines } = cartSummary();
  if (lines.length === 0) return;

  const errorBox = $('#cart-error');
  const submitBtn = $('#btn-submit-order');
  errorBox.hidden = true;
  state.submitting = true;
  submitBtn.disabled = true;
  submitBtn.textContent = 'Envoi en cours…';

  const note = $('#order-note').value.trim();
  const payload = {
    slug,
    table: tableNumber,
    token: tableToken,
    items: lines.map((line) => ({ id: line.item.id, qty: line.qty }))
  };
  if (note) payload.note = note;

  try {
    const res = await fetch('/api/orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(body.error || body.message || 'Impossible d’envoyer la commande.');
    }

    state.cart.clear();
    saveCart();
    $('#order-note').value = '';
    $('#dlg-cart').close();
    renderPageContent();
    updateCartUI(false);

    state.tracking = {
      orderId: body.orderId,
      trackingToken: body.trackingToken,
      total: body.total,
      currency: body.currency || state.currency,
      status: 'new',
      paid: false
    };
    saveTracking();
    renderTracking();
    startPolling();
    toast('Commande envoyée en cuisine !');
  } catch (error) {
    errorBox.textContent = error.message || 'Erreur lors de la commande.';
    errorBox.hidden = false;
  } finally {
    state.submitting = false;
    submitBtn.disabled = false;
    submitBtn.textContent = 'Envoyer la commande';
  }
}

function loadTracking() {
  try {
    const raw = localStorage.getItem(trackStorageKey());
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && saved.orderId && saved.trackingToken) {
      state.tracking = saved;
      renderTracking();
      startPolling();
    }
  } catch {
    state.tracking = null;
  }
}

function saveTracking() {
  try {
    if (!state.tracking) {
      localStorage.removeItem(trackStorageKey());
      return;
    }
    localStorage.setItem(trackStorageKey(), JSON.stringify(state.tracking));
  } catch {
    return;
  }
}

function renderTracking() {
  const banner = $('#track-banner');
  const t = state.tracking;
  if (!t) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  const current = STATUS_LABELS[t.status] ? t.status : 'new';
  const pill = $('#track-status-pill');
  pill.textContent = STATUS_LABELS[current];
  pill.dataset.status = current;

  const currentIdx = STATUS_ORDER.indexOf(current);
  $$('.fb-step', banner).forEach((stepEl) => {
    const idx = STATUS_ORDER.indexOf(stepEl.dataset.step);
    stepEl.classList.toggle('is-active', idx === currentIdx);
    stepEl.classList.toggle('is-done', idx < currentIdx);
  });

  $('#track-meta').textContent = `Total : ${formatMoney(t.total, t.currency)}${tableNumber ? ` · Table ${tableNumber}` : ''}`;
  $('#track-paid').hidden = !t.paid;
}

function startPolling() {
  stopPolling();
  if (!state.tracking) return;
  pollOrderStatus();
  // Écran éteint ou onglet masqué : aucune requête.
  state.pollTimer = setInterval(() => {
    if (!document.hidden) pollOrderStatus();
  }, TRACK_POLL_MS);
}

// Au retour sur la page, le suivi se met à jour tout de suite.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state.pollTimer) pollOrderStatus();
});

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function pollOrderStatus() {
  const t = state.tracking;
  if (!t || !t.orderId || !t.trackingToken) return;
  try {
    const url = `/api/orders/${encodeURIComponent(t.orderId)}/status?k=${encodeURIComponent(t.trackingToken)}`;
    const res = await fetch(url, { cache: 'no-store' });
    if (res.status === 404) {
      state.tracking = null;
      saveTracking();
      stopPolling();
      renderTracking();
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    t.status = data.status || t.status;
    t.paid = Boolean(data.paid);
    saveTracking();
    renderTracking();
    if (t.status === 'delivered' && t.paid) {
      stopPolling();
    }
  } catch {
    return;
  }
}

function registerSW() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

async function fetchWithRetry(url, attempts = 3) {
  for (let attempt = 1; ; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
      if (![502, 503, 504].includes(res.status) || attempt >= attempts) return res;
    } catch {
      if (attempt >= attempts) throw new Error('Connexion faible. Touchez Réessayer.');
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, 1500 * attempt));
  }
}

async function loadMenu() {
  if (!slug) {
    showState('empty');
    return;
  }
  showState('loading');
  try {
    const res = await fetchWithRetry(`/api/public/menu/${encodeURIComponent(slug)}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || data.message || 'Restaurant introuvable.');
    }

    state.restaurant = data;
    const menuData = data.menu && typeof data.menu === 'object' ? data.menu : { currency: 'USD', categories: [] };
    state.currency = menuData.currency || 'USD';
    state.categories = Array.isArray(menuData.categories) ? menuData.categories : [];
    state.acceptingOrders = data.blocked === true ? false : data.accepting_orders !== false && data.ordering_open !== false;

    state.itemMap.clear();
    for (const cat of state.categories) {
      const items = Array.isArray(cat.items) ? cat.items : [];
      cat.items = items;
      for (const item of items) {
        state.itemMap.set(item.id, item);
      }
    }

    loadCart();
    updateHero();
    renderCategories();
    renderPageContent();
    updateCartUI(false);
    loadTracking();
    const coverLogo = await loadCoverLogo(safeImageUrl(state.restaurant.logo_url || state.restaurant.logoUrl));
    showState('menu');
    openBook(state.restaurant.name || 'Menu', coverLogo);
  } catch (error) {
    showState('error', 'Menu indisponible', error.message || 'Impossible de charger ce restaurant pour le moment.');
  }
}

function bindEvents() {
  $('#btn-retry').addEventListener('click', loadMenu);
  $('#btn-prev').addEventListener('click', () => turnToPage(state.page - 1, 'prev'));
  $('#btn-next').addEventListener('click', () => turnToPage(state.page + 1, 'next'));

  const dlg = $('#dlg-cart');
  $('#btn-open-cart').addEventListener('click', () => {
    renderCartDialog();
    dlg.showModal();
  });
  $('#btn-close-cart').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (event) => {
    if (event.target === dlg) dlg.close();
  });
  $('#btn-submit-order').addEventListener('click', submitOrder);
  $('#btn-clear-cart').addEventListener('click', () => {
    state.cart.clear();
    saveCart();
    renderPageContent();
    updateCartUI(false);
    dlg.close();
    toast('Panier vidé');
  });

  let touchStartX = 0;
  let touchStartY = 0;
  const stage = $('#book-stage');
  stage.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return;
    touchStartX = event.touches[0].clientX;
    touchStartY = event.touches[0].clientY;
  }, { passive: true });
  stage.addEventListener('touchend', (event) => {
    if (state.totalPages <= 1 || event.changedTouches.length !== 1) return;
    const dx = event.changedTouches[0].clientX - touchStartX;
    const dy = event.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    if (dx < 0 && state.page < state.totalPages - 1) turnToPage(state.page + 1, 'next');
    if (dx > 0 && state.page > 0) turnToPage(state.page - 1, 'prev');
  }, { passive: true });

  document.addEventListener('keydown', (event) => {
    if (dlg.open || state.totalPages <= 1) return;
    if (event.key === 'ArrowRight' && state.page < state.totalPages - 1) turnToPage(state.page + 1, 'next');
    if (event.key === 'ArrowLeft' && state.page > 0) turnToPage(state.page - 1, 'prev');
  });
}

setupSearch();
bindEvents();
registerSW();
loadMenu();
