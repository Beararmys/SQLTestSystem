// AI聊天助手模块
class AIChatAssistant {
    constructor() {
        this.currentUser = null;
        this.conversationId = null;
        this.isChatOpen = false;
        this.isDragging = false;
        this.dragOffset = { x: 0, y: 0 };
        this.unreadCount = 0;
        this.isInitialized = false;
        
        // 题目上下文信息（用于答题错误时提供额外信息）
        this.questionContext = null;
        
        // 初始化配置
        this.config = {
            position: { x: 30, y: 100 }, // 默认位置（右下角）
            size: { width: 400, height: 500 },
            minHeight: 300,
            minWidth: 320,
            maxHeight: 700,
            maxWidth: 500
        };

        // 配置marked渲染器
        this.configureMarked();
    }

    // 初始化AI聊天助手
    async init() {
        if (this.isInitialized) {
            console.log('AI聊天助手已初始化，跳过');
            return;
        }
        
        console.log('开始初始化AI聊天助手');
        
        // 检查登录状态
        this.currentUser = Storage.getUser();
        console.log('当前用户:', this.currentUser);
        if (!this.currentUser) {
            console.warn('用户未登录，AI聊天助手不可用');
            return;
        }

        // 检查必要的全局对象
        console.log('检查全局对象: Storage=', typeof Storage, 'API=', typeof API);
        
        // 创建悬浮球和聊天框DOM元素
        console.log('创建悬浮球...');
        this.createFloatingButton();
        console.log('创建聊天框...');
        this.createChatModal();
        
        // 加载AI配置（非阻塞，不影响悬浮球显示）
        console.log('加载AI配置...');
        this.loadAIConfig();  // 不 await，后台加载
        
        // 绑定事件
        console.log('绑定事件...');
        this.bindEvents();
        
        this.isInitialized = true;
        console.log('AI聊天助手初始化完成，悬浮球ID:', this.floatingButton?.id);
        
        // 测试悬浮球可见性
        if (this.floatingButton) {
            console.log('悬浮球样式:', {
                display: this.floatingButton.style.display,
                visibility: this.floatingButton.style.visibility,
                opacity: this.floatingButton.style.opacity,
                position: this.floatingButton.style.position,
                zIndex: this.floatingButton.style.zIndex
            });
        }
    }

    // 创建悬浮球
    createFloatingButton() {
        const floatingBtn = document.createElement('div');
        floatingBtn.id = 'aiFloatingButton';
        floatingBtn.className = 'ai-floating-button';
        floatingBtn.innerHTML = `
            <div class="ai-icon">
                <img src="./static/ai-assistant-2x.png" alt="AI助手" style="width: 80%; height: 80%; object-fit: contain;">
            </div>
            <div class="unread-badge" id="aiUnreadBadge" style="display: none;">0</div>
        `;
        
        // 设置初始位置
        floatingBtn.style.right = `${this.config.position.x}px`;
        floatingBtn.style.bottom = `${this.config.position.y}px`;
        
        document.body.appendChild(floatingBtn);
        this.floatingButton = floatingBtn;
    }

