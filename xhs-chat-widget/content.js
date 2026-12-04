/**
 * 小红书聊天悬浮窗 —— content script
 * 右下角不显眼小圆点；点开微信式悬浮面板（iframe 加载小红书官方聊天页，复用登录态）。
 * 功能：会话列表 / 阅读与回复消息 / 未读红点提醒 / 新消息 toast / 面板可拖动。
 */
(() => {
  if (window.__XHS_CHAT_WIDGET__) return;
  window.__XHS_CHAT_WIDGET__ = true;

  const CHAT_HOME = 'https://www.xiaohongshu.com/chat';
  const POLL_MS = 4000;          // 未读轮询间隔
  let lastUnread = 0;
  let panelOpen = false;

  /* ---------- DOM ---------- */
  const dot = document.createElement('div');
  dot.id = 'xhs-chat-dot';
  dot.title = '小红书聊天';
  const badge = document.createElement('span');
  badge.className = 'xhs-badge';
  dot.appendChild(badge);

  const panel = document.createElement('div');
  panel.id = 'xhs-chat-panel';
  panel.innerHTML = `
    <div class="xhs-panel-header">
      <span class="xhs-panel-title">💬 小红书聊天</span>
      <span class="xhs-header-right">
        <button class="xhs-btn" data-act="back" title="返回会话列表">⟨</button>
        <button class="xhs-btn" data-act="close" title="收起">✕</button>
      </span>
    </div>
    <div class="xhs-panel-body"><iframe></iframe></div>
  `;
  const iframe = panel.querySelector('iframe');

  const toast = document.createElement('div');
  toast.id = 'xhs-chat-toast';

  const mount = () => {
    if (!document.body) { setTimeout(mount, 300); return; }
    document.body.append(dot, panel, toast);
  };
  mount();

  /* ---------- 面板开关 ---------- */
  function openPanel() {
    if (!iframe.src) iframe.src = CHAT_HOME;   // 首次点开才加载
    panel.classList.add('xhs-panel-open');
    dot.classList.add('xhs-dot-open');
    panelOpen = true;
    clearUnread();                              // 打开面板即视为已读
  }
  function closePanel() {
    panel.classList.remove('xhs-panel-open');
    dot.classList.remove('xhs-dot-open');
    panelOpen = false;
  }
  function togglePanel() {
    panelOpen ? closePanel() : openPanel();
  }
  dot.addEventListener('click', togglePanel);
  panel.querySelector('[data-act="close"]').addEventListener('click', closePanel);
  panel.querySelector('[data-act="back"]').addEventListener('click', () => {
    // 返回会话列表
    if (iframe.src !== CHAT_HOME) iframe.src = CHAT_HOME;
  });

  toast.addEventListener('click', () => {
    toast.classList.remove('xhs-toast-show');
    openPanel();
  });

  /* ---------- 面板拖动 ---------- */
  (() => {
    const header = panel.querySelector('.xhs-panel-header');
    let dragging = null;
    header.addEventListener('mousedown', (e) => {
      if (e.target.closest('.xhs-btn')) return;
      const r = panel.getBoundingClientRect();
      dragging = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      panel.style.left = Math.max(0, e.clientX - dragging.dx) + 'px';
      panel.style.top = Math.max(0, e.clientY - dragging.dy) + 'px';
      panel.style.right = 'auto';
      panel.style.bottom = 'auto';
    });
    document.addEventListener('mouseup', () => (dragging = null));
  })();

  /* ---------- 未读提醒 ---------- */
  function clearUnread() {
    lastUnread = 0;
    badge.textContent = '';
    dot.classList.remove('xhs-unread');
    document.title = document.title.replace(/^\(\d+\)\s*/, '');
  }

  function pollUnread() {
    if (!panelOpen) {
      try {
        // 同源 iframe：直接读其标题，小红书聊天页未读数形如 "(3) 消息"
        const t = iframe.contentDocument?.title || '';
        const m = t.match(/\((\d+)\)/);
        const n = m ? parseInt(m[1], 10) : 0;
        if (n > lastUnread) {
          showUnread(n);
        } else if (n === 0 && lastUnread > 0) {
          clearUnread();
        } else if (n > 0) {
          badge.textContent = n > 99 ? '99+' : String(n);
        }
        lastUnread = n;
      } catch (_) { /* 尚未加载或跳转中，忽略 */ }
    }
  }

  function showUnread(n) {
    dot.classList.add('xhs-unread', 'xhs-flash');
    setTimeout(() => dot.classList.remove('xhs-flash'), 2000);
    badge.textContent = n > 99 ? '99+' : String(n);
    toast.textContent = `💬 小红书有 ${n} 条新消息，点击查看`;
    toast.classList.add('xhs-toast-show');
    setTimeout(() => toast.classList.remove('xhs-toast-show'), 6000);
  }

  setInterval(pollUnread, POLL_MS);

  /* 打开面板时同步官网自己的未读标题，避免与站点冲突 */
  new MutationObserver(() => {
    if (panelOpen) clearUnread();
  }).observe(document.querySelector('title') || document.head, { childList: true, subtree: true });
})();
