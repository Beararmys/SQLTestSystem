/**
 * 卡通可爱的弹窗提示系统
 * 用于替代系统的 alert、confirm
 */

class CuteToast {
    constructor() {
        this.container = null;
        this.toasts = [];
        this.init();
    }

    init() {
        // 创建容器
        if (!document.querySelector('.cute-toast-container')) {
            this.container = document.createElement('div');
            this.container.className = 'cute-toast-container';
            document.body.appendChild(this.container);
        } else {
            this.container = document.querySelector('.cute-toast-container');
        }
    }

    /**
     * 显示通知
     * @param {string} message - 消息内容
     * @param {string} type - 类型: success, error, warning, info
     * @param {number} duration - 持续时间(毫秒)，0表示不自动关闭
     */
    show(message, type = 'info', duration = 3000) {
        const toast = document.createElement('div');
        toast.className = `cute-toast ${type}`;
        
        // 图标映射
        const icons = {
            success: '✨',
            error: '😢',
            warning: '⚠️',
            info: '💡'
        };

        // 标题映射
        const titles = {
            success: '成功啦！',
            error: '哎呀！',
            warning: '注意！',
            info: '提示'
        };

        toast.innerHTML = `
            <div class="cute-toast-icon">${icons[type]}</div>
            <div class="cute-toast-content">
                <div class="cute-toast-title">${titles[type]}</div>
                <div class="cute-toast-message">${this.escapeHtml(message)}</div>
            </div>
            <button class="cute-toast-close" onclick="this.parentElement.remove()">×</button>
            ${duration > 0 ? '<div class="cute-toast-progress"></div>' : ''}
        `;

        this.container.appendChild(toast);
        this.toasts.push(toast);

        // 自动关闭
        if (duration > 0) {
            const progressBar = toast.querySelector('.cute-toast-progress');
            if (progressBar) {
                progressBar.style.width = '100%';
                progressBar.style.transition = `width ${duration}ms linear`;
                
                // 触发重绘
                setTimeout(() => {
                    progressBar.style.width = '0%';
                }, 10);
            }

            setTimeout(() => {
                this.hide(toast);
            }, duration);
        }

        return toast;
    }

    /**
     * 隐藏通知
     */
    hide(toast) {
        toast.classList.add('hiding');
        setTimeout(() => {
            if (toast.parentElement) {
                toast.remove();
            }
            const index = this.toasts.indexOf(toast);
            if (index > -1) {
                this.toasts.splice(index, 1);
            }
        }, 300);
    }

    /**
     * 成功提示
     */
    success(message, duration = 3000) {
        return this.show(message, 'success', duration);
    }

    /**
     * 错误提示
     */
    error(message, duration = 4000) {
        return this.show(message, 'error', duration);
    }

    /**
     * 警告提示
     */
    warning(message, duration = 3500) {
        return this.show(message, 'warning', duration);
    }

    /**
     * 信息提示
     */
    info(message, duration = 3000) {
        return this.show(message, 'info', duration);
    }

    /**
     * 确认对话框
     * @param {string} message - 消息内容
     * @param {string} title - 标题
     * @returns {Promise<boolean>} 用户选择
     */
    confirm(message, title = '确认操作') {
        return new Promise((resolve) => {
            const overlay = document.createElement('div');
            overlay.className = 'cute-confirm-overlay';
            
            overlay.innerHTML = `
                <div class="cute-confirm-box">
                    <div class="cute-confirm-icon">✨</div>
                    <div class="cute-confirm-title">${this.escapeHtml(title)}</div>
                    <div class="cute-confirm-message">${this.escapeHtml(message)}</div>
                    <div class="cute-confirm-buttons">
                        <button class="cute-confirm-btn cute-confirm-btn-secondary" data-action="cancel">取消</button>
                        <button class="cute-confirm-btn cute-confirm-btn-primary" data-action="confirm">确定</button>
                    </div>
                </div>
            `;

            document.body.appendChild(overlay);

            // 点击遮罩关闭
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) {
                    overlay.remove();
                    resolve(false);
                }
            });

            // 按钮点击
            overlay.querySelectorAll('.cute-confirm-btn').forEach(btn => {
                btn.addEventListener('click', () => {
                    const action = btn.dataset.action;
                    overlay.remove();
                    resolve(action === 'confirm');
                });
            });
        });
    }

    /**
     * HTML转义
     */
    escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text;
        return div.innerHTML;
    }

    /**
     * 清除所有通知
     */
    clearAll() {
        this.toasts.forEach(toast => this.hide(toast));
    }
}

// 创建全局实例
const cuteToast = new CuteToast();

// 替换原生 alert（仅在 sql-practice 页面使用）
if (window.location.pathname.includes('sql-practice.html')) {
    window.originalAlert = window.alert;
    window.alert = function(message) {
        // 判断消息类型
        const msg = String(message);
        if (msg.includes('✅') || msg.includes('成功')) {
            cuteToast.success(msg.replace(/[✅❌]/g, '').trim());
        } else if (msg.includes('❌') || msg.includes('失败') || msg.includes('错误')) {
            cuteToast.error(msg.replace(/[✅❌]/g, '').trim());
        } else if (msg.includes('⚠️') || msg.includes('注意') || msg.includes('警告')) {
            cuteToast.warning(msg.replace(/[⚠️]/g, '').trim());
        } else {
            cuteToast.info(msg);
        }
    };

    window.confirm = function(message) {
        return cuteToast.confirm(message);
    };
}

// 导出全局使用
window.cuteToast = cuteToast;
