/**
 * task-ball.js — 学习任务悬浮球组件
 * 自包含（CSS 动态注入），一行 <script> 引入即可使用
 * 依赖：无外部依赖（可选复用 cute-toast.js）
 */
(function () {
    'use strict';

    // ── CSS 注入 ──────────────────────────────────────────────
    const STYLES = `
    /* ===== 任务悬浮球 ===== */
    #task-ball-root * { box-sizing: border-box; }

    /* 悬浮球按钮 */
    #task-ball-btn {
        position: fixed;
        left: 24px;
        bottom: 88px;
        width: 56px;
        height: 56px;
        border-radius: 50%;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        box-shadow: 0 4px 20px rgba(102,126,234,0.5);
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        z-index: 9998;
        border: none;
        outline: none;
        transition: transform 0.25s cubic-bezier(.34,1.56,.64,1), box-shadow 0.25s;
        animation: taskBallFloat 3s ease-in-out infinite;
        user-select: none;
    }
    #task-ball-btn:hover {
        transform: scale(1.12);
        box-shadow: 0 6px 28px rgba(102,126,234,0.7);
    }
    #task-ball-btn.has-unread {
        animation: taskBallFloat 3s ease-in-out infinite, taskBallPulse 1.8s ease-in-out infinite;
    }
    #task-ball-btn .ball-icon {
        font-size: 26px;
        line-height: 1;
        transition: transform 0.25s;
    }
    #task-ball-btn.panel-open .ball-icon {
        transform: rotate(20deg);
    }

    /* 未读数徽章 */
    #task-ball-badge {
        position: absolute;
        top: -4px;
        right: -4px;
        min-width: 20px;
        height: 20px;
        padding: 0 5px;
        background: #ff4757;
        color: #fff;
        font-size: 11px;
        font-weight: bold;
        border-radius: 10px;
        display: flex;
        align-items: center;
        justify-content: center;
        border: 2px solid #fff;
        animation: taskBadgePop 0.3s cubic-bezier(.34,1.56,.64,1);
        display: none;
    }

    /* 任务面板 */
    #task-ball-panel {
        position: fixed;
        left: 24px;
        bottom: 156px;
        width: 340px;
        max-height: 480px;
        background: #fff;
        border-radius: 16px;
        box-shadow: 0 8px 40px rgba(0,0,0,0.18);
        z-index: 9997;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        transform: scale(0.85) translateY(20px);
        transform-origin: bottom left;
        opacity: 0;
        pointer-events: none;
        transition: transform 0.25s cubic-bezier(.34,1.56,.64,1), opacity 0.2s;
    }
    #task-ball-panel.visible {
        transform: scale(1) translateY(0);
        opacity: 1;
        pointer-events: all;
    }
    .task-panel-header {
        padding: 16px 18px 12px;
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        color: #fff;
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
    }
    .task-panel-header .ph-icon { font-size: 18px; }
    .task-panel-header h4 {
        margin: 0;
        font-size: 15px;
        font-weight: 600;
        flex: 1;
    }
    .task-panel-count {
        font-size: 12px;
        background: rgba(255,255,255,0.25);
        padding: 2px 8px;
        border-radius: 10px;
    }
    .task-panel-body {
        flex: 1;
        overflow-y: auto;
        padding: 12px;
        scroll-behavior: smooth;
    }
    .task-panel-body::-webkit-scrollbar { width: 4px; }
    .task-panel-body::-webkit-scrollbar-thumb { background: #ddd; border-radius: 4px; }

    /* 任务卡片 */
    .task-card {
        background: #f7f8fc;
        border-radius: 10px;
        padding: 12px 14px;
        margin-bottom: 10px;
        border-left: 3px solid #667eea;
        transition: transform 0.15s, box-shadow 0.15s;
        cursor: pointer;
        animation: taskCardIn 0.3s ease;
    }
    .task-card:last-child { margin-bottom: 0; }
    .task-card:hover {
        transform: translateX(3px);
        box-shadow: 0 2px 12px rgba(102,126,234,0.15);
    }
    .task-card.unread { border-left-color: #ff4757; background: #fff5f6; }
    .task-card-title {
        font-size: 13px;
        font-weight: 600;
        color: #333;
        margin-bottom: 6px;
        display: flex;
        align-items: center;
        gap: 6px;
        user-select: none;
    }
    .task-card-title .unread-dot {
        width: 7px;
        height: 7px;
        background: #ff4757;
        border-radius: 50%;
        flex-shrink: 0;
        animation: taskBadgePop 0.3s ease;
    }
    .task-card-title .expand-arrow {
        margin-left: auto;
        font-size: 10px;
        color: #999;
        transition: transform 0.25s;
        flex-shrink: 0;
    }
    .task-card.expanded .expand-arrow {
        transform: rotate(180deg);
    }
    /* 内容预览（折叠态） */
    .task-card-preview {
        font-size: 12px;
        color: #888;
        line-height: 1.5;
        word-break: break-word;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 100%;
    }
    /* 完整内容（展开态） */
    .task-card-body {
        overflow: hidden;
        max-height: 0;
        transition: max-height 0.35s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.25s;
        opacity: 0;
    }
    .task-card.expanded .task-card-body {
        max-height: 1200px;
        opacity: 1;
    }
    .task-card-content {
        font-size: 12px;
        color: #555;
        line-height: 1.7;
        word-break: break-word;
        padding-top: 8px;
        border-top: 1px dashed #e0e0e0;
        margin-top: 6px;
    }
    .task-card-content img {
        max-width: 100%;
        border-radius: 6px;
        margin: 6px 0;
        display: block;
        box-shadow: 0 2px 8px rgba(0,0,0,0.12);
        cursor: zoom-in;
    }
    .task-card-time {
        font-size: 11px;
        color: #aaa;
        margin-top: 8px;
    }

    /* 附件下载列表 */
    .task-attach-list {
        margin-top: 8px;
        display: flex;
        flex-direction: column;
        gap: 5px;
    }
    .task-attach-item {
        display: flex;
        align-items: center;
        gap: 7px;
        padding: 7px 10px;
        background: #f0f4ff;
        border: 1px solid #d0d9f8;
        border-radius: 7px;
        text-decoration: none;
        color: #3a5bd9;
        font-size: 12px;
        font-weight: 500;
        transition: background 0.15s, border-color 0.15s;
        cursor: pointer;
        overflow: hidden;
    }
    .task-attach-item:hover {
        background: #dde6ff;
        border-color: #667eea;
    }
    .task-attach-item .ta-icon { font-size: 15px; flex-shrink: 0; }
    .task-attach-item .ta-name {
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .task-attach-item .ta-size { font-size: 10px; color: #888; flex-shrink: 0; }
    .task-attach-header {
        font-size: 11px;
        color: #888;
        margin-top: 8px;
        margin-bottom: 4px;
        display: flex;
        align-items: center;
        gap: 4px;
    }

    /* 图片灯箱 */
    #task-img-lightbox {
        position: fixed;
        inset: 0;
        background: rgba(0,0,0,0.82);
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: zoom-out;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.2s;
    }
    #task-img-lightbox.show {
        opacity: 1;
        pointer-events: all;
    }
    #task-img-lightbox img {
        max-width: 90vw;
        max-height: 88vh;
        border-radius: 8px;
        box-shadow: 0 8px 40px rgba(0,0,0,0.5);
        transform: scale(0.92);
        transition: transform 0.25s cubic-bezier(.34,1.26,.64,1);
    }
    #task-img-lightbox.show img {
        transform: scale(1);
    }
    .task-panel-empty {
        text-align: center;
        padding: 40px 20px;
        color: #bbb;
        font-size: 13px;
    }
    .task-panel-empty .empty-icon { font-size: 36px; display: block; margin-bottom: 10px; }

    /* 顶部横幅提醒 */
    #task-top-banner {
        position: fixed;
        top: 0;
        left: 50%;
        transform: translateX(-50%) translateY(-100%);
        background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
        color: #fff;
        padding: 12px 24px 12px 18px;
        border-radius: 0 0 14px 14px;
        box-shadow: 0 4px 20px rgba(102,126,234,0.45);
        z-index: 99999;
        display: flex;
        align-items: center;
        gap: 10px;
        max-width: 480px;
        width: calc(100% - 40px);
        transition: transform 0.4s cubic-bezier(.34,1.26,.64,1);
        cursor: pointer;
    }
    #task-top-banner.show {
        transform: translateX(-50%) translateY(0);
    }
    #task-top-banner .banner-icon { font-size: 20px; flex-shrink: 0; }
    #task-top-banner .banner-text { flex: 1; }
    #task-top-banner .banner-title {
        font-size: 13px;
        font-weight: 600;
        margin-bottom: 2px;
    }
    #task-top-banner .banner-sub {
        font-size: 11px;
        opacity: 0.85;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 300px;
    }
    #task-top-banner .banner-close {
        font-size: 16px;
        opacity: 0.7;
        cursor: pointer;
        flex-shrink: 0;
        padding: 2px 4px;
        border-radius: 4px;
        transition: opacity 0.15s, background 0.15s;
    }
    #task-top-banner .banner-close:hover { opacity: 1; background: rgba(255,255,255,0.2); }

    /* 关键帧动画 */
    @keyframes taskBallFloat {
        0%, 100% { transform: translateY(0); }
        50%       { transform: translateY(-6px); }
    }
    @keyframes taskBallPulse {
        0%, 100% { box-shadow: 0 4px 20px rgba(102,126,234,0.5), 0 0 0 0 rgba(102,126,234,0.4); }
        50%       { box-shadow: 0 4px 20px rgba(102,126,234,0.5), 0 0 0 10px rgba(102,126,234,0); }
    }
    @keyframes taskBadgePop {
        0%   { transform: scale(0); }
        70%  { transform: scale(1.3); }
        100% { transform: scale(1); }
    }
    @keyframes taskCardIn {
        from { opacity: 0; transform: translateY(-8px); }
        to   { opacity: 1; transform: translateY(0); }
    }

    /* 响应式 */
    @media (max-width: 480px) {
        #task-ball-panel { left: 12px; width: calc(100vw - 24px); bottom: 140px; }
        #task-ball-btn   { left: 16px; bottom: 76px; }
    }
    `;

    // ── 工具函数 ─────────────────────────────────────────────
    const READ_KEY = 'task_read_ids';

    function getReadIds() {
        try { return new Set(JSON.parse(localStorage.getItem(READ_KEY) || '[]')); }
        catch (e) { return new Set(); }
    }

    function saveReadIds(set) {
        localStorage.setItem(READ_KEY, JSON.stringify([...set]));
    }

    function markRead(id) {
        const s = getReadIds();
        s.add(id);
        saveReadIds(s);
    }

    function formatTime(str) {
        if (!str) return '';
        try {
            const d = new Date(str.replace(' ', 'T'));
            return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        } catch (e) { return str; }
    }

    // ── TaskBall 类 ───────────────────────────────────────────
    class TaskBall {
        constructor() {
            this.tasks = [];          // 当前激活任务列表
            this.panelOpen = false;
            this.bannerTimer = null;
            this.sse = null;

            this._injectStyles();
            this._buildDOM();
            this._loadInitial();
            this._connectSSE();
        }

        _injectStyles() {
            if (document.getElementById('task-ball-styles')) return;
            const style = document.createElement('style');
            style.id = 'task-ball-styles';
            style.textContent = STYLES;
            document.head.appendChild(style);
        }

        _buildDOM() {
            // 根容器（方便统一清理）
            const root = document.createElement('div');
            root.id = 'task-ball-root';

            // 悬浮球按钮
            const btn = document.createElement('button');
            btn.id = 'task-ball-btn';
            btn.title = '查看学习任务';
            btn.innerHTML = `<span class="ball-icon">📋</span>`;
            btn.addEventListener('click', () => this._togglePanel());

            // 未读徽章
            const badge = document.createElement('span');
            badge.id = 'task-ball-badge';
            btn.appendChild(badge);

            // 任务面板
            const panel = document.createElement('div');
            panel.id = 'task-ball-panel';
            panel.innerHTML = `
                <div class="task-panel-header">
                    <span class="ph-icon">📚</span>
                    <h4>本节课学习任务</h4>
                    <span class="task-panel-count" id="task-panel-count">0 项</span>
                </div>
                <div class="task-panel-body" id="task-panel-body">
                    <div class="task-panel-empty">
                        <span class="empty-icon">🎉</span>暂无学习任务
                    </div>
                </div>
            `;

            // 顶部横幅
            const banner = document.createElement('div');
            banner.id = 'task-top-banner';
            banner.innerHTML = `
                <span class="banner-icon">🔔</span>
                <div class="banner-text">
                    <div class="banner-title" id="banner-title">新任务发布</div>
                    <div class="banner-sub" id="banner-sub"></div>
                </div>
                <span class="banner-close" id="banner-close">✕</span>
            `;
            banner.addEventListener('click', (e) => {
                if (e.target.id !== 'banner-close') {
                    this._openPanel();
                }
            });
            document.getElementById('banner-close') || banner.querySelector('#banner-close')
                .addEventListener('click', (e) => { e.stopPropagation(); this._hideBanner(); });

            // 图片灯箱
            const lightbox = document.createElement('div');
            lightbox.id = 'task-img-lightbox';
            lightbox.innerHTML = `<img id="task-lightbox-img" src="" alt="">`;
            lightbox.addEventListener('click', () => this._closeLightbox());
            document.body.appendChild(lightbox);

            root.appendChild(banner);
            root.appendChild(btn);
            root.appendChild(panel);
            document.body.appendChild(root);

            this.$lightbox = lightbox;
            this.$lightboxImg = lightbox.querySelector('#task-lightbox-img');

            // 点击面板外关闭
            document.addEventListener('click', (e) => {
                if (this.panelOpen && !root.contains(e.target)) {
                    this._closePanel();
                }
            });

            this.$btn = btn;
            this.$badge = badge;
            this.$panel = panel;
            this.$body = panel.querySelector('#task-panel-body');
            this.$count = panel.querySelector('#task-panel-count');
            this.$banner = banner;
        }

        // ── 数据加载 ─────────────────────────────────────────
        _loadInitial() {
            fetch('/api/tasks/active')
                .then(r => r.json())
                .then(data => {
                    if (data.success) {
                        this.tasks = data.tasks || [];
                        this._renderPanel();
                        this._updateBadge();
                    }
                })
                .catch(() => {});
        }

        // ── SSE 订阅 ─────────────────────────────────────────
        _connectSSE() {
            if (this.sse) { this.sse.close(); }

            try {
                this.sse = new EventSource('/api/tasks/events');
            } catch (e) { return; }

            this.sse.onmessage = (e) => {
                try {
                    const msg = JSON.parse(e.data);
                    this._handleSSEMessage(msg);
                } catch (_) {}
            };

            this.sse.onerror = () => {
                // 断线后 5 秒重连
                setTimeout(() => this._connectSSE(), 5000);
            };
        }

        _handleSSEMessage(msg) {
            switch (msg.type) {
                case 'new_task':
                    if (msg.task && msg.task.is_active) {
                        // 插入到列表顶部（去重）
                        this.tasks = [msg.task, ...this.tasks.filter(t => t.id !== msg.task.id)];
                        this._renderPanel();
                        this._updateBadge();
                        this._showBanner(msg.task);
                    }
                    break;

                case 'task_updated':
                    if (msg.task) {
                        if (msg.task.is_active) {
                            const idx = this.tasks.findIndex(t => t.id === msg.task.id);
                            if (idx >= 0) {
                                this.tasks[idx] = msg.task;
                            } else {
                                this.tasks.unshift(msg.task);
                                this._showBanner(msg.task);
                            }
                        } else {
                            // 停用：从列表移除
                            this.tasks = this.tasks.filter(t => t.id !== msg.task.id);
                        }
                        this._renderPanel();
                        this._updateBadge();
                    }
                    break;

                case 'task_deleted':
                    if (msg.taskId) {
                        this.tasks = this.tasks.filter(t => t.id !== msg.taskId);
                        this._renderPanel();
                        this._updateBadge();
                    }
                    break;

                case 'heartbeat':
                case 'connected':
                default:
                    break;
            }
        }

        // ── 面板渲染 ─────────────────────────────────────────
        _renderPanel() {
            const readIds = getReadIds();
            this.$count.textContent = `${this.tasks.length} 项`;

            if (this.tasks.length === 0) {
                this.$body.innerHTML = `
                    <div class="task-panel-empty">
                        <span class="empty-icon">🎉</span>暂无学习任务
                    </div>`;
                return;
            }

            this.$body.innerHTML = this.tasks.map(task => {
                const isUnread = !readIds.has(task.id);
                // 预览文字：去除图片标记，取前40字
                const preview = String(task.content || '')
                    .replace(/!\[.*?\]\([^)]*\)/g, '[图片]')
                    .replace(/\n/g, ' ')
                    .trim();
                const previewShort = preview.length > 40 ? preview.slice(0, 40) + '…' : preview;

                return `
                <div class="task-card ${isUnread ? 'unread' : ''}" data-id="${task.id}">
                    <div class="task-card-title">
                        ${isUnread ? '<span class="unread-dot"></span>' : ''}
                        <span class="title-text">${this._escHtml(task.title)}</span>
                        <span class="expand-arrow">▼</span>
                    </div>
                    <div class="task-card-preview">${this._escHtml(previewShort)}</div>
                    <div class="task-card-body">
                        <div class="task-card-content">${this._renderContent(task.content)}</div>
                        ${this._renderAttachments(task.attachments)}
                        <div class="task-card-time">🕐 ${formatTime(task.created_at)}</div>
                    </div>
                </div>`;
            }).join('');

            // 点击任务卡片：标记已读 + 展开/折叠
            this.$body.querySelectorAll('.task-card').forEach(card => {
                card.addEventListener('click', (e) => {
                    // 图片点击不触发折叠
                    if (e.target.tagName === 'IMG') return;

                    const id = parseInt(card.dataset.id);
                    // 标记已读
                    markRead(id);
                    card.classList.remove('unread');
                    const dot = card.querySelector('.unread-dot');
                    if (dot) dot.remove();
                    this._updateBadge();

                    // 展开/折叠
                    const isExpanded = card.classList.contains('expanded');
                    // 折叠其他已展开的卡片
                    this.$body.querySelectorAll('.task-card.expanded').forEach(c => {
                        if (c !== card) c.classList.remove('expanded');
                    });
                    card.classList.toggle('expanded', !isExpanded);
                });

                // 图片点击放大（灯箱）
                card.querySelectorAll('.task-card-content img').forEach(img => {
                    img.addEventListener('click', (e) => {
                        e.stopPropagation();
                        this._openLightbox(img.src);
                    });
                });
            });
        }

        // ── 徽章 ─────────────────────────────────────────────
        _updateBadge() {
            const readIds = getReadIds();
            const unread = this.tasks.filter(t => !readIds.has(t.id)).length;

            if (unread > 0) {
                this.$badge.textContent = unread > 9 ? '9+' : unread;
                this.$badge.style.display = 'flex';
                this.$btn.classList.add('has-unread');
            } else {
                this.$badge.style.display = 'none';
                this.$btn.classList.remove('has-unread');
            }
        }

        // ── 面板开关 ─────────────────────────────────────────
        _togglePanel() {
            this.panelOpen ? this._closePanel() : this._openPanel();
        }

        _openPanel() {
            this.panelOpen = true;
            this.$panel.classList.add('visible');
            this.$btn.classList.add('panel-open');
            // 打开时把全部已显示任务标记为已读
            const readIds = getReadIds();
            this.tasks.forEach(t => readIds.add(t.id));
            saveReadIds(readIds);
            this._updateBadge();
            this._renderPanel();
        }

        _closePanel() {
            this.panelOpen = false;
            this.$panel.classList.remove('visible');
            this.$btn.classList.remove('panel-open');
        }

        // ── 横幅提醒 ─────────────────────────────────────────
        _showBanner(task) {
            const title = this.$banner.querySelector('#banner-title');
            const sub   = this.$banner.querySelector('#banner-sub');
            const close = this.$banner.querySelector('#banner-close');

            title.textContent = `📢 新任务：${task.title}`;
            sub.textContent   = task.content.replace(/!\[.*?\]\([^)]*\)/g, '[图片]').replace(/\n/g, ' ');

            // 移除旧的 close 监听，重新绑
            const newClose = close.cloneNode(true);
            close.parentNode.replaceChild(newClose, close);
            newClose.addEventListener('click', (e) => { e.stopPropagation(); this._hideBanner(); });

            this.$banner.classList.add('show');

            clearTimeout(this.bannerTimer);
            this.bannerTimer = setTimeout(() => this._hideBanner(), 5000);
        }

        _hideBanner() {
            this.$banner.classList.remove('show');
            clearTimeout(this.bannerTimer);
        }

        // ── 工具 ─────────────────────────────────────────────
        _openLightbox(src) {
            this.$lightboxImg.src = src;
            this.$lightbox.classList.add('show');
        }

        _closeLightbox() {
            this.$lightbox.classList.remove('show');
        }

        _escHtml(str) {
            return String(str || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        // 渲染内容：将 ![图片](url) 转换为 <img>，其余文本转义
        _renderContent(str) {
            if (!str) return '';
            // 按 ![图片](...) 切分，分别处理
            const parts = String(str).split(/(!\[.*?\]\([^)]*\))/g);
            return parts.map(part => {
                const imgMatch = part.match(/^!\[(.*?)\]\(([^)]*)\)$/);
                if (imgMatch) {
                    const alt = this._escHtml(imgMatch[1] || '图片');
                    const src = this._escHtml(imgMatch[2]);
                    return `<img src="${src}" alt="${alt}" loading="lazy">`;
                }
                // 普通文本：转义后保留换行
                return this._escHtml(part).replace(/\n/g, '<br>');
            }).join('');
        }

        // 渲染附件下载列表
        _renderAttachments(attachments) {
            if (!attachments || attachments.length === 0) return '';
            const items = attachments.map(a => {
                const icon = this._getFileIcon(a.mime_type || '', a.original_name || '');
                const rawName = a.original_name || '附件';
                const name = this._escHtml(rawName);
                const size = this._formatSize(a.file_size);
                const url = `/api/tasks/attachments/${a.id}/download`;
                return `<a class="task-attach-item" href="${url}" download="${name}" target="_blank">
                    <span class="ta-icon">${icon}</span>
                    <span class="ta-name">${name}</span>
                    ${size ? `<span class="ta-size">${size}</span>` : ''}
                </a>`;
            }).join('');
            return `<div class="task-attach-header">📎 任务附件（点击下载）</div>
                    <div class="task-attach-list">${items}</div>`;
        }

        _getFileIcon(mime, name) {
            if (!mime && name) {
                const ext = (name.split('.').pop() || '').toLowerCase();
                const m = { pdf:'📄', doc:'📝', docx:'📝', xls:'📊', xlsx:'📊',
                             ppt:'📊', pptx:'📊', zip:'🗜️', rar:'🗜️', '7z':'🗜️',
                             txt:'📃', csv:'📊', mp4:'🎬', avi:'🎬', mp3:'🎵',
                             png:'🖼️', jpg:'🖼️', jpeg:'🖼️', gif:'🖼️' };
                return m[ext] || '📎';
            }
            if (mime.startsWith('image/')) return '🖼️';
            if (mime === 'application/pdf') return '📄';
            if (mime.includes('word') || mime.includes('document')) return '📝';
            if (mime.includes('excel') || mime.includes('spreadsheet')) return '📊';
            if (mime.includes('powerpoint') || mime.includes('presentation')) return '📊';
            if (mime.includes('zip') || mime.includes('rar') || mime.includes('compressed')) return '🗜️';
            if (mime.startsWith('video/')) return '🎬';
            if (mime.startsWith('audio/')) return '🎵';
            if (mime.startsWith('text/')) return '📃';
            return '📎';
        }

        _formatSize(bytes) {
            if (!bytes) return '';
            if (bytes < 1024) return bytes + 'B';
            if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB';
            return (bytes / 1024 / 1024).toFixed(1) + 'MB';
        }
    }

    // ── 自动初始化（仅限学生端，检测 localStorage 登录状态）───
    function autoInit() {
        // 检查是否已登录（任意 token/user 字段存在即可）
        const hasSession =
            localStorage.getItem('token') ||
            localStorage.getItem('user') ||
            localStorage.getItem('studentId') ||
            localStorage.getItem('student_id');

        if (!hasSession) return;  // 未登录不挂载

        // 避免重复初始化
        if (document.getElementById('task-ball-root')) return;

        window._taskBall = new TaskBall();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', autoInit);
    } else {
        autoInit();
    }
})();
