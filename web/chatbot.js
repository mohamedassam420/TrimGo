// TrimGo AI Assistant Floating Chatbot Widget
// Connects to POST /api/ai/chat (Gemini / OpenAI when API keys set; smart local DB-grounded AI otherwise)
// Enforces explicit privacy consent (POST /api/consents) before any face photo analysis!
(function () {
  if (document.getElementById('trimgo-ai-fab')) return;

  const history = [];
  let isOpen = false;
  let isSending = false;

  // Build floating FAB + luxury slide-up drawer
  const fab = document.createElement('button');
  fab.id = 'trimgo-ai-fab';
  fab.type = 'button';
  fab.className = 'tg-ai-fab';
  fab.setAttribute('aria-label', 'Open TrimGo AI Assistant');
  fab.innerHTML = `
    <span class="material-symbols-outlined tg-ai-fab-icon">auto_awesome</span>
    <span class="tg-ai-fab-label">TrimGo AI</span>
  `;

  const panel = document.createElement('section');
  panel.id = 'trimgo-ai-panel';
  panel.className = 'tg-ai-panel';
  panel.setAttribute('aria-label', 'TrimGo AI Grooming Assistant');
  panel.hidden = true;
  panel.innerHTML = `
    <header class="tg-ai-header">
      <div class="tg-ai-head-left">
        <div class="tg-ai-avatar"><span class="material-symbols-outlined">auto_awesome</span></div>
        <div>
          <strong>TrimGo AI</strong>
          <small id="tg-ai-badge"><span class="live-dot"></span>Grooming &amp; Booking Concierge</small>
        </div>
      </div>
      <button type="button" id="tg-ai-close" class="tg-ai-close" aria-label="Close AI chat">
        <span class="material-symbols-outlined">close</span>
      </button>
    </header>

    <div id="tg-ai-messages" class="tg-ai-messages" role="log" aria-live="polite"></div>

    <div class="tg-ai-quick">
      <button type="button" class="tg-ai-qchip" data-q="What services and prices do you offer?">Prices</button>
      <button type="button" class="tg-ai-qchip" data-q="Which verified barbers are available?">Barbers</button>
      <button type="button" class="tg-ai-qchip" data-q="What slots are free today?">Free Slots</button>
      <button type="button" class="tg-ai-qchip" data-q="Track my booking">Track</button>
      <button type="button" class="tg-ai-qchip" data-q="Analyze my face photo for a haircut">Face Check</button>
    </div>

    <form id="tg-ai-form" class="tg-ai-form" autocomplete="off">
      <input id="tg-ai-photo-input" type="file" accept="image/*" hidden />
      <button type="button" id="tg-ai-photo-btn" class="tg-ai-icon-btn" title="Upload face photo (asks consent first)">
        <span class="material-symbols-outlined">add_a_photo</span>
      </button>
      <input id="tg-ai-input" class="tg-ai-input" type="text" placeholder="Ask about styles, slots, prices..." maxlength="400" />
      <button type="submit" id="tg-ai-send" class="tg-ai-send-btn" aria-label="Send message">
        <span class="material-symbols-outlined">send</span>
      </button>
    </form>
  `;

  document.body.appendChild(fab);
  document.body.appendChild(panel);

  const msgsEl = document.getElementById('tg-ai-messages');
  const inputEl = document.getElementById('tg-ai-input');
  const formEl = document.getElementById('tg-ai-form');
  const badgeEl = document.getElementById('tg-ai-badge');
  const photoInput = document.getElementById('tg-ai-photo-input');

  function scrollBottom() {
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  function escapeText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function addMessage(role, text, actions = []) {
    const wrap = document.createElement('div');
    wrap.className = `tg-ai-msg tg-ai-${role}`;

    const bubble = document.createElement('div');
    bubble.className = 'tg-ai-bubble';
    bubble.innerHTML = escapeText(text).replace(/\n/g, '<br />');
    wrap.appendChild(bubble);

    if (role === 'assistant' && Array.isArray(actions) && actions.length) {
      const actRow = document.createElement('div');
      actRow.className = 'tg-ai-actions';
      actions.forEach((a) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tg-ai-action-btn';
        if (a.type === 'consent' && a.granted) btn.classList.add('primary');
        btn.textContent = a.label;
        btn.onclick = () => handleAction(a);
        actRow.appendChild(btn);
      });
      wrap.appendChild(actRow);
    }

    msgsEl.appendChild(wrap);
    scrollBottom();
    return wrap;
  }

  function addTyping() {
    const el = document.createElement('div');
    el.className = 'tg-ai-msg tg-ai-assistant tg-ai-typing';
    el.innerHTML = '<div class="tg-ai-bubble"><span class="tg-dot"></span><span class="tg-dot"></span><span class="tg-dot"></span></div>';
    msgsEl.appendChild(el);
    scrollBottom();
    return el;
  }

  async function handleAction(a) {
    if (a.type === 'prompt') {
      sendMessage(a.text);
      return;
    }
    if (a.type === 'navigate' && a.url) {
      window.location.href = a.url;
      return;
    }
    if (a.type === 'scroll_booking') {
      const el = document.getElementById('booking');
      if (el) { el.scrollIntoView({ behavior: 'smooth' }); toggle(false); }
      else window.location.href = '/home#booking';
      return;
    }
    if (a.type === 'scroll_tracker') {
      const el = document.getElementById('live-tracker');
      if (el && !el.hidden) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); toggle(false); }
      else window.location.href = '/home#booking';
      return;
    }
    if (a.type === 'select_item' && a.itemId) {
      const btn = document.querySelector(`[data-select-item="${a.itemId}"]`);
      if (btn) { btn.click(); toggle(false); }
      else window.location.href = '/home#booking';
      return;
    }
    if (a.type === 'select_barber' && a.barberId) {
      const btn = document.querySelector(`[data-select-barber="${a.barberId}"]`);
      if (btn) { btn.click(); toggle(false); }
      else window.location.href = '/home#barbers';
      return;
    }
    if (a.type === 'consent') {
      try {
        await window.TrimGoAPI.setConsent('face_photo_analysis', Boolean(a.granted), '2026-v1');
        if (a.granted) {
          addMessage('assistant', 'Consent recorded (`face_photo_analysis`, v2026-v1). You can now tap the camera button to get style guidance!');
        } else {
          addMessage('assistant', 'No problem — face photo analysis remains OFF. Tell me your hair type or desired look instead!');
        }
      } catch (err) {
        addMessage('assistant', `Please sign in first to save your privacy consent: ${err.message}`, [
          { type: 'navigate', label: 'Sign In', url: '/' }
        ]);
      }
    }
  }

  async function sendMessage(text, photoAttached = false) {
    const clean = String(text || '').trim();
    if ((!clean && !photoAttached) || isSending) return;
    isSending = true;

    const shownText = photoAttached ? `📷 [Face photo attached] ${clean || 'Suggest a haircut for me'}` : clean;
    addMessage('user', shownText);
    history.push({ role: 'user', text: shownText });
    inputEl.value = '';
    const typingEl = addTyping();

    try {
      const res = await window.TrimGoAPI.aiChat(clean || 'Analyze my face photo', history, photoAttached);
      typingEl.remove();
      if (res.provider === 'gemini') {
        badgeEl.innerHTML = `<span class="live-dot"></span>Powered by Gemini (${escapeText(res.model)})`;
      } else if (res.provider === 'openai') {
        badgeEl.innerHTML = `<span class="live-dot"></span>Powered by OpenAI (${escapeText(res.model)})`;
      } else {
        badgeEl.innerHTML = '<span class="live-dot"></span>TrimGo AI · Live Data';
      }
      addMessage('assistant', res.reply, res.actions || []);
      history.push({ role: 'assistant', text: res.reply });
    } catch (err) {
      typingEl.remove();
      addMessage('assistant', `Sorry, I couldn't reach TrimGo AI right now (${err.message}).`);
    } finally {
      isSending = false;
    }
  }

  function toggle(forceState) {
    isOpen = forceState !== undefined ? forceState : !isOpen;
    panel.hidden = !isOpen;
    fab.classList.toggle('open', isOpen);
    if (isOpen) {
      if (msgsEl.children.length === 0) {
        addMessage(
          'assistant',
          "Welcome to TrimGo AI! Ask me about services & prices, ID-verified barbers, open slots today, haircut advice, tracking your booking, or refund policies.",
          [
            { type: 'prompt', label: 'Services & Prices', text: 'What services and prices do you offer?' },
            { type: 'prompt', label: 'Free Slots Today', text: 'What slots are free today?' },
            { type: 'prompt', label: 'Face Photo Check', text: 'Analyze my face photo for a haircut' }
          ]
        );
      }
      setTimeout(() => inputEl.focus(), 80);
    }
  }

  fab.onclick = () => toggle();
  document.getElementById('tg-ai-close').onclick = () => toggle(false);
  panel.querySelectorAll('.tg-ai-qchip').forEach((chip) => {
    chip.onclick = () => sendMessage(chip.dataset.q);
  });
  formEl.onsubmit = (e) => {
    e.preventDefault();
    sendMessage(inputEl.value);
  };
  document.getElementById('tg-ai-photo-btn').onclick = () => {
    photoInput.value = '';
    photoInput.click();
  };
  photoInput.onchange = () => {
    if (photoInput.files && photoInput.files[0]) {
      sendMessage('Suggest the best haircut and beard style for this photo', true);
    }
  };

  // Expose global API so buttons on /home, /, /barber, /admin can open or prompt TrimGo AI
  window.TrimGoAI = {
    open: (presetPrompt) => {
      toggle(true);
      if (presetPrompt) sendMessage(presetPrompt);
    },
    close: () => toggle(false),
    toggle: () => toggle()
  };

  // Auto-bind any element with [data-open-ai]
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-open-ai]');
    if (!trigger) return;
    e.preventDefault();
    const prompt = trigger.getAttribute('data-open-ai') || '';
    toggle(true);
    if (prompt.trim()) sendMessage(prompt.trim());
  });
})();