    // 创建聊天框
    createChatModal() {
        const chatModal = document.createElement('div');
        chatModal.id = 'aiChatModal';
        chatModal.className = 'ai-chat-modal';
        chatModal.style.display = 'none';
            chatModal.innerHTML = `
            <div class="chat-header" id="aiChatHeader">
                <div class="header-left">
                    <img src="./static/ai-assistant-icon.png" alt="AI助手" style="width: 24px; height: 24px; object-fit: contain;">
                    <h3>学习助手</h3>
                    <span class="status-indicator" id="aiStatusIndicator">
                        <i class="fas fa-circle"></i> 在线
                    </span>
                </div>
                <div class="header-actions">
                    <button class="icon-btn" id="aiMinimizeBtn" title="最小化">
                        <i class="fas fa-window-minimize"></i>
                    </button>
                    <button class="icon-btn" id="aiCloseBtn" title="关闭">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            </div>
            
            <div class="chat-body" id="aiChatBody">
                <div class="welcome-message" id="aiWelcomeMessage">
                    <div class="message-bubble assistant">
                        <div class="message-content">
                            你好！我是你的学习助手，我可以帮助你解答SQL学习问题、编程疑惑和课程相关问题。
                            <br><br>
                            你可以问我：
                            <ul>
                                <li>SQL语法和查询问题</li>
                                <li>编程概念和逻辑</li>
                                <li>课程内容和学习建议</li>
                                <li>作答错误原因和分析</li>
                            </ul>
                            有什么我可以帮助你的吗？
                        </div>
                        <div class="message-time">${this.formatTime(new Date())}</div>
                    </div>
                </div>
                
                <div class="messages-container" id="aiMessagesContainer">
                    <!-- 消息将在这里动态添加 -->
                </div>
                
                <div class="typing-indicator" id="aiTypingIndicator" style="display: none;">
                    <div class="typing-dots">
                        <span></span>
                        <span></span>
                        <span></span>
                    </div>
                    <span>正在思考...</span>
                </div>
            </div>
            
            <div class="chat-footer">
                <div class="input-container">
                    <textarea 
                        id="aiMessageInput" 
                        placeholder="输入你的问题... (按Enter发送，Shift+Enter换行)"
                        rows="1"
                    ></textarea>
                    <button class="send-btn" id="aiSendBtn" disabled>
                        <i class="fas fa-paper-plane"></i>
                    </button>
                </div>
                <div class="input-actions">
                    <button class="action-btn" id="aiNewChatBtn" title="新对话">
                        <i class="fas fa-plus"></i> 新对话
                    </button>
                    <button class="action-btn" id="aiHistoryBtn" title="历史记录">
                        <i class="fas fa-history"></i> 历史
                    </button>
                    <div class="token-info" id="aiTokenInfo">
                        模型: <span id="aiModelName">DeepSeek</span>
                    </div>
                </div>
            </div>
        `;
        
        document.body.appendChild(chatModal);
        this.chatModal = chatModal;
    }

    // 加载AI配置
    async loadAIConfig() {
        try {
            const response = await API.request('/ai/settings');
            if (response.success) {
                this.config.model = response.data.model;
                this.config.temperature = response.data.temperature;
                this.config.maxTokens = response.data.max_tokens;
                
                // 更新UI显示
                const modelElement = document.getElementById('aiModelName');
                if (modelElement) {
                    modelElement.textContent = this.config.model || 'DeepSeek';
                }
            }
        } catch (error) {
            console.error('加载AI配置失败:', error);
        }
    }

