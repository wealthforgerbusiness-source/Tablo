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
  isEmail,
  passwordIssues,
  normalizeMoneyInput,
  copyText,
  sessionStore,
  debounce,
  registerServiceWorker,
  staggerIn,
  STATE_LABELS
} from '/core.js';

const SESSION_KEY = 'tablo:admin-session';
const NAV = [
  { id: 'restaurants', label: 'Restaurants', icon: 'utensils' },
  { id: 'alerts', label: 'Alertes', icon: 'bell' },
  { id: 'payments', label: 'Paiements', icon: 'wallet' },
  { id: 'audit', label: 'Journal', icon: 'list' }
];
const ACTION_LABELS = {
  admin_inscrit: 'Compte administrateur créé',
  admin_connecte: 'Connexion administrateur',
  admin_totp_echec: 'Échec du code de double authentification',
  restaurant_inscrit: 'Restaurant inscrit',
  restaurant_accepte: 'Restaurant accepté',
  restaurant_refuse: 'Restaurant refusé',
  restaurant_bloque: 'Restaurant bloqué',
  restaurant_reactive: 'Restaurant réactivé',
  abonnement_modifie: 'Abonnement modifié',
  marque_paye: 'Marqué comme payé',
  abonnement_paye: 'Abonnement payé via SasPay',
  paiement_incoherent: 'Paiement incohérent détecté',
  paiements_rapproches: 'Paiements rapprochés',
  invitation_creee: 'Invitation créée',
  invitation_acceptee: 'Invitation acceptée',
  membre_desactive: 'Membre désactivé',
  membre_reactive: 'Membre réactivé',
  membre_supprime: 'Membre supprimé',
  table_jeton_regenere: 'Jeton de table régénéré',
  restaurant_supprime: 'Restaurant supprimé',
  utilisateur_supprime: 'Utilisateur supprimé'
};
const STATUS_LABELS = { pending: 'En attente', approved: 'Accepté', rejected: 'Refusé' };
const SAFE_QR_DATA_URL = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/i;

const state = {
  view: 'restaurants',
  restaurants: [],
  challenge: null,
  email: null,
  clock: null,
  target: null
};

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
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
}

function closeDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === 'function') dialog.close();
  else dialog.removeAttribute('open');
}

function readSession() {
  const saved = sessionStore.get(SESSION_KEY, null);
  if (
    !saved ||
    typeof saved.accessToken !== 'string' ||
    typeof saved.adminSession !== 'string' ||
    !Number.isFinite(saved.exp) ||
    saved.exp < Date.now()
  ) {
    sessionStore.remove(SESSION_KEY);
    return null;
  }
  return saved;
}

function saveSession(result) {
  const ttlSeconds = Number.isFinite(Number(result && result.expiresIn)) && Number(result.expiresIn) > 0
    ? Number(result.expiresIn)
    : 3600;
  sessionStore.set(SESSION_KEY, {
    accessToken: result.accessToken,
    adminSession: result.adminSession,
    email: state.email,
    exp: Date.now() + ttlSeconds * 1000
  });
}

async function adminApi(path, options = {}) {
  const session = readSession();
  if (!session) {
    signOut('Session administrateur expirée. Reconnectez-vous.');
    throw new ApiError(401, 'Session administrateur expirée.');
  }
  const mergedHeaders = {
    ...(options.headers || {}),
    Authorization: `Bearer ${session.accessToken}`,
    'X-Admin-Session': session.adminSession
  };
  try {
    return await api(path, {
      ...options,
      auth: false,
      headers: mergedHeaders
    });
  } catch (error) {
    if (error instanceof ApiError) {
      const sessionExpired = error.status === 401 || (error.status === 403 && /session|expir|autoris/i.test(error.message || ''));
      if (sessionExpired) signOut('Session administrateur expirée. Reconnectez-vous.');
    }
    throw error;
  }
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
}

function showLogin(panel, message) {
  $('#view-admin').hidden = true;
  $('#view-login').hidden = false;
  switchPanel(panel || 'login');
  if (message) setFormError($('#login-form'), message);
  finishLoading();
}

