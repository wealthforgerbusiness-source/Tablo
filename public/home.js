const toggleBtn = document.querySelector('#nav-toggle');
const closeBtn = document.querySelector('#nav-close');
const drawer = document.querySelector('#nav-drawer');
const backdrop = document.querySelector('#nav-backdrop');
const drawerLinks = document.querySelectorAll('.nav-drawer-link');

let closeTimer = null;

function setOpen(open) {
  if (!drawer || !backdrop || !toggleBtn) return;

  if (closeTimer) {
    clearTimeout(closeTimer);
    closeTimer = null;
  }

  if (open) {
    backdrop.hidden = false;
    drawer.setAttribute('aria-hidden', 'false');
    toggleBtn.setAttribute('aria-expanded', 'true');
    document.body.classList.add('nav-locked');
    requestAnimationFrame(() => {
      drawer.classList.add('is-open');
      backdrop.classList.add('is-open');
    });
    if (closeBtn) closeBtn.focus();
  } else {
    drawer.classList.remove('is-open');
    backdrop.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    toggleBtn.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('nav-locked');
    closeTimer = setTimeout(() => {
      backdrop.hidden = true;
      closeTimer = null;
    }, 280);
    toggleBtn.focus();
  }
}

if (toggleBtn && drawer && backdrop) {
  toggleBtn.addEventListener('click', () => {
    const isOpen = drawer.classList.contains('is-open');
    setOpen(!isOpen);
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', () => setOpen(false));
  }

  backdrop.addEventListener('click', () => setOpen(false));

  drawerLinks.forEach((link) => {
    link.addEventListener('click', () => setOpen(false));
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && drawer.classList.contains('is-open')) {
      setOpen(false);
    }
  });
}