    // 配置marked渲染器（适配 marked v11 API）
    configureMarked() {
        const self = this;

        // marked v11 使用 marked.use() 注册扩展，renderer 方法均接收 token 对象
        marked.use({
            breaks: true,
            gfm: true,
            renderer: {
                // token: { type, raw, text, lang, escaped }
                code(token) {
                    const code = token.text || '';
                    const lang = token.lang || 'plaintext';
                    const escapedCode = self.escapeHtml(code);
                    const safeCopy = code.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$/g, '\\$');
                    return `<div class="code-block">
                <div class="code-header">
                    <span class="code-language">${lang}</span>
                    <button class="copy-code-btn" onclick="navigator.clipboard.writeText(\`${safeCopy}\`)">
                        <i class="fas fa-copy"></i> 复制
                    </button>
                </div>
                <pre><code class="language-${lang}">${escapedCode}</code></pre>
            </div>`;
                },
                // token: { type, raw, text }
                codespan(token) {
                    const code = token.text || '';
                    return `<code class="inline-code">${self.escapeHtml(code)}</code>`;
                }
            }
        });
    }

    // 格式化消息内容（支持Markdown渲染）
    formatMessageContent(content, role = 'user') {
        if (role === 'assistant') {
            // 对AI回复使用Markdown渲染
            try {
                return marked.parse(content);
            } catch (error) {
                console.error('Markdown渲染失败:', error);
                // 失败时回退到简单格式化
                return this.simpleFormat(content);
            }
        } else {
            // 对用户消息使用简单格式化（仅换行和代码）
            return this.simpleFormat(content);
        }
    }

    // 简单格式化（保留原有逻辑）
    simpleFormat(content) {
        // 将换行符转换为<br>
        let formatted = content.replace(/\n/g, '<br>');
        
        // 简单检测代码块（以```开头和结尾）
        const codeBlockRegex = /```(\w*)\n([\s\S]*?)```/g;
        formatted = formatted.replace(codeBlockRegex, (match, lang, code) => {
            const language = lang || 'plaintext';
            return `<div class="code-block">
                <div class="code-header">
                    <span class="code-language">${language}</span>
                    <button class="copy-code-btn" onclick="navigator.clipboard.writeText(\`${code.replace(/`/g, '\\`')}\`)">
                        <i class="fas fa-copy"></i> 复制
                    </button>
                </div>
                <pre><code class="language-${language}">${this.escapeHtml(code)}</code></pre>
            </div>`;
        });
        
        // 行内代码
        formatted = formatted.replace(/`([^`]+)`/g, '<code class="inline-code">$1</code>');
        
        return formatted;
    }

    // 绑定事件
    bindEvents() {
        console.log('开始绑定事件，悬浮球元素:', this.floatingButton);
        
        if (!this.floatingButton) {
            console.error('悬浮球元素不存在，无法绑定事件');
            return;
        }
        
        // 悬浮球点击事件
        this.floatingButton.addEventListener('click', () => {
            console.log('悬浮球被点击');
            this.toggleChat();
        });
        
        // 悬浮球拖拽事件
        this.floatingButton.addEventListener('mousedown', (e) => this.startDrag(e));
        document.addEventListener('mousemove', (e) => this.drag(e));
        document.addEventListener('mouseup', () => this.stopDrag());
        
        // 聊天框事件
        const closeBtn = document.getElementById('aiCloseBtn');
        const minimizeBtn = document.getElementById('aiMinimizeBtn');
        const sendBtn = document.getElementById('aiSendBtn');
        const newChatBtn = document.getElementById('aiNewChatBtn');
        const historyBtn = document.getElementById('aiHistoryBtn');
        
        console.log('聊天框按钮元素:', { closeBtn, minimizeBtn, sendBtn, newChatBtn, historyBtn });
        
        closeBtn?.addEventListener('click', () => {
            console.log('关闭按钮被点击');
            this.closeChat();
        });
        minimizeBtn?.addEventListener('click', () => {
            console.log('最小化按钮被点击');
            this.minimizeChat();
        });
        sendBtn?.addEventListener('click', () => {
            console.log('发送按钮被点击');
            this.sendMessage();
        });
        newChatBtn?.addEventListener('click', () => {
            console.log('新对话按钮被点击');
            this.startNewChat();
        });
        historyBtn?.addEventListener('click', () => {
            console.log('历史记录按钮被点击');
            this.showHistory();
        });
        
        // 消息输入框事件
        const messageInput = document.getElementById('aiMessageInput');
        if (messageInput) {
            messageInput.addEventListener('input', () => this.adjustTextareaHeight(messageInput));
            messageInput.addEventListener('keydown', (e) => this.handleInputKeydown(e));
            messageInput.addEventListener('focus', () => this.clearUnreadCount());
        }
        
        // 聊天框拖拽事件（标题栏）
        const chatHeader = document.getElementById('aiChatHeader');
        if (chatHeader) {
            chatHeader.addEventListener('mousedown', (e) => this.startChatDrag(e));
        }
        
        console.log('事件绑定完成');
    }

    // 切换聊天框显示/隐藏
    toggleChat() {
        if (this.isChatOpen) {
            this.closeChat();
        } else {
            this.openChat();
        }
    }

    // 打开聊天框
    openChat() {
        if (!this.isInitialized) {
            this.init();
            return;
        }
        
        this.isChatOpen = true;
        
        // 🎨 移除关闭动画类（如果有）
        this.chatModal.classList.remove('closing');
        const overlay = document.querySelector('.ai-chat-overlay');
        if (overlay) overlay.classList.remove('closing');
        
        // 手机端：重置 transform，避免与媒体查询中的 transform:none 冲突
        if (window.innerWidth <= 768) {
            this.chatModal.style.transform = 'none';
            this.chatModal.style.left = '10px';
            this.chatModal.style.top = '10px';
        }

        // 显示聊天框（触发进入动画）
        this.chatModal.style.display = 'flex';
        this.floatingButton.classList.add('active');
        
        // 滚动到底部
        this.scrollToBottom();
        
        // 聚焦输入框
        setTimeout(() => {
            const input = document.getElementById('aiMessageInput');
            if (input) input.focus();
        }, 100);
        
        this.clearUnreadCount();
    }

    // 关闭聊天框
    closeChat() {
        this.isChatOpen = false;
        
        // 🎨 添加关闭动画
        this.chatModal.classList.add('closing');
        const overlay = document.querySelector('.ai-chat-overlay');
        if (overlay) overlay.classList.add('closing');
        
        // 等待动画完成后隐藏
        setTimeout(() => {
            this.chatModal.style.display = 'none';
            this.chatModal.classList.remove('closing');
            if (overlay) {
                overlay.classList.remove('closing');
            }
        }, 300); // 与 CSS 动画时长一致
        
        this.floatingButton.classList.remove('active');
    }

    // 最小化聊天框
    minimizeChat() {
        const chatBody = document.getElementById('aiChatBody');
        const typingIndicator = document.getElementById('aiTypingIndicator');
        
        if (chatBody.style.display === 'none') {
            chatBody.style.display = 'block';
            if (typingIndicator.style.display !== 'none') {
                typingIndicator.style.display = 'flex';
            }
        } else {
            chatBody.style.display = 'none';
            typingIndicator.style.display = 'none';
        }
    }

    // 开始新对话
    startNewChat() {
        if (!confirm('开始新的对话将清除当前对话内容，是否继续？')) {
            return;
        }
        
        this.conversationId = null;
        this.clearQuestionContext(); // 清除题目上下文
        this.clearMessages();
        this.addSystemMessage('已开始新对话，有什么我可以帮助你的吗？');
        
        // 重置未读计数
        this.unreadCount = 0;
        this.updateUnreadBadge();
    }

    // 显示历史记录
    async showHistory() {
        try {
            const response = await API.request(`/ai/conversations?student_id=${this.currentUser.student_id}`);
            if (response.success && response.data.length > 0) {
                this.showHistoryModal(response.data);
            } else {
                alert('暂无历史对话记录');
            }
        } catch (error) {
            console.error('获取历史记录失败:', error);
            alert('获取历史记录失败');
        }
    }

    // 显示历史记录模态框
    showHistoryModal(conversations) {
        // 创建历史记录模态框
        const historyModal = document.createElement('div');
        historyModal.className = 'ai-history-modal';
        historyModal.innerHTML = `
            <div class="history-header">
                <h3><i class="fas fa-history"></i> 对话历史</h3>
                <button class="close-btn" id="historyCloseBtn">
                    <i class="fas fa-times"></i>
                </button>
            </div>
            <div class="history-list">
                ${(conversations || []).map((conv, index) => `
                    <div class="history-item" data-conversation-id="${conv.conversation_id}">
                        <div class="item-header">
                            <span class="item-index">${index + 1}</span>
                            <span class="item-time">${this.formatDate(conv.last_activity)}</span>
                        </div>
                        <div class="item-preview">${conv.first_message || '无消息内容'}</div>
                        <div class="item-footer">
                            <span class="item-count">${conv.message_count} 条消息</span>
                            <button class="item-action load-btn">加载</button>
                        </div>
                    </div>
                `).join('')}
            </div>
        `;
        
        document.body.appendChild(historyModal);
        
        // 绑定事件
        document.getElementById('historyCloseBtn')?.addEventListener('click', () => {
            document.body.removeChild(historyModal);
        });
        
        // 绑定加载对话事件
        historyModal.querySelectorAll('.load-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const item = e.target.closest('.history-item');
                const conversationId = item.dataset.conversationId;
                this.loadConversation(conversationId);
                document.body.removeChild(historyModal);
            });
        });
    }

    // 加载对话
    async loadConversation(conversationId) {
        try {
            const response = await API.request(`/ai/conversations/${conversationId}?student_id=${this.currentUser.student_id}`);
            if (response.success) {
                this.conversationId = conversationId;
                this.clearMessages();
                
                // 添加历史消息
                response.data.messages.forEach(msg => {
                    this.addMessage(msg.role, msg.content);
                });
                
                this.scrollToBottom();
                this.openChat();
            }
        } catch (error) {
            console.error('加载对话失败:', error);
            alert('加载对话失败');
        }
    }

    // 设置题目上下文（答题错误时调用）
    setQuestionContext(questionInfo) {
        this.questionContext = questionInfo;
        console.log('设置题目上下文:', questionInfo);
    }

    // 清除题目上下文
    clearQuestionContext() {
        this.questionContext = null;
        console.log('清除题目上下文');
    }

    // 发送消息（流式接收）
    async sendMessage() {
        const input = document.getElementById('aiMessageInput');
        const message = input.value.trim();
        
        if (!message) return;
        
        // 添加用户消息
        this.addMessage('user', message);
        
        // 清空输入框
        input.value = '';
        this.adjustTextareaHeight(input);
        this.updateSendButton();
        
        // 显示正在输入指示器
        this.showTypingIndicator();
        
        // 创建一个占位的AI消息元素，用于流式更新
        const messagesContainer = document.getElementById('aiMessagesContainer');
        const messageElement = document.createElement('div');
        messageElement.className = 'message-bubble assistant streaming';
        const contentElement = document.createElement('div');
        contentElement.className = 'message-content';
        const avatarEl = document.createElement('div');
        avatarEl.className = 'message-avatar';
        avatarEl.innerHTML = '<img src="./static/ait_ai助手.png" alt="AI" style="width: 100%; height: 100%; object-fit: contain;">';
        const timeEl = document.createElement('div');
        timeEl.className = 'message-time';
        timeEl.textContent = this.formatTime(new Date());
        messageElement.appendChild(avatarEl);
        messageElement.appendChild(contentElement);
        messageElement.appendChild(timeEl);
        messagesContainer.appendChild(messageElement);
        
        let fullContent = '';
        
        try {
            // 构建请求体
            const requestBody = {
                student_id: this.currentUser.student_id,
                message: message,
                conversation_id: this.conversationId
            };
            
            // 如果有题目上下文，添加到请求中
            if (this.questionContext) {
                requestBody.question_context = this.questionContext;
                console.log('携带题目上下文发送消息:', this.questionContext);
            }
            
            // 使用 fetch API 进行流式请求
            const response = await fetch(`${API_BASE_URL}/ai/chat`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(requestBody)
            });
            
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            
            while (true) {
                const { done, value } = await reader.read();
                
                if (done) break;
                
                // 解码数据块
                const chunk = decoder.decode(value, { stream: true });
                const lines = chunk.split('\n');
                
                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        const data = line.slice(6);
                        
                        try {
                            const parsed = JSON.parse(data);
                            
                            if (parsed.type === 'conversation_id') {
                                // 保存对话ID
                                if (!this.conversationId) {
                                    this.conversationId = parsed.conversation_id;
                                }
                            } else if (parsed.type === 'content') {
                                // 追加内容
                                fullContent += parsed.content;
                                contentElement.innerHTML = this.formatMessageContent(fullContent, 'assistant');
                                this.scrollToBottom();
                            } else if (parsed.type === 'complete') {
                                // 更新token信息
                                this.updateTokenInfo(parsed.tokens_used);
                            } else if (parsed.type === 'done') {
                                // 流结束
                                console.log('AI回复完成');
                            } else if (parsed.type === 'error') {
                                // 错误处理
                                throw new Error(parsed.message);
                            }
                        } catch (e) {
                            if (e.message !== 'Unexpected end of JSON input') {
                                console.error('解析流数据错误:', e);
                            }
                        }
                    }
                }
            }
            
            // 移除streaming类
            messageElement.classList.remove('streaming');
            
            // 如果聊天框未打开，增加未读计数
            if (!this.isChatOpen) {
                this.unreadCount++;
                this.updateUnreadBadge();
            }
            
        } catch (error) {
            console.error('发送消息失败:', error);
            
            // 移除占位消息
            if (messageElement && messageElement.parentNode) {
                messageElement.parentNode.removeChild(messageElement);
            }
            
            this.addErrorMessage('发送消息失败: ' + error.message);
        } finally {
            // 隐藏正在输入指示器
            this.hideTypingIndicator();
            this.scrollToBottom();
        }
    }

    // 添加消息
    addMessage(role, content) {
        const messagesContainer = document.getElementById('aiMessagesContainer');
        const messageElement = document.createElement('div');
        
        messageElement.className = `message-bubble ${role}`;
        messageElement.innerHTML = `
            <div class="message-avatar">
                ${role === 'user' 
                    ? '<i class="fas fa-user"></i>' 
                    : '<img src="./static/ait_ai助手.png" alt="AI" style="width: 100%; height: 100%; object-fit: contain;">'}
            </div>
            <div class="message-content">
                ${this.formatMessageContent(content, role)}
            </div>
            <div class="message-time">${this.formatTime(new Date())}</div>
        `;
        
        messagesContainer.appendChild(messageElement);
        
        // 如果聊天框未打开，增加未读计数
        if (!this.isChatOpen && role === 'assistant') {
            this.unreadCount++;
            this.updateUnreadBadge();
        }
    }

    // 添加系统消息
    addSystemMessage(content) {
        const messagesContainer = document.getElementById('aiMessagesContainer');
        const messageElement = document.createElement('div');
        
        messageElement.className = 'message-bubble system';
        messageElement.innerHTML = `
            <div class="message-content">
                <i class="fas fa-info-circle"></i> ${content}
            </div>
        `;
        
        messagesContainer.appendChild(messageElement);
    }

    // 添加错误消息
    addErrorMessage(content) {
        const messagesContainer = document.getElementById('aiMessagesContainer');
        const messageElement = document.createElement('div');
        
        messageElement.className = 'message-bubble error';
        messageElement.innerHTML = `
            <div class="message-content">
                <i class="fas fa-exclamation-triangle"></i> ${content}
            </div>
        `;
        
        messagesContainer.appendChild(messageElement);
    }

    // 清空消息
    clearMessages() {
        const messagesContainer = document.getElementById('aiMessagesContainer');
        if (messagesContainer) {
            messagesContainer.innerHTML = '';
        }
    }


    // HTML转义
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    // 更新发送按钮状态
    updateSendButton() {
        const input = document.getElementById('aiMessageInput');
        const sendBtn = document.getElementById('aiSendBtn');
        if (input && sendBtn) {
            sendBtn.disabled = !input.value.trim();
        }
    }

    // 调整文本框高度
    adjustTextareaHeight(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
        this.updateSendButton();
    }

    // 处理输入框按键
    handleInputKeydown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            this.sendMessage();
        }
    }

    // 显示正在输入指示器
    showTypingIndicator() {
        const indicator = document.getElementById('aiTypingIndicator');
        if (indicator) {
            indicator.style.display = 'flex';
            this.scrollToBottom();
        }
    }

    // 隐藏正在输入指示器
    hideTypingIndicator() {
        const indicator = document.getElementById('aiTypingIndicator');
        if (indicator) {
            indicator.style.display = 'none';
        }
    }

    // 更新token信息
    updateTokenInfo(tokensUsed) {
        const tokenInfo = document.getElementById('aiTokenInfo');
        if (tokenInfo) {
            const existingInfo = tokenInfo.querySelector('.token-count');
            if (existingInfo) {
                existingInfo.textContent = `已用Token: ${tokensUsed}`;
            } else {
                const span = document.createElement('span');
                span.className = 'token-count';
                span.textContent = ` | 已用Token: ${tokensUsed}`;
                tokenInfo.appendChild(span);
            }
        }
    }

    // 更新未读徽章
    updateUnreadBadge() {
        const badge = document.getElementById('aiUnreadBadge');
        if (badge) {
            if (this.unreadCount > 0) {
                badge.textContent = this.unreadCount > 99 ? '99+' : this.unreadCount;
                badge.style.display = 'block';
            } else {
                badge.style.display = 'none';
            }
        }
    }

    // 清除未读计数
    clearUnreadCount() {
        this.unreadCount = 0;
        this.updateUnreadBadge();
    }

    // 滚动到底部
    scrollToBottom() {
        setTimeout(() => {
            const chatBody = document.getElementById('aiChatBody');
            if (chatBody) {
                chatBody.scrollTop = chatBody.scrollHeight;
            }
        }, 100);
    }

    // 格式化时间
    formatTime(date) {
        return date.toLocaleTimeString('zh-CN', { 
            hour: '2-digit', 
            minute: '2-digit' 
        });
    }

    // 格式化日期
    formatDate(dateString) {
        const date = new Date(dateString);
        const now = new Date();
        const diff = now - date;
        
        if (diff < 24 * 60 * 60 * 1000) {
            // 今天
            return date.toLocaleTimeString('zh-CN', { 
                hour: '2-digit', 
                minute: '2-digit' 
            });
        } else if (diff < 7 * 24 * 60 * 60 * 1000) {
            // 一周内
            const days = Math.floor(diff / (24 * 60 * 60 * 1000));
            return `${days}天前`;
        } else {
            // 更早
            return date.toLocaleDateString('zh-CN');
        }
    }

    // 悬浮球拖拽功能
    startDrag(e) {
        e.preventDefault();
        this.isDragging = true;
        
        const rect = this.floatingButton.getBoundingClientRect();
        this.dragOffset = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
        
        this.floatingButton.classList.add('dragging');
    }

    drag(e) {
        if (!this.isDragging) return;
        
        e.preventDefault();
        
        const x = e.clientX - this.dragOffset.x;
        const y = e.clientY - this.dragOffset.y;
        
        // 限制在可视区域内
        const maxX = window.innerWidth - this.floatingButton.offsetWidth;
        const maxY = window.innerHeight - this.floatingButton.offsetHeight;
        
        const clampedX = Math.max(0, Math.min(x, maxX));
        const clampedY = Math.max(0, Math.min(y, maxY));
        
        this.floatingButton.style.left = clampedX + 'px';
        this.floatingButton.style.right = 'auto';
        this.floatingButton.style.bottom = 'auto';
        this.floatingButton.style.top = clampedY + 'px';
    }

    stopDrag() {
        if (!this.isDragging) return;
        
        this.isDragging = false;
        this.floatingButton.classList.remove('dragging');
        
        // 保存位置
        const rect = this.floatingButton.getBoundingClientRect();
        this.config.position = {
            x: window.innerWidth - rect.right,
            y: window.innerHeight - rect.bottom
        };
    }

    // 聊天框拖拽功能
    startChatDrag(e) {
        if (e.target.closest('.icon-btn')) return;
        
        e.preventDefault();
        
        const modal = this.chatModal;
        const rect = modal.getBoundingClientRect();
        
        // 移除居中定位的transform，改用left/top定位
        modal.style.transform = 'none';
        modal.style.left = rect.left + 'px';
        modal.style.top = rect.top + 'px';
        
        this.isChatDragging = true;
        // 记录鼠标相对于对话框左上角的偏移量
        this.chatDragOffset = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
        
        modal.classList.add('dragging');
        
        const onMouseMove = (e) => {
            if (!this.isChatDragging) return;
            
            e.preventDefault();
            
            // 计算新位置（鼠标位置 - 偏移量）
            const x = e.clientX - this.chatDragOffset.x;
            const y = e.clientY - this.chatDragOffset.y;
            
            // 限制在可视区域内
            const maxX = window.innerWidth - modal.offsetWidth;
            const maxY = window.innerHeight - modal.offsetHeight;
            
            const clampedX = Math.max(0, Math.min(x, maxX));
            const clampedY = Math.max(0, Math.min(y, maxY));
            
            modal.style.left = clampedX + 'px';
            modal.style.top = clampedY + 'px';
        };
        
        const onMouseUp = () => {
            this.isChatDragging = false;
            modal.classList.remove('dragging');
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
        };
        
        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    }
}

// 创建全局实例
const aiChatAssistant = new AIChatAssistant();

// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM加载完成，开始初始化AI聊天助手');
    
    // 检查必要资源
    console.log('Font Awesome loaded:', !!document.querySelector('.fa-robot'));
    console.log('API object:', typeof API);
    console.log('Storage object:', typeof Storage);
    
    // 立即初始化
    aiChatAssistant.init();
});

// 暴露全局函数供HTML调用
function toggleAIChat() {
    aiChatAssistant.toggleChat();
}