function setupPasswordToggles() {
  $$('[data-toggle-password]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = document.getElementById(btn.dataset.togglePassword);
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      clear(btn);
      btn.append(icon(show ? 'eyeOff' : 'eye', 20));
    });
  });
}

function setupAuth() {
  setupPasswordToggles();
  $$('[data-go]').forEach((button) => button.addEventListener('click', () => switchPanel(button.dataset.go)));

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
      const email = values.email.toLowerCase();
      const result = await api('/api/admin/login', { method: 'POST', auth: false, body: { email, password: values.password } });
      state.email = email;
      loginForm.reset();
      if (result.step === 'done') {
        if (!result.accessToken || !result.adminSession) {
          throw new ApiError(502, 'Réponse de connexion administrateur incomplète.');
        }
        saveSession(result);
        state.challenge = null;
        await startAdmin();
        return;
      }
      state.challenge = result.challenge;
      if (result.step === 'enroll') {
        const image = $('#enroll-qr');
        if (typeof result.qr === 'string' && SAFE_QR_DATA_URL.test(result.qr)) {
          image.src = result.qr;
          image.hidden = false;
        } else {
          image.removeAttribute('src');
          image.hidden = true;
        }
        $('#enroll-secret').value = result.secret || '';
        switchPanel('enroll');
      } else {
        switchPanel('totp');
      }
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
    if (!isEmail(values.email)) return setFormError(registerForm, 'Adresse e-mail invalide.');
    if (issues.length > 0) return setFormError(registerForm, `Mot de passe : ${issues.join(', ')}.`);
    const button = $('button[type="submit"]', registerForm);
    setBusy(button, true);
    try {
      await api('/api/admin/register', { method: 'POST', auth: false, body: { email: values.email.toLowerCase(), password: values.password } });
      registerForm.reset();
      switchPanel('login');
      toast('Compte créé. Vous pouvez maintenant vous connecter.', { type: 'success' });
    } catch (error) {
      setFormError(registerForm, errorMessage(error));
    } finally {
      setBusy(button, false);
    }
    return undefined;
  });

  for (const [formId, inputId] of [['#totp-form', '#totp-code'], ['#enroll-form', '#enroll-code']]) {
    const form = $(formId);
    $(inputId).addEventListener('input', (event) => {
      event.target.value = event.target.value.replace(/\D/g, '').slice(0, 6);
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      setFormError(form, '');
      const code = $(inputId).value.trim();
      if (!/^\d{6}$/.test(code)) {
        setFormError(form, 'Le code contient 6 chiffres.');
        return;
      }
      const button = $('button[type="submit"]', form);
      setBusy(button, true);
      try {
        const result = await api('/api/admin/totp', { method: 'POST', auth: false, body: { challenge: state.challenge, code } });
        if (!result.accessToken || !result.adminSession) {
          throw new ApiError(502, 'Réponse TOTP incomplète.');
        }
        saveSession(result);
        form.reset();
        state.challenge = null;
        $('#enroll-qr').removeAttribute('src');
        $('#enroll-qr').hidden = true;
        $('#enroll-secret').value = '';
        await startAdmin();
      } catch (error) {
        setFormError(form, errorMessage(error));
        if (error instanceof ApiError && error.status === 401 && /expir/i.test(error.message || '')) switchPanel('login');
      } finally {
        setBusy(button, false);
      }
    });
  }

  $('#enroll-copy').addEventListener('click', async () => {
    const ok = await copyText($('#enroll-secret').value);
    toast(ok ? 'Clé copiée.' : 'Copie impossible.', { type: ok ? 'success' : 'error' });
  });
}

function buildNav() {
  const sidebar = $('#admin-nav');
  clear(sidebar);
  for (const item of NAV) {
    sidebar.append(
      el(
        'button',
        { type: 'button', class: 'nav-link', dataset: { view: item.id }, on: { click: () => showView(item.id) } },
        icon(item.icon, 20),
        el('span', { text: item.label }),
        item.id === 'alerts' ? el('span', { class: 'badge badge--new badge--plain', id: 'nav-alerts-badge', hidden: true, text: '0' }) : null
      )
    );
  }
}

