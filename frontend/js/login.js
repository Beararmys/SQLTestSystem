document.addEventListener('DOMContentLoaded', () => {
    const loginForm = document.getElementById('loginForm');
    const messageDiv = document.getElementById('message');
    const loginBtn = document.getElementById('loginBtn');
    const studentIdInput = document.getElementById('student_id');
    const passwordInput = document.getElementById('password');

    // 检查是否已登录
    const user = Storage.getUser();
    if (user) {
        // 显示加载动画后跳转
        showMessage('已登录，正在跳转...', 'success');
        setTimeout(() => {
            window.location.href = 'dashboard.html?chapter=5';
        }, 800);
        return;
    }

    // 输入框输入时清除错误提示
    studentIdInput.addEventListener('input', clearMessage);
    passwordInput.addEventListener('input', clearMessage);

    // 表单提交
    loginForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const student_id = studentIdInput.value.trim();
        const password = passwordInput.value;

        // 验证输入
        if (!student_id || !password) {
            showMessage('请输入学号和密码', 'error');
            shakeForm();
            return;
        }

        // 禁用按钮并显示加载状态
        setLoadingState(true);
        messageDiv.innerHTML = '';

        try {
            const result = await API.login(student_id, password);
            
            if (result.success) {
                Storage.setUser(result.data);
                showMessage('🎉 登录成功，正在跳转...', 'success');
                
                // 成功动画
                loginBtn.innerHTML = '<i class="fas fa-check-circle"></i><span>登录成功</span>';
                
                setTimeout(() => {
                    window.location.href = 'dashboard.html?chapter=5';
                }, 1200);
            } else {
                showMessage(result.message || '❌ 登录失败，请检查学号和密码', 'error');
                setLoadingState(false);
                shakeForm();
            }
        } catch (error) {
            console.error('Login error:', error);
            showMessage('🌐 网络错误，请检查服务器连接', 'error');
            setLoadingState(false);
            shakeForm();
        }
    });

    // 显示消息
    function showMessage(message, type) {
        messageDiv.className = type === 'error' ? 'error-message' : 'success-message';
        messageDiv.textContent = message;
        messageDiv.style.display = 'block';
        
        // 添加动画
        messageDiv.style.animation = 'none';
        setTimeout(() => {
            messageDiv.style.animation = 'shake 0.5s ease';
        }, 10);
    }

    // 清除消息
    function clearMessage() {
        if (messageDiv.textContent) {
            messageDiv.style.opacity = '0';
            setTimeout(() => {
                messageDiv.textContent = '';
                messageDiv.className = '';
                messageDiv.style.display = 'none';
                messageDiv.style.opacity = '1';
            }, 300);
        }
    }

    // 设置加载状态
    function setLoadingState(loading) {
        loginBtn.disabled = loading;
        
        if (loading) {
            loginBtn.innerHTML = '<span class="loading-spinner"></span><span>登录中...</span>';
        } else {
            loginBtn.innerHTML = '<i class="fas fa-sign-in-alt"></i><span>登录</span>';
        }
    }

    // 抖动表单
    function shakeForm() {
        const loginBox = document.querySelector('.login-box');
        loginBox.style.animation = 'none';
        setTimeout(() => {
            loginBox.style.animation = 'shake 0.5s ease';
        }, 10);
    }

    // 回车键快捷登录
    studentIdInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            passwordInput.focus();
        }
    });

    // 自动聚焦第一个输入框
    setTimeout(() => {
        studentIdInput.focus();
    }, 500);
});
