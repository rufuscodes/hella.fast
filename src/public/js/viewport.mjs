// Mobile Screen Position & Virtual Keyboard Geometry Detector (zero-dependency)

export function initMobileViewport() {
  const root = document.documentElement;
  const vv = window.visualViewport;

  let baselineHeight = vv ? vv.height : window.innerHeight;
  let lastOrientation = window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
  let activeTypingInput = null;
  let settleTimer = null;

  function isMobileWidth() {
    const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    return coarse || window.innerWidth <= 900;
  }

  function keepActiveDeckVisible() {
    if (!activeTypingInput) return;
    const container =
      activeTypingInput.closest('.phone-frame') ||
      activeTypingInput.closest('.typing-deck') ||
      activeTypingInput;

    if (!container) return;

    const visibleHeight = vv ? vv.height : window.innerHeight;
    const visibleTop = vv ? vv.offsetTop : 0;
    const rect = container.getBoundingClientRect();

    // Target: position container comfortably inside the visible band above the soft keyboard
    const topMargin = 46; // Room for compact HUD strip
    const desiredTop = visibleTop + topMargin;
    const bottomOverflow = rect.bottom - (visibleTop + visibleHeight - 8);

    if (rect.top < desiredTop) {
      window.scrollBy({ top: rect.top - desiredTop, behavior: 'smooth' });
    } else if (bottomOverflow > 0) {
      // Shift up just enough to reveal input, without pushing prompt top past topMargin
      const maxShift = Math.max(0, rect.top - desiredTop);
      const shift = Math.min(bottomOverflow, maxShift > 0 ? maxShift : bottomOverflow);
      window.scrollBy({ top: shift, behavior: 'smooth' });
    }
  }

  function syncGeometry() {
    const orientation = window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
    const currentHeight = vv ? vv.height : window.innerHeight;
    const offsetTop = vv ? vv.offsetTop : 0;

    if (orientation !== lastOrientation) {
      lastOrientation = orientation;
      baselineHeight = currentHeight;
    } else if (!activeTypingInput && currentHeight > baselineHeight) {
      baselineHeight = currentHeight;
    }

    const kbHeight = Math.max(0, Math.round(baselineHeight - currentHeight));
    const mobile = isMobileWidth();
    // ONLY engage typing-focus kb-open when an actual game typing input (.typing-capture) is focused!
    // Never hide handle, room-code, or auth inputs while the user is typing into them.
    const kbOpen = mobile && activeTypingInput !== null;

    root.style.setProperty('--vv-height', `${Math.round(currentHeight)}px`);
    root.style.setProperty('--vv-offset-top', `${Math.round(offsetTop)}px`);
    root.style.setProperty('--kb-height', `${kbHeight}px`);

    document.body.classList.toggle('is-mobile-view', mobile);
    document.body.classList.toggle('kb-open', kbOpen);

    if (kbOpen && activeTypingInput) {
      keepActiveDeckVisible();
    }
  }

  function exitKeyboard(e) {
    if (e) e.preventDefault();
    const elToBlur = activeTypingInput || document.activeElement;
    activeTypingInput = null;
    if (elToBlur && typeof elToBlur.blur === 'function') {
      elToBlur.blur();
    }
    document.body.classList.remove('kb-open');
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      syncGeometry();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 80);
  }

  function mountMobileExitBars() {
    const inputs = document.querySelectorAll('.typing-capture');
    inputs.forEach((input) => {
      const parent = input.parentNode;
      if (!parent || parent.querySelector('.kb-exit-btn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kb-exit-btn';
      btn.textContent = 'Tap to exit typing ✕';
      btn.addEventListener('pointerdown', exitKeyboard);
      btn.addEventListener('click', exitKeyboard);
      input.insertAdjacentElement('afterend', btn);
    });
  }

  mountMobileExitBars();

  document.addEventListener('focusin', (e) => {
    const target = e.target;
    if (target && target.classList && target.classList.contains('typing-capture')) {
      activeTypingInput = target;
      syncGeometry();
      // Mobile keyboards animate over ~150-320ms; re-align once settled
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        syncGeometry();
        keepActiveDeckVisible();
      }, 280);
    }
  });

  document.addEventListener('focusout', (e) => {
    if (e.target === activeTypingInput) {
      activeTypingInput = null;
      clearTimeout(settleTimer);
      settleTimer = setTimeout(syncGeometry, 120);
    }
  });

  if (vv) {
    vv.addEventListener('resize', syncGeometry);
    vv.addEventListener('scroll', syncGeometry);
  }
  window.addEventListener('resize', syncGeometry);
  window.addEventListener('orientationchange', () => {
    setTimeout(syncGeometry, 200);
  });

  syncGeometry();

  return {
    syncGeometry,
    keepActiveDeckVisible
  };
}