function showView(id) {
  const current = NAV.find((item) => item.id === id);
  if (!current) return;
  state.view = id;
  $$('[data-panel-view]').forEach((node) => {
    const active = node.dataset.panelView === id;
    node.hidden = !active;
    if (active) {
      node.classList.remove('view-enter');
      void node.offsetWidth;
      node.classList.add('view-enter');
    }
  });
  $$('[data-view]').forEach((node) => node.classList.toggle('is-active', node.dataset.view === id));
  const title = $('#topbar-title');
  if (title) title.textContent = current.label;
  const main = $('.app__main');
  if (main) main.scrollTo({ top: 0 });
  window.scrollTo({ top: 0 });
  if (id === 'restaurants') loadRestaurants();
  if (id === 'alerts') loadAlerts();
  if (id === 'payments') loadPayments();
  if (id === 'audit') loadAudit();
}

function button(label, variant, handler) {
  return el('button', {
    type: 'button',
    class: ['btn', 'btn--sm', variant],
    text: label,
    on: {
      click: async (event) => {
        const node = event.currentTarget;
        setBusy(node, true);
        try {
          await handler();
        } finally {
          setBusy(node, false);
        }
      }
    }
  });
}

function stateBadge(value) {
  return el('span', { class: `badge badge--${value}`, text: STATE_LABELS[value] || value });
}

function restaurantRow(restaurant) {
  const actions = [];
  if (restaurant.status === 'pending' || restaurant.status === 'rejected') {
    actions.push(button('Accepter', 'btn--primary', async () => openApprove(restaurant)));
  }
  if (restaurant.status === 'pending') {
    actions.push(button('Refuser', 'btn--secondary', () => rejectRestaurant(restaurant)));
  }
  if (restaurant.status === 'approved') {
    actions.push(button('Abonnement', 'btn--secondary', async () => openSub(restaurant)));
    actions.push(button('Marquer payé', 'btn--primary', async () => openPaid(restaurant)));
    actions.push(
      restaurant.blockedManually
        ? button('Réactiver', 'btn--primary', () => setBlocked(restaurant, false))
        : button('Bloquer', 'btn--secondary', () => setBlocked(restaurant, true))
    );
  }
  actions.push(button('Utilisateurs', 'btn--secondary', async () => openMembers(restaurant)));
  actions.push(button('Supprimer', 'btn--danger', () => deleteRestaurant(restaurant)));

  const subscription =
    restaurant.status === 'approved'
      ? el(
          'div',
          null,
          stateBadge(restaurant.state),
          el('div', { class: 'text-xs text-muted', text: restaurant.paidUntil ? `Jusqu'au ${formatDate(restaurant.paidUntil)}` : 'Aucune échéance' })
        )
      : el('span', { class: 'text-muted text-sm', text: '-' });

  return el(
    'tr',
    { dataset: { id: restaurant.id } },
    el(
      'td',
      { dataset: { label: 'Restaurant' } },
      el('div', { class: 'text-strong', text: restaurant.name }),
      el('div', { class: 'text-xs text-muted', text: `${restaurant.slug} · inscrit le ${formatDate(restaurant.createdAt)}` })
    ),
    el(
      'td',
      { dataset: { label: 'Gérant' } },
      el('div', { text: restaurant.ownerName || '-' }),
      el('div', { class: 'text-xs text-muted', text: restaurant.ownerEmail || '' })
    ),
    el(
      'td',
      { dataset: { label: 'Statut' } },
      el('span', { class: `badge badge--${restaurant.status === 'approved' ? 'active' : restaurant.status}`, text: STATUS_LABELS[restaurant.status] || restaurant.status })
    ),
    el('td', { dataset: { label: 'Abonnement' } }, subscription),
    el('td', { class: 'nowrap', dataset: { label: 'Prix' }, text: formatMoney(restaurant.priceUsd, 'USD') }),
    el('td', { dataset: { label: 'Actions' } }, el('div', { class: 'cluster' }, actions))
  );
}

