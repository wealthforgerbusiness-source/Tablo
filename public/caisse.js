import { el, toast } from '/core.js';

const BRIDGE = 'http://127.0.0.1:9100';
const REPEAT_MS = 8000;
const recent = new Map();
let context = null;
let nodes = [];

const storageKey = () => `tablo:caisse:${context.restaurantId}`;

function readConfig() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey()));
    return value && typeof value.code === 'string' && typeof value.printer === 'string' ? value : null;
  } catch {
    return null;
  }
}

function writeConfig(value) {
  try {
    if (value) localStorage.setItem(storageKey(), JSON.stringify(value));
    else localStorage.removeItem(storageKey());
    return true;
  } catch {
    return false;
  }
}

async function call(path, code, body, timeout = 5000) {
  let response;
  try {
    response = await fetch(`${BRIDGE}${path}`, {
      method: body ? 'POST' : 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      targetAddressSpace: 'loopback',
      headers: body ? { 'Content-Type': 'application/json', 'X-Tablo-Code': code } : { 'X-Tablo-Code': code },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeout)
    });
  } catch {
    throw new Error('Le pont de caisse ne répond pas. Vérifiez qu’il est démarré et que Chrome autorise l’accès au réseau local.');
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Le pont de caisse a refusé la demande.');
  return data;
}

async function open(prefix = '') {
  const config = readConfig();
  if (!config) return;
  try {
    await call('/ouvrir', config.code, { printer: config.printer });
  } catch (error) {
    toast(`${prefix}${error.message}`, { type: 'error', duration: 9000 });
  }
}

export function drawerOnPaid(table) {
  if (!context) return;
  const config = readConfig();
  if (!config || !config.auto) return;
  const now = Date.now();
  if (now - (recent.get(table) || 0) < REPEAT_MS) return;
  recent.set(table, now);
  open('Paiement enregistré, mais le tiroir ne s’est pas ouvert. ');
}

const button = (text, variant, handler) =>
  el('button', {
    type: 'button',
    class: ['btn', variant],
    text,
    on: {
      click: async (event) => {
        const target = event.currentTarget;
        target.disabled = true;
        try {
          await handler();
        } catch (error) {
          toast(error.message, { type: 'error', duration: 9000 });
        } finally {
          target.disabled = false;
        }
      }
    }
  });

export function mountDrawer(restaurantId, role) {
  for (const node of nodes) node.remove();
  nodes = [];
  context = null;
  if (role !== 'owner' && role !== 'waiter') return;
  context = { restaurantId };

  const config = readConfig();
  const code = el('input', { class: 'input', id: 'drawer-code', type: 'password', maxlength: '20', autocomplete: 'off' });
  const printer = el('select', { class: 'input', id: 'drawer-printer' });
  const auto = el('input', { type: 'checkbox', id: 'drawer-auto' });
  code.value = config ? config.code : '';
  auto.checked = config ? config.auto : true;
  if (config) printer.append(el('option', { value: config.printer, text: config.printer }));

  const openOrExplain = () => {
    if (!readConfig()) throw new Error('Réglez d’abord « Tiroir-caisse de ce PC » : code, imprimante, puis « Enregistrer et tester ».');
    return open();
  };
  const quick = button('Ouvrir la caisse', 'btn--primary', openOrExplain);
  const quickCash = button('Ouvrir la caisse', 'btn--primary btn--block', openOrExplain);

  const save = () => {
    const value = { code: code.value.trim().toUpperCase(), printer: printer.value, auto: auto.checked };
    if (!value.code || !value.printer) throw new Error('Saisissez le code, puis touchez « Connecter » et choisissez l’imprimante.');
    if (!writeConfig(value)) throw new Error('Ce navigateur ne permet pas d’enregistrer le réglage.');
  };

  const connect = async () => {
    const data = await call('/imprimantes', code.value.trim().toUpperCase(), null, 60000);
    const list = Array.isArray(data.printers) ? data.printers : [];
    const previous = printer.value;
    printer.replaceChildren(...list.map((name) => el('option', { value: name, text: name })));
    if (list.includes(previous)) printer.value = previous;
    toast(list.length ? 'Pont connecté. Choisissez l’imprimante puis enregistrez.' : 'Aucune imprimante trouvée sur ce PC.');
  };

  const card = el(
    'section',
    { class: 'card card--pad stack' },
    el('h2', { class: 'card__title', text: 'Tiroir-caisse de ce PC' }),
    el('p', { class: 'text-sm text-muted', text: 'À régler uniquement sur le PC Windows relié au tiroir.' }),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'drawer-code', text: 'Code d’appairage' }), code),
    button('Connecter', 'btn--secondary', connect),
    el('div', { class: 'field' }, el('label', { class: 'label', for: 'drawer-printer', text: 'Imprimante' }), printer),
    el('label', { class: 'cluster' }, auto, el('span', { text: 'Ouvrir automatiquement quand une table est payée' })),
    button('Enregistrer et tester', 'btn--primary', async () => {
      save();
      await open();
    }),
    button('Retirer ce PC', 'btn--danger-soft', () => {
      writeConfig(null);
      code.value = '';
      printer.replaceChildren();
      toast('Ce PC n’est plus configuré comme caisse.');
    })
  );

  const tables = document.querySelector('[data-panel-view="tables"] .page-head');
  const profile = document.querySelector('[data-panel-view="profile"] .profile');
  if (tables) tables.append(quick);
  const cashHead = document.querySelector('[data-panel-view="cash"] > :first-child');
  if (role === 'owner' && cashHead) {
    cashHead.after(quickCash, card);
    nodes = [quick, quickCash, card];
    return;
  }
  if (profile) profile.append(card);
  nodes = [quick, card];
}
