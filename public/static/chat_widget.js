(function() {
    // Locate this script tag. document.currentScript is null when the script is
    // injected dynamically (e.g. Vue / uniapp via document.createElement('script')),
    // so fall back to searching for the chat_widget.js tag in the document.
    var currentScript = document.currentScript;
    if (!currentScript) {
        var allScripts = document.getElementsByTagName('script');
        for (var s = allScripts.length - 1; s >= 0; s--) {
            if (allScripts[s].src && allScripts[s].src.indexOf('chat_widget.js') !== -1) {
                currentScript = allScripts[s];
                break;
            }
        }
    }

    // Resolve backend API URL: prefer data-api-url, otherwise derive it from the
    // script's own src origin (NOT window.location.origin, which is the host page).
    var apiUrl = currentScript ? currentScript.getAttribute('data-api-url') : null;
    if (!apiUrl && currentScript && currentScript.src) {
        try {
            apiUrl = new URL(currentScript.src, window.location.href).origin + '/api/web_chat';
        } catch (e) {}
    }

    // Display position config (defaults; will be synced from backend below)
    var position = 'bottom-right';
    var offsetX = 20;
    var offsetY = 20;
    
    // Generate or retrieve a unique session ID for this user
    var sessionId = localStorage.getItem('ai_chat_session_id');
    if (!sessionId) {
        sessionId = 'session_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
        localStorage.setItem('ai_chat_session_id', sessionId);
    }

    // Load FontAwesome for icons (if not already loaded)
    if (!document.querySelector('link[href*="font-awesome"]')) {
        var fa = document.createElement('link');
        fa.rel = 'stylesheet';
        fa.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.5.1/css/all.min.css';
        document.head.appendChild(fa);
    }

    // Create Widget Container
    var widgetContainer = document.createElement('div');
    widgetContainer.id = 'ai-chat-widget-container';
    
    // Styles
    var style = document.createElement('style');
    style.innerHTML = `
        #ai-chat-widget-container {
            position: fixed;
            z-index: 9999;
            font-family: 'Segoe UI', 'Microsoft YaHei', sans-serif;
        }
        #ai-chat-btn {
            position: relative;
            width: 60px;
            height: 60px;
            border-radius: 50%;
            background-color: #2563eb;
            color: #fff;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 28px;
            cursor: pointer;
            box-shadow: 0 4px 12px rgba(37, 99, 235, 0.4);
            transition: transform 0.2s, box-shadow 0.2s;
        }
        #ai-chat-btn:hover {
            transform: scale(1.05);
            box-shadow: 0 6px 16px rgba(37, 99, 235, 0.5);
        }
        #ai-chat-window {
            display: none;
            width: 350px;
            height: 500px;
            background: #fff;
            border-radius: 12px;
            box-shadow: 0 8px 24px rgba(0,0,0,0.15);
            position: absolute;
            flex-direction: column;
            overflow: hidden;
            border: 1px solid #e5e7eb;
            animation: ai-chat-win-in 0.26s ease;
        }
        @keyframes ai-chat-win-in {
            from { opacity: 0; transform: translateY(12px) scale(0.98); }
            to { opacity: 1; transform: translateY(0) scale(1); }
        }
        #ai-chat-header {
            background: #2563eb;
            color: #fff;
            padding: 16px;
            font-size: 16px;
            font-weight: 600;
            display: flex;
            justify-content: space-between;
            align-items: center;
        }
        #ai-chat-close {
            cursor: pointer;
            font-size: 18px;
            opacity: 0.8;
        }
        #ai-chat-close:hover {
            opacity: 1;
        }
        #ai-chat-body {
            flex: 1;
            padding: 16px;
            overflow-y: auto;
            background: #f9fafb;
            display: flex;
            flex-direction: column;
            gap: 12px;
        }
        .ai-chat-msg {
            max-width: 85%;
            padding: 10px 14px;
            border-radius: 8px;
            font-size: 14px;
            line-height: 1.5;
            word-wrap: break-word;
        }
        .ai-chat-msg a {
            color: #2563eb;
            text-decoration: underline;
        }
        .ai-chat-msg-image {
            padding: 4px;
            background: transparent;
            border: none;
            max-width: 70%;
        }
        .ai-chat-msg-image img {
            display: block;
            max-width: 100%;
            max-height: 220px;
            border-radius: 8px;
            cursor: pointer;
            object-fit: cover;
        }
        .ai-chat-msg-image.ai-chat-msg-pending img {
            opacity: 0.55;
        }
        .ai-chat-msg-user {
            background: #2563eb;
            color: #fff;
            align-self: flex-end;
            border-bottom-right-radius: 2px;
        }
        .ai-chat-msg-bot {
            background: #fff;
            color: #111827;
            align-self: flex-start;
            border-bottom-left-radius: 2px;
            border: 1px solid #e5e7eb;
        }
        #ai-chat-footer {
            padding: 12px;
            background: #fff;
            border-top: 1px solid #e5e7eb;
            display: flex;
            gap: 8px;
        }
        #ai-chat-input {
            flex: 1;
            min-width: 0;
            padding: 8px 12px;
            border: 1px solid #d1d5db;
            border-radius: 20px;
            outline: none;
            /* 16px 可避免 iOS Safari 聚焦时自动放大整个页面 */
            font-size: 16px;
            transition: border-color 0.2s;
        }
        #ai-chat-input:focus {
            border-color: #2563eb;
        }
        #ai-chat-image-btn {
            background: #f3f4f6;
            color: #4b5563;
            border: none;
            width: 36px;
            height: 36px;
            border-radius: 50%;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 16px;
            flex-shrink: 0;
            transition: background 0.2s, color 0.2s;
        }
        #ai-chat-image-btn:hover {
            background: #e5e7eb;
            color: #2563eb;
        }
        #ai-chat-send {
            background: #2563eb;
            color: #fff;
            border: none;
            width: 36px;
            height: 36px;
            border-radius: 50%;
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            transition: background 0.2s;
        }
        #ai-chat-send:hover {
            background: #1d4ed8;
        }
        #ai-chat-send:disabled {
            background: #9ca3af;
            cursor: not-allowed;
        }
        .typing-indicator {
            display: inline-flex;
            gap: 4px;
        }
        .typing-indicator span {
            width: 6px;
            height: 6px;
            background: #9ca3af;
            border-radius: 50%;
            animation: typing 1.4s infinite ease-in-out;
        }
        .typing-indicator span:nth-child(1) { animation-delay: 0s; }
        .typing-indicator span:nth-child(2) { animation-delay: 0.2s; }
        .typing-indicator span:nth-child(3) { animation-delay: 0.4s; }
        @keyframes typing {
            0%, 100% { transform: translateY(0); }
            50% { transform: translateY(-4px); }
        }
        #ai-chat-notification {
            display: none;
            align-items: center;
            gap: 8px;
            position: absolute;
            bottom: 72px;
            max-width: 360px;
            background: #fff;
            color: #111827;
            padding: 10px 32px 10px 14px;
            border-radius: 12px;
            box-shadow: 0 6px 18px rgba(0,0,0,0.18);
            font-size: 14px;
            line-height: 1.5;
            cursor: pointer;
            border: 1px solid #e5e7eb;
            white-space: nowrap;
            animation: ai-chat-notify-in 0.25s ease;
        }
        #ai-chat-notification.ai-chat-notification-show {
            display: flex;
        }
        #ai-chat-notification .ai-chat-notification-title {
            flex: none;
            font-size: 12px;
            color: #2563eb;
            font-weight: 600;
        }
        #ai-chat-notification .ai-chat-notification-text {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        #ai-chat-notification-close {
            position: absolute;
            top: 6px;
            right: 8px;
            font-size: 12px;
            color: #9ca3af;
            cursor: pointer;
            line-height: 1;
        }
        #ai-chat-notification-close:hover {
            color: #4b5563;
        }
        #ai-chat-notification::after {
            content: '';
            position: absolute;
            bottom: var(--ai-chat-arrow-bottom, -7px);
            top: var(--ai-chat-arrow-top, auto);
            left: var(--ai-chat-arrow-left, auto);
            right: var(--ai-chat-arrow-right, 24px);
            width: 14px;
            height: 14px;
            background: #fff;
            border-right: 1px solid #e5e7eb;
            border-bottom: 1px solid #e5e7eb;
            transform: rotate(45deg);
        }
        #ai-chat-badge {
            display: none;
            position: absolute;
            top: -4px;
            right: -4px;
            min-width: 18px;
            height: 18px;
            padding: 0 5px;
            border-radius: 9px;
            background: #ef4444;
            color: #fff;
            font-size: 11px;
            font-weight: 600;
            line-height: 18px;
            text-align: center;
            box-shadow: 0 0 0 2px #fff;
        }
        @keyframes ai-chat-notify-in {
            from { opacity: 0; transform: translateY(8px); }
            to { opacity: 1; transform: translateY(0); }
        }
        @media (max-width: 768px) {
            /* 手机端：全屏覆盖，体验类似原生 App。!important 用于覆盖
               JS 按角落定位写入的内联 top/bottom/left/right/max-height。 */
            #ai-chat-window {
                position: fixed !important;
                top: 0 !important;
                left: 0 !important;
                right: 0 !important;
                bottom: 0 !important;
                width: 100vw !important;
                height: 100vh !important;
                height: 100dvh !important;
                max-height: none !important;
                border-radius: 0 !important;
                border: none !important;
                animation: ai-chat-win-slide-up 0.28s ease;
            }
            #ai-chat-header {
                padding-top: max(16px, env(safe-area-inset-top));
            }
            #ai-chat-footer {
                padding-bottom: max(12px, env(safe-area-inset-bottom));
            }
        }
        @keyframes ai-chat-win-slide-up {
            from { opacity: 0.4; transform: translateY(100%); }
            to { opacity: 1; transform: translateY(0); }
        }
    `;
    document.head.appendChild(style);

    // HTML Structure
    widgetContainer.innerHTML = `
        <div id="ai-chat-window">
            <div id="ai-chat-header">
                <div><i class="fas fa-robot" style="margin-right:8px;"></i>在线客服</div>
                <div id="ai-chat-close"><i class="fas fa-times"></i></div>
            </div>
            <div id="ai-chat-body">
                <div class="ai-chat-msg ai-chat-msg-bot">你好！请问有什么可以帮您？</div>
            </div>
            <div id="ai-chat-footer">
                <button id="ai-chat-image-btn" title="发送图片"><i class="fas fa-image"></i></button>
                <input type="file" id="ai-chat-file" accept="image/jpeg,image/png,image/gif,image/webp" style="display:none;" />
                <input type="text" id="ai-chat-input" placeholder="输入您的问题..." />
                <button id="ai-chat-send"><i class="fas fa-paper-plane"></i></button>
            </div>
        </div>
        <div id="ai-chat-notification">
            <div id="ai-chat-notification-close"><i class="fas fa-times"></i></div>
            <div class="ai-chat-notification-title">客服回复</div>
            <div class="ai-chat-notification-text"></div>
        </div>
        <div id="ai-chat-btn">
            <i class="fas fa-comment-dots"></i>
            <span id="ai-chat-badge">0</span>
        </div>
    `;
    document.body.appendChild(widgetContainer);

    // Apply display position config (corner + offsets) to container and window
    function applyWidgetPosition() {
        var isTop = position.indexOf('top') === 0;
        var isLeft = position.indexOf('left') !== -1;
        widgetContainer.style.top = isTop ? (offsetY + 'px') : 'auto';
        widgetContainer.style.bottom = isTop ? 'auto' : (offsetY + 'px');
        widgetContainer.style.left = isLeft ? (offsetX + 'px') : 'auto';
        widgetContainer.style.right = isLeft ? 'auto' : (offsetX + 'px');

        var winEl = document.getElementById('ai-chat-window');
        if (winEl) {
            winEl.style.top = isTop ? '80px' : 'auto';
            winEl.style.bottom = isTop ? 'auto' : '80px';
            winEl.style.left = isLeft ? '0' : 'auto';
            winEl.style.right = isLeft ? 'auto' : '0';
            // Cap the window height so it never overflows the viewport edge
            // (the 80px button gap + the configured offset + a small margin).
            winEl.style.maxHeight = 'calc(100vh - ' + (offsetY + 96) + 'px)';
        }

        var noteEl = document.getElementById('ai-chat-notification');
        if (noteEl) {
            noteEl.style.top = isTop ? '72px' : 'auto';
            noteEl.style.bottom = isTop ? 'auto' : '72px';
            noteEl.style.left = isLeft ? '0' : 'auto';
            noteEl.style.right = isLeft ? 'auto' : '0';
            // Point the little arrow toward the button on the correct corner.
            noteEl.style.setProperty('--ai-chat-arrow-top', isTop ? '-7px' : 'auto');
            noteEl.style.setProperty('--ai-chat-arrow-bottom', isTop ? 'auto' : '-7px');
            noteEl.style.setProperty('--ai-chat-arrow-left', isLeft ? '24px' : 'auto');
            noteEl.style.setProperty('--ai-chat-arrow-right', isLeft ? 'auto' : '24px');
        }
    }
    applyWidgetPosition();

    // API endpoints
    var chatApi = apiUrl || (window.location.origin + '/api/web_chat');
    var chatApiUrl = new URL(chatApi, window.location.href);
    var historyApi = new URL(chatApiUrl.pathname.replace(/\/$/, '') + '/history', chatApiUrl.origin).toString();
    var initSessionApi = new URL(chatApiUrl.pathname.replace(/\/$/, '') + '/session/init', chatApiUrl.origin).toString();
    var configApi = new URL(chatApiUrl.pathname.replace(/\/$/, '') + '/config', chatApiUrl.origin).toString();
    var uploadApi = new URL(chatApiUrl.pathname.replace(/\/$/, '') + '/upload', chatApiUrl.origin).toString();
    chatApi = chatApiUrl.toString();

    // Sync display position config from backend (configured in admin panel)
    fetch(configApi, { method: 'GET' })
        .then(function(res) { return res.json(); })
        .then(function(data) {
            if (data && data.code === 200 && data.data) {
                if (data.data.position) position = data.data.position;
                var x = parseInt(data.data.offset_x, 10);
                var y = parseInt(data.data.offset_y, 10);
                if (!isNaN(x)) offsetX = x;
                if (!isNaN(y)) offsetY = y;
                applyWidgetPosition();
            }
        })
        .catch(function() {});

    // Elements
    var btn = document.getElementById('ai-chat-btn');
    var win = document.getElementById('ai-chat-window');
    var closeBtn = document.getElementById('ai-chat-close');
    var body = document.getElementById('ai-chat-body');
    var input = document.getElementById('ai-chat-input');
    var sendBtn = document.getElementById('ai-chat-send');
    var imageBtn = document.getElementById('ai-chat-image-btn');
    var fileInput = document.getElementById('ai-chat-file');
    var notification = document.getElementById('ai-chat-notification');
    var notificationText = notification.querySelector('.ai-chat-notification-text');
    var notificationClose = document.getElementById('ai-chat-notification-close');
    var badge = document.getElementById('ai-chat-badge');

    // Whether the chat window is currently expanded/visible.
    var isWidgetOpen = false;
    // Count of admin/bot replies received while the window was collapsed.
    var unreadCount = 0;

    function isMobileView() {
        try {
            return window.matchMedia('(max-width: 768px)').matches;
        } catch (e) {
            return window.innerWidth <= 768;
        }
    }

    // Background page scroll lock (mobile full-screen mode), so opening chat does
    // not shift or rescale the underlying page.
    var scrollLocked = false;
    var prevHtmlOverflow = '';
    var prevBodyOverflow = '';
    function lockBodyScroll() {
        if (scrollLocked) return;
        prevHtmlOverflow = document.documentElement.style.overflow;
        prevBodyOverflow = document.body.style.overflow;
        document.documentElement.style.overflow = 'hidden';
        document.body.style.overflow = 'hidden';
        scrollLocked = true;
    }
    function unlockBodyScroll() {
        if (!scrollLocked) return;
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.overflow = prevBodyOverflow;
        scrollLocked = false;
    }

    function scrollToBottom() {
        body.scrollTop = body.scrollHeight;
    }

    function hideNotification() {
        notification.classList.remove('ai-chat-notification-show');
    }

    function clearUnread() {
        unreadCount = 0;
        badge.style.display = 'none';
        badge.textContent = '0';
        hideNotification();
    }

    // Show a preview bubble (and badge) near the collapsed icon for a new reply.
    function showNotification(text) {
        if (isWidgetOpen) return;
        notificationText.textContent = text || '[收到一条新消息]';
        notification.classList.add('ai-chat-notification-show');
        unreadCount += 1;
        badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        badge.style.display = 'block';
    }

    function openWidget() {
        win.style.display = 'flex';
        btn.style.display = 'none';
        isWidgetOpen = true;
        clearUnread();
        if (isMobileView()) {
            // 移动端全屏：锁住背景滚动，且不自动弹出键盘（避免遮挡/抖动）
            lockBodyScroll();
        } else {
            input.focus();
        }
        // Messages may have arrived while collapsed; jump to the latest one.
        scrollToBottom();
        // Run once more after layout settles (window was display:none until now).
        setTimeout(scrollToBottom, 50);
    }

    function closeWidget() {
        win.style.display = 'none';
        btn.style.display = 'flex';
        isWidgetOpen = false;
        unlockBodyScroll();
    }

    // Toggle window
    btn.addEventListener('click', openWidget);
    closeBtn.addEventListener('click', closeWidget);

    notification.addEventListener('click', openWidget);
    notificationClose.addEventListener('click', function(e) {
        // Dismiss the preview without opening the window.
        e.stopPropagation();
        hideNotification();
    });

    var welcomeShown = false;
    var lastMessageId = 0;
    var renderedMessageIds = {};
    var pendingUserMessages = [];
    // Becomes true once the first history load finishes, so that we only raise
    // notifications for replies that arrive afterwards (via polling).
    var historyInitialized = false;

    function stripHtml(value) {
        if (!value) return '';
        var tmp = document.createElement('div');
        tmp.innerHTML = value;
        return (tmp.textContent || tmp.innerText || '').trim();
    }

    // Media URLs from the backend are root-relative (e.g. /media/...). Resolve
    // them against the backend origin (not the host page's origin), so images
    // load correctly even when the widget is embedded on another domain.
    function resolveMediaUrl(u) {
        if (!u) return '';
        if (/^https?:\/\//i.test(u) || u.indexOf('blob:') === 0 || u.indexOf('data:') === 0) {
            return u;
        }
        try {
            return new URL(u, chatApiUrl.origin).toString();
        } catch (e) {
            return u;
        }
    }

    function toMessageId(value) {
        var id = Number(value);
        return Number.isFinite(id) && id > 0 ? id : 0;
    }

    function hasRenderedMessage(id) {
        return !!renderedMessageIds[String(id)];
    }

    function markRenderedMessage(id) {
        var normalized = toMessageId(id);
        if (!normalized) return;
        renderedMessageIds[String(normalized)] = true;
        if (normalized > lastMessageId) {
            lastMessageId = normalized;
        }
    }

    function appendMessage(text, isUser, isHtml, meta) {
        if (typeof isHtml === 'undefined') isHtml = false;
        if (typeof meta === 'undefined') meta = {};
        var msgDiv = document.createElement('div');
        msgDiv.className = 'ai-chat-msg ' + (isUser ? 'ai-chat-msg-user' : 'ai-chat-msg-bot');
        if (meta.pending) {
            msgDiv.className += ' ai-chat-msg-pending';
        }
        if (meta.messageId) {
            msgDiv.setAttribute('data-message-id', String(meta.messageId));
        }
        if (isHtml) {
            msgDiv.innerHTML = text;
        } else {
            msgDiv.textContent = text;
        }
        body.appendChild(msgDiv);
        body.scrollTop = body.scrollHeight;
        return msgDiv;
    }

    function appendImage(src, isUser, meta) {
        if (typeof meta === 'undefined') meta = {};
        var msgDiv = document.createElement('div');
        msgDiv.className = 'ai-chat-msg ai-chat-msg-image ' +
            (isUser ? 'ai-chat-msg-user' : 'ai-chat-msg-bot');
        if (meta.pending) {
            msgDiv.className += ' ai-chat-msg-pending';
        }
        if (meta.messageId) {
            msgDiv.setAttribute('data-message-id', String(meta.messageId));
        }
        var img = document.createElement('img');
        img.src = src;
        img.alt = '图片';
        img.addEventListener('click', function() {
            if (img.src) window.open(img.src, '_blank');
        });
        img.addEventListener('load', function() {
            body.scrollTop = body.scrollHeight;
        });
        msgDiv.appendChild(img);
        body.appendChild(msgDiv);
        body.scrollTop = body.scrollHeight;
        return msgDiv;
    }

    function bindPendingUserMessage(content, messageId) {
        var normalizedId = toMessageId(messageId);
        if (!normalizedId || !content) return false;
        for (var i = 0; i < pendingUserMessages.length; i++) {
            var pending = pendingUserMessages[i];
            if (pending && pending.content === content) {
                pending.element.setAttribute('data-message-id', String(normalizedId));
                pending.element.classList.remove('ai-chat-msg-pending');
                pendingUserMessages.splice(i, 1);
                markRenderedMessage(normalizedId);
                return true;
            }
        }
        return false;
    }

    function discardPendingUserMessage(content) {
        if (!content) return;
        for (var i = 0; i < pendingUserMessages.length; i++) {
            var pending = pendingUserMessages[i];
            if (pending && pending.content === content) {
                if (pending.element && pending.element.parentNode) {
                    pending.element.parentNode.removeChild(pending.element);
                }
                pendingUserMessages.splice(i, 1);
                return;
            }
        }
    }

    function renderStoredMessage(item) {
        if (!item) return;
        var isImage = item.msg_type === 'image' && item.media_url;
        if (!isImage && !item.content) return;
        var messageId = toMessageId(item.id);
        if (messageId && hasRenderedMessage(messageId)) {
            return;
        }
        var isUser = item.role === 'user';

        if (isImage) {
            appendImage(resolveMediaUrl(item.media_url), isUser, { messageId: messageId });
            markRenderedMessage(messageId);
            if (historyInitialized && !isUser && !isWidgetOpen) {
                showNotification(item.content ? stripHtml(item.content) : '[图片]');
            }
            return;
        }

        if (isUser && bindPendingUserMessage(item.content, messageId)) {
            return;
        }
        var text = item.content;
        if (!isUser) {
            text = formatReplyText(text);
        }
        appendMessage(text, isUser, !isUser, { messageId: messageId });
        markRenderedMessage(messageId);

        // A brand-new admin/bot reply arrived after the initial load. If the
        // window is collapsed, surface a preview bubble on the icon.
        if (historyInitialized && !isUser && !isWidgetOpen) {
            showNotification(stripHtml(item.content));
        }
    }

    function formatReplyText(reply) {
        if (!reply) return '';
        reply = reply.replace(/<a\s+href='([^']+)'[^>]*>([^<]+)<\/a>/g, '<a href="$1" target="_blank">$2</a>');
        var urlRegex = /(https?:\/\/[^\s]+)/g;
        if (!reply.includes('<a ')) {
            reply = reply.replace(urlRegex, function(url) {
                return '<a href="' + url + '" target="_blank">' + url + '</a>';
            });
        }
        return reply;
    }

    function loadHistory(isInitial) {
        var url = historyApi + '?session_id=' + encodeURIComponent(sessionId);
        if (!isInitial && lastMessageId > 0) {
            url += '&after_id=' + encodeURIComponent(String(lastMessageId));
        }
        return fetch(url, { method: 'GET' })
            .then(function(res) { return res.json(); })
            .then(function(data) {
                if (data.code !== 200 || !data.data || !Array.isArray(data.data.messages)) {
                    return [];
                }
                var msgs = data.data.messages;
                if (isInitial) {
                    body.innerHTML = '';
                    lastMessageId = 0;
                    renderedMessageIds = {};
                    pendingUserMessages = [];
                    if (msgs.length === 0) {
                        appendMessage('你好！我是智能客服助手，请问有什么可以帮您？', false);
                        welcomeShown = true;
                        return [];
                    }
                }
                for (var i = 0; i < msgs.length; i++) {
                    renderStoredMessage(msgs[i]);
                }
                return msgs;
            })
            .catch(function() {
                if (isInitial && !welcomeShown) {
                    body.innerHTML = '';
                    appendMessage('你好！我是智能客服助手，请问有什么可以帮您？', false);
                    welcomeShown = true;
                }
                return [];
            });
    }

    function showTyping() {
        var msgDiv = document.createElement('div');
        msgDiv.className = 'ai-chat-msg ai-chat-msg-bot ai-chat-typing';
        msgDiv.innerHTML = '<div class="typing-indicator"><span></span><span></span><span></span></div>';
        msgDiv.id = 'ai-chat-typing-indicator';
        body.appendChild(msgDiv);
        body.scrollTop = body.scrollHeight;
    }

    function removeTyping() {
        var indicator = document.getElementById('ai-chat-typing-indicator');
        if (indicator) {
            indicator.remove();
        }
    }

    function sendMessage() {
        var text = input.value.trim();
        if (!text) return;

        input.value = '';
        var userMsgEl = appendMessage(text, true, false, { pending: true });
        pendingUserMessages.push({ content: text, element: userMsgEl });
        sendBtn.disabled = true;
        showTyping();

        fetch(chatApi, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ 
                message: text,
                session_id: sessionId
            })
        })
        .then(function(res) { return res.json(); })
        .then(function(data) {
            removeTyping();
            sendBtn.disabled = false;
            if (data.code === 200 && data.data) {
                bindPendingUserMessage(text, data.data.user_message_id);
                if (data.data.reply) {
                    var reply = formatReplyText(data.data.reply);
                    var replyMessageId = toMessageId(data.data.reply_message_id);
                    if (!replyMessageId || !hasRenderedMessage(replyMessageId)) {
                        appendMessage(reply, false, true, { messageId: replyMessageId });
                    }
                    markRenderedMessage(replyMessageId);
                }
                // AI 无法回复时不展示自动回复气泡，等待人工客服通过轮询返回
                loadHistory(false);
            } else {
                discardPendingUserMessage(text);
                appendMessage('抱歉，服务暂时不可用，请稍后再试。', false);
            }
        })
        .catch(function(err) {
            removeTyping();
            sendBtn.disabled = false;
            discardPendingUserMessage(text);
            appendMessage('网络错误，请稍后再试。', false);
        });
    }

    function uploadImage(file) {
        if (!file) return;
        var allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
        if (file.type && allowed.indexOf(file.type) === -1) {
            appendMessage('仅支持 jpg / png / gif / webp 图片', false);
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            appendMessage('图片过大，请上传 5MB 以内的图片', false);
            return;
        }

        var previewUrl = URL.createObjectURL(file);
        var el = appendImage(previewUrl, true, { pending: true });

        var fd = new FormData();
        fd.append('file', file);
        fd.append('session_id', sessionId);

        fetch(uploadApi, { method: 'POST', body: fd })
            .then(function(res) { return res.json(); })
            .then(function(data) {
                if (data.code === 200 && data.data) {
                    var id = toMessageId(data.data.message_id);
                    if (id && hasRenderedMessage(id)) {
                        // 轮询已抢先渲染该图片，移除本地预览避免重复
                        if (el.parentNode) el.parentNode.removeChild(el);
                    } else {
                        if (data.data.media_url) {
                            var img = el.querySelector('img');
                            if (img) img.src = resolveMediaUrl(data.data.media_url);
                        }
                        el.classList.remove('ai-chat-msg-pending');
                        if (id) {
                            el.setAttribute('data-message-id', String(id));
                            markRenderedMessage(id);
                        }
                    }
                } else {
                    if (el.parentNode) el.parentNode.removeChild(el);
                    appendMessage((data && data.msg) ? data.msg : '图片发送失败，请重试', false);
                }
            })
            .catch(function() {
                if (el.parentNode) el.parentNode.removeChild(el);
                appendMessage('网络错误，图片发送失败', false);
            });
    }

    sendBtn.addEventListener('click', sendMessage);
    input.addEventListener('keypress', function(e) {
        if (e.key === 'Enter') {
            sendMessage();
        }
    });
    imageBtn.addEventListener('click', function() {
        fileInput.click();
    });
    fileInput.addEventListener('change', function() {
        if (fileInput.files && fileInput.files[0]) {
            uploadImage(fileInput.files[0]);
        }
        fileInput.value = '';
    });

    function initSession() {
        return fetch(initSessionApi, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ session_id: sessionId })
        }).catch(function() {});
    }

    initSession().then(function() {
        return loadHistory(true);
    }).then(function() {
        historyInitialized = true;
        setInterval(function() {
            loadHistory(false);
        }, 3000);
    });

})();