async function loadRestaurants() {
  const query = new URLSearchParams({ limit: '100' });
  const search = $('#filter-search').value.trim();
  if (search) query.set('search', search);
  if ($('#filter-status').value) query.set('status', $('#filter-status').value);
  if ($('#filter-state').value) query.set('state', $('#filter-state').value);
  try {
    const result = await adminApi(`/api/admin/restaurants?${query.toString()}`);
    const restaurants = Array.isArray(result && result.restaurants) ? result.restaurants : [];
    state.restaurants = restaurants;
    const body = $('#restaurants-body');
    clear(body);
    restaurants.forEach((restaurant) => body.append(restaurantRow(restaurant)));
    $('#restaurants-empty').hidden = restaurants.length > 0;
    $('#restaurants-count').textContent = `${restaurants.length} restaurant${restaurants.length > 1 ? 's' : ''}`;
    staggerIn($$('#restaurants-body tr').slice(0, 15), { step: 25, from: 8 });
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

function updateApproveHint() {
  const hint = $('#approve-cdf-hint');
  const priceInput = $('#approve-price');
  if (!hint || !priceInput) return;
  const raw = priceInput.value.trim().replace(',', '.');
  const value = Number(raw);
  if (!raw || !Number.isFinite(value) || value < 0) {
    hint.textContent = '';
    return;
  }
  hint.textContent = 'Converti et encaissé automatiquement en CDF lors du paiement SasPay.';
}

function openApprove(restaurant) {
  state.target = restaurant;
  $('#dlg-approve-text').textContent = `${restaurant.name} (${restaurant.ownerEmail || 'gérant inconnu'}) sera visible et pourra commencer à utiliser Tablo.`;
  const priceInput = $('#approve-price');
  if (priceInput) priceInput.value = restaurant.priceUsd > 0 ? String(restaurant.priceUsd) : '10';
  $('#approve-trial').value = '30';
  updateApproveHint();
  setFormError($('#form-approve'), '');
  openDialog($('#dlg-approve'));
}

async function rejectRestaurant(restaurant) {
  const accepted = await confirmDialog({
    title: `Refuser ${restaurant.name} ?`,
    message: 'Le gérant verra que son inscription a été refusée.',
    confirmLabel: 'Refuser',
    danger: true
  });
  if (!accepted) return;
  try {
    await adminApi(`/api/admin/restaurants/${restaurant.id}/reject`, { method: 'POST', body: {} });
    toast('Restaurant refusé.', { type: 'success' });
    await loadRestaurants();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function setBlocked(restaurant, blocked) {
  const accepted = await confirmDialog({
    title: blocked ? `Bloquer ${restaurant.name} ?` : `Réactiver ${restaurant.name} ?`,
    message: blocked
      ? 'Les commandes et les modifications seront refusées. Les données resteront visibles par le gérant.'
      : 'Le restaurant retrouvera son fonctionnement normal si son abonnement est à jour.',
    confirmLabel: blocked ? 'Bloquer' : 'Réactiver',
    danger: blocked
  });
  if (!accepted) return;
  try {
    await adminApi(`/api/admin/restaurants/${restaurant.id}/${blocked ? 'block' : 'unblock'}`, { method: 'POST', body: {} });
    toast(blocked ? 'Restaurant bloqué.' : 'Restaurant réactivé.', { type: 'success' });
    await loadRestaurants();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function deleteRestaurant(restaurant) {
  const accepted = await confirmDialog({
    title: `Supprimer ${restaurant.name} ?`,
    message: 'Le restaurant, son menu, ses commandes, ses tables et tous ses comptes utilisateurs (gérant et équipe) seront supprimés définitivement. Cette action est irréversible.',
    confirmLabel: 'Supprimer définitivement',
    danger: true
  });
  if (!accepted) return;
  try {
    const result = await adminApi(`/api/admin/restaurants/${restaurant.id}`, { method: 'DELETE' });
    const usersDeleted = Number(result && result.usersDeleted) || 0;
    const userErrorsCount = Number(result && result.userErrorsCount) || 0;
    const summary = `Restaurant supprimé (${usersDeleted} compte${usersDeleted > 1 ? 's' : ''} supprimé${usersDeleted > 1 ? 's' : ''}).`;
    if (userErrorsCount > 0) {
      toast(`${summary} ${userErrorsCount} compte(s) Auth à vérifier dans Supabase.`, { type: 'info' });
    } else {
      toast(summary, { type: 'success' });
    }
    state.restaurants = state.restaurants.filter((entry) => entry.id !== restaurant.id);
    await loadRestaurants();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

const MEMBER_ROLES = { owner: 'Gérant', waiter: 'Serveur', kitchen: 'Cuisine' };

function normalizeMember(member) {
  return {
    userId: member.userId || member.user_id || '',
    displayName: member.displayName || member.display_name || member.name || member.email || 'Utilisateur',
    email: member.email || '',
    role: member.role || 'waiter',
    active: member.active !== false
  };
}

async function openMembers(restaurant) {
  state.target = restaurant;
  $('#dlg-members-text').textContent = restaurant.name;
  const ok = await refreshMembers();
  if (ok) openDialog($('#dlg-members'));
}

async function refreshMembers() {
  const restaurant = state.target;
  if (!restaurant) return false;
  const list = $('#members-list');
  try {
    const result = await adminApi(`/api/admin/restaurants/${restaurant.id}/members`);
    const members = (Array.isArray(result && result.members) ? result.members : []).map(normalizeMember);
    clear(list);
    $('#members-empty').hidden = members.length > 0;
    for (const member of members) {
      list.append(
        el(
          'div',
          { class: 'members-list__row' },
          el('span', { class: 'avatar', text: member.displayName.charAt(0).toUpperCase() }),
          el(
            'div',
            { class: 'grow' },
            el('span', { class: 'text-strong truncate', text: member.displayName }),
            el('span', { class: 'text-xs text-muted truncate', text: `${MEMBER_ROLES[member.role] || member.role} · ${member.email}` })
          ),
          button('Mot de passe', 'btn--primary', () => resetPassword(restaurant, member)),
          member.role === 'owner'
            ? el('span', { class: 'badge badge--plain', text: 'Gérant' })
            : button('Supprimer', 'btn--danger', () => deleteMember(restaurant, member))
        )
      );
    }
    return true;
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
    return false;
  }
}

async function resetPassword(restaurant, member) {
  const password = window.prompt(`Nouveau mot de passe pour ${member.email} (10 caractères minimum, lettres et chiffres)`);
  if (!password) return;
  if (password.length < 10 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    toast('10 caractères minimum, avec des lettres et des chiffres.', { type: 'error' });
    return;
  }
  try {
    await adminApi(`/api/admin/restaurants/${restaurant.id}/members/${member.userId}/password`, { method: 'POST', body: { password } });
    toast('Mot de passe modifié.', { type: 'success' });
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function deleteMember(restaurant, member) {
  if (!member.userId) {
    toast('Identifiant utilisateur manquant.', { type: 'error' });
    return;
  }
  const accepted = await confirmDialog({
    title: `Supprimer ${member.displayName} ?`,
    message: `Le compte ${member.email} sera supprimé définitivement.`,
    confirmLabel: 'Supprimer',
    danger: true
  });
  if (!accepted) return;
  try {
    await adminApi(`/api/admin/restaurants/${restaurant.id}/members/${member.userId}`, { method: 'DELETE' });
    toast('Utilisateur supprimé.', { type: 'success' });
    await refreshMembers();
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

function toLocalInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function openSub(restaurant) {
  state.target = restaurant;
  $('#dlg-sub-text').textContent = restaurant.name;
  $('#sub-price').value = String(restaurant.priceUsd);
  $('#sub-until').value = toLocalInput(restaurant.paidUntil);
  $('#sub-grace').value = String(restaurant.graceDays);
  $('#sub-trial').value = '';
  setFormError($('#form-sub'), '');
  openDialog($('#dlg-sub'));
}

function openPaid(restaurant) {
  state.target = restaurant;
  $('#dlg-paid-text').textContent = `${restaurant.name} : l'abonnement est prolongé à partir de la fin actuelle, ou d'aujourd'hui s'il est expiré.`;
  $('#paid-days').value = '30';
  $('#paid-amount').value = '';
  $('#paid-currency').value = 'USD';
  setFormError($('#form-paid'), '');
  openDialog($('#dlg-paid'));
}

function setupDialogs() {
  $$('dialog.dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
    $$('[data-close]', dialog).forEach((node) => node.addEventListener('click', () => closeDialog(dialog)));
  });

  const approvePrice = $('#approve-price');
  if (approvePrice) approvePrice.addEventListener('input', updateApproveHint);

  $('#form-approve').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.target) return undefined;
    const form = event.currentTarget;
    const days = Number($('#approve-trial').value);
    if (!Number.isInteger(days) || days < 0 || days > 365) return setFormError(form, 'Choisissez entre 0 et 365 jours.');
    const body = { trialDays: days };
    if (approvePrice) {
      const priceUsd = Number(approvePrice.value.trim().replace(',', '.'));
      if (!Number.isFinite(priceUsd) || priceUsd < 0 || priceUsd > 100000) return setFormError(form, 'Prix mensuel invalide.');
      body.priceUsd = Math.round(priceUsd * 100) / 100;
    }
    const submit = $('button[type="submit"]', form);
    setBusy(submit, true);
    try {
      await adminApi(`/api/admin/restaurants/${state.target.id}/approve`, { method: 'POST', body });
      closeDialog($('#dlg-approve'));
      toast('Restaurant accepté.', { type: 'success' });
      await loadRestaurants();
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(submit, false);
    }
    return undefined;
  });

  $('#form-sub').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.target) return undefined;
    const form = event.currentTarget;
    const price = Number($('#sub-price').value.replace(',', '.'));
    const grace = Number($('#sub-grace').value);
    const until = $('#sub-until').value;
    if (!Number.isFinite(price) || price < 0 || price > 100000) return setFormError(form, 'Prix invalide.');
    if (!Number.isInteger(grace) || grace < 0 || grace > 30) return setFormError(form, 'Les jours de grâce vont de 0 à 30.');
    const body = { priceUsd: price, graceDays: grace };
    const rawTrial = $('#sub-trial').value.trim();
    if (rawTrial !== '') {
      const trial = Number(rawTrial);
      if (!Number.isInteger(trial) || trial < 0 || trial > 365) return setFormError(form, "L'essai gratuit va de 0 à 365 jours.");
      body.paidUntil = new Date(Date.now() + trial * 86400000).toISOString();
    } else if (until) {
      body.paidUntil = new Date(until).toISOString();
    }
    const submit = $('button[type="submit"]', form);
    setBusy(submit, true);
    try {
      await adminApi(`/api/admin/restaurants/${state.target.id}/subscription`, { method: 'PATCH', body });
      closeDialog($('#dlg-sub'));
      toast('Abonnement mis à jour.', { type: 'success' });
      await loadRestaurants();
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(submit, false);
    }
    return undefined;
  });

  $('#form-paid').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!state.target) return undefined;
    const form = event.currentTarget;
    const days = Number($('#paid-days').value);
    const rawAmount = $('#paid-amount').value.trim();
    if (!Number.isInteger(days) || days < 1 || days > 366) return setFormError(form, 'La durée va de 1 à 366 jours.');
    const body = { days, currency: $('#paid-currency').value === 'CDF' ? 'CDF' : 'USD' };
    if (rawAmount) {
      const amount = normalizeMoneyInput(rawAmount);
      if (!amount) return setFormError(form, 'Montant invalide.');
      body.amount = amount;
    }
    const submit = $('button[type="submit"]', form);
    setBusy(submit, true);
    try {
      await adminApi(`/api/admin/restaurants/${state.target.id}/mark-paid`, { method: 'POST', body });
      closeDialog($('#dlg-paid'));
      toast('Abonnement prolongé.', { type: 'success' });
      await loadRestaurants();
    } catch (error) {
      setFormError(form, errorMessage(error));
    } finally {
      setBusy(submit, false);
    }
    return undefined;
  });
}

function alertCard(item, note) {
  return el(
    'div',
    { class: 'alert-card' },
    el('div', { class: 'grow' }, el('div', { class: 'text-strong', text: item.name }), el('div', { class: 'text-xs text-muted', text: note })),
    button('Prolonger', 'btn--secondary', async () => {
      const full = state.restaurants.find((entry) => entry.id === item.id);
      openPaid(full || { id: item.id, name: item.name });
    })
  );
}

function fillAlertList(selector, items, noteFor) {
  const root = $(selector);
  clear(root);
  if (items.length === 0) root.append(el('p', { class: 'text-sm text-muted', text: 'Rien à signaler.' }));
  items.forEach((item) => root.append(alertCard(item, noteFor(item))));
}

async function loadAlerts() {
  try {
    if (state.restaurants.length === 0) {
      const list = await adminApi('/api/admin/restaurants?limit=100');
      state.restaurants = Array.isArray(list && list.restaurants) ? list.restaurants : [];
    }
    const data = await adminApi('/api/admin/alerts');
    const expiring = Array.isArray(data && data.expiring) ? data.expiring : [];
    const grace = Array.isArray(data && data.grace) ? data.grace : [];
    const blocked = Array.isArray(data && data.blocked) ? data.blocked : [];
    const pendingCount = Number(data && data.pendingCount) || 0;

    $('#alert-pending').textContent = String(pendingCount);
    $('#alert-expiring').textContent = String(expiring.length);
    $('#alert-grace').textContent = String(grace.length);
    $('#alert-blocked').textContent = String(blocked.length);
    fillAlertList('#list-expiring', expiring, (item) => `Expire le ${formatDateTime(item.paidUntil)}`);
    fillAlertList('#list-grace', grace, (item) => `Grâce jusqu'au ${formatDateTime(item.graceEndsAt)}`);
    fillAlertList('#list-blocked', blocked, (item) => (item.blockedManually ? 'Bloqué manuellement' : `Expiré le ${formatDateTime(item.paidUntil)}`));
    updateAlertBadge({ pendingCount, expiring, grace, blocked });
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

function updateAlertBadge(data) {
  const expiring = Array.isArray(data && data.expiring) ? data.expiring : [];
  const grace = Array.isArray(data && data.grace) ? data.grace : [];
  const blocked = Array.isArray(data && data.blocked) ? data.blocked : [];
  const total = (Number(data && data.pendingCount) || 0) + expiring.length + grace.length + blocked.length;
  for (const id of ['#nav-alerts-badge', '#mobile-alerts-badge']) {
    const badge = $(id);
    if (!badge) continue;
    badge.hidden = total === 0;
    badge.textContent = String(total);
  }
}

async function loadPayments() {
  try {
    const result = await adminApi('/api/admin/payments?limit=100');
    const payments = Array.isArray(result && result.payments) ? result.payments : [];
    const body = $('#payments-body');
    clear(body);
    const labels = { SUCCESS: ['Payé', 'badge--done'], PENDING: ['En attente', 'badge--prep'], FAILED: ['Échoué', 'badge--new'] };
    for (const payment of payments) {
      const [label, cls] = labels[payment.status] || [payment.status, 'badge--plain'];
      body.append(
        el(
          'tr',
          null,
          el('td', { class: 'nowrap', dataset: { label: 'Date' }, text: formatDateTime(payment.created_at) }),
          el(
            'td',
            { dataset: { label: 'Restaurant' } },
            el('div', { class: 'text-strong', text: payment.restaurants ? payment.restaurants.name : '-' }),
            el('div', { class: 'text-xs text-muted', text: payment.restaurants ? payment.restaurants.slug : '' })
          ),
          el('td', { dataset: { label: 'Source' }, text: payment.source === 'manual' ? 'Manuel' : 'SasPay' }),
          el('td', { class: 'nowrap', dataset: { label: 'Montant' }, text: formatMoney(payment.amount, payment.currency) }),
          el('td', { dataset: { label: 'Statut' } }, el('span', { class: ['badge', cls], text: label }))
        )
      );
    }
    $('#payments-empty').hidden = payments.length > 0;
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

async function loadAudit() {
  try {
    const result = await adminApi('/api/admin/audit?limit=100');
    const entries = Array.isArray(result && result.entries) ? result.entries : [];
    const body = $('#audit-body');
    clear(body);
    for (const entry of entries) {
      const details = Object.entries(entry.meta || {})
        .map(([key, value]) => `${key}: ${typeof value === 'object' ? JSON.stringify(value) : value}`)
        .join(', ')
        .slice(0, 140);
      body.append(
        el(
          'tr',
          null,
          el('td', { class: 'nowrap', dataset: { label: 'Date' }, text: formatDateTime(entry.created_at) }),
          el('td', { dataset: { label: 'Acteur' }, text: entry.actor_email || 'Système' }),
          el('td', { dataset: { label: 'Action' }, text: ACTION_LABELS[entry.action] || entry.action }),
          el('td', { class: 'text-sm text-muted', dataset: { label: 'Détails' }, text: details })
        )
      );
    }
  } catch (error) {
    toast(errorMessage(error), { type: 'error' });
  }
}

function updateClock() {
  const session = readSession();
  const indicator = $('#session-indicator');
  if (!session) {
    signOut('Session administrateur expirée. Reconnectez-vous.');
    return;
  }
  const minutes = Math.max(0, Math.ceil((session.exp - Date.now()) / 60000));
  indicator.textContent = window.innerWidth < 640 ? `${minutes} min` : `Session : ${minutes} min`;
  indicator.classList.toggle('is-offline', minutes <= 5);
}

function signOut(message) {
  sessionStore.remove(SESSION_KEY);
  clearInterval(state.clock);
  state.restaurants = [];
  state.target = null;
  state.challenge = null;
  showLogin('login', message);
}

async function startAdmin() {
  $('#view-login').hidden = true;
  $('#view-admin').hidden = false;
  const saved = readSession();
  state.email = state.email || (saved && saved.email) || null;
  $('#admin-email').textContent = state.email || 'Administrateur';
  $('#admin-avatar').textContent = (state.email || 'A').charAt(0).toUpperCase();
  buildNav();
  updateClock();
  clearInterval(state.clock);
  state.clock = setInterval(updateClock, 30000);
  showView('restaurants');
  finishLoading();
  adminApi('/api/admin/alerts').then(updateAlertBadge).catch(() => null);
}

function setupChrome() {
  for (const id of ['#logout-side', '#logout-top']) {
    const node = $(id);
    if (node) node.addEventListener('click', () => signOut());
  }
  $$('#mobile-tabs [data-view]').forEach((tab) => {
    tab.addEventListener('click', () => showView(tab.dataset.view));
  });
  window.addEventListener('resize', () => {
    if (readSession()) updateClock();
  });
  const reload = debounce(() => loadRestaurants(), 300);
  $('#filter-search').addEventListener('input', reload);
  $('#filter-status').addEventListener('change', () => loadRestaurants());
  $('#filter-state').addEventListener('change', () => loadRestaurants());
  $('#alerts-refresh').addEventListener('click', () => loadAlerts());
  $('#payments-reconcile').addEventListener('click', async (event) => {
    const node = event.currentTarget;
    setBusy(node, true);
    try {
      const result = await adminApi('/api/admin/payments/reconcile', { method: 'POST', body: {} });
      const checked = Number(result && result.checked) || 0;
      const applied = Number(result && result.applied) || 0;
      toast(`${checked} paiement(s) vérifié(s), ${applied} appliqué(s).`, { type: 'success' });
      await loadPayments();
    } catch (error) {
      toast(errorMessage(error), { type: 'error' });
    } finally {
      setBusy(node, false);
    }
  });
}

function boot() {
  registerServiceWorker();
  hydrateIcons();
  setupAuth();
  setupDialogs();
  setupChrome();
  if (readSession()) {
    startAdmin().catch(() => showLogin('login'));
    return;
  }
  showLogin('login');
}

try {
  boot();
} catch (error) {
  finishLoading();
  $('#view-login').hidden = false;
}
