// Sortieren per Drag & Drop – funktioniert mit Maus und Touch (Pointer Events).
// Gezogen wird nur am Griff (handleSelector). Während des Ziehens werden die
// Karten eingeklappt (CSS-Klasse "sorting"), damit lange Listen handlich bleiben.

export function makeSortable(list, { handleSelector, itemSelector, scrollContainer, onEnd }) {
  let drag = null;

  function onPointerDown(e) {
    const handle = e.target.closest(handleSelector);
    if (!handle || !list.contains(handle)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const item = handle.closest(itemSelector);
    if (!item) return;
    e.preventDefault();

    const startOrder = [...list.querySelectorAll(':scope > ' + itemSelector)].map(el => el.dataset.sortId);

    // Erst einklappen, dann messen
    list.classList.add('sorting');
    const rect = item.getBoundingClientRect();
    const placeholder = document.createElement('li');
    placeholder.className = 'sort-placeholder';
    placeholder.style.height = rect.height + 'px';
    item.after(placeholder);

    item.classList.add('dragging');
    item.style.width = rect.width + 'px';
    item.style.left = rect.left + 'px';
    item.style.top = rect.top + 'px';

    drag = {
      pointerId: e.pointerId, item, placeholder, handle, startOrder,
      offsetY: e.clientY - rect.top, lastY: e.clientY, raf: 0,
    };
    try { handle.setPointerCapture(e.pointerId); } catch (_) { /* egal */ }
    if (navigator.vibrate) navigator.vibrate(10);
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function positionAt(clientY) {
    const { item, placeholder, offsetY } = drag;
    item.style.top = (clientY - offsetY) + 'px';
    const siblings = [...list.querySelectorAll(':scope > ' + itemSelector)].filter(el => el !== item);
    let before = null;
    for (const el of siblings) {
      const r = el.getBoundingClientRect();
      if (clientY < r.top + r.height / 2) { before = el; break; }
    }
    if (before) { if (placeholder.nextElementSibling !== before) list.insertBefore(placeholder, before); }
    else if (list.lastElementChild !== placeholder) list.appendChild(placeholder);
  }

  function onPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    drag.lastY = e.clientY;
    positionAt(e.clientY);
  }

  function autoScroll() {
    if (!drag) return;
    const sc = scrollContainer;
    if (sc) {
      const r = sc.getBoundingClientRect();
      const edge = 60;
      let dy = 0;
      if (drag.lastY < r.top + edge) dy = -Math.ceil((r.top + edge - drag.lastY) / 6);
      else if (drag.lastY > r.bottom - edge) dy = Math.ceil((drag.lastY - (r.bottom - edge)) / 6);
      if (dy) { sc.scrollTop += dy; positionAt(drag.lastY); }
    }
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function finish(e) {
    if (!drag || (e && e.pointerId !== drag.pointerId)) return;
    const { item, placeholder, startOrder, raf, handle, pointerId } = drag;
    cancelAnimationFrame(raf);
    try { handle.releasePointerCapture(pointerId); } catch (_) { /* egal */ }
    placeholder.replaceWith(item);
    item.classList.remove('dragging');
    item.style.width = item.style.left = item.style.top = '';
    list.classList.remove('sorting');
    drag = null;
    const order = [...list.querySelectorAll(':scope > ' + itemSelector)].map(el => el.dataset.sortId);
    if (order.join('|') !== startOrder.join('|')) onEnd(order);
  }

  list.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
  // iOS: Scrollen während des Ziehens verhindern
  const blockTouch = (e) => { if (drag) e.preventDefault(); };
  window.addEventListener('touchmove', blockTouch, { passive: false });

  return () => {
    list.removeEventListener('pointerdown', onPointerDown);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    if (drag) finish();
    window.removeEventListener('touchmove', blockTouch);
  };
}
