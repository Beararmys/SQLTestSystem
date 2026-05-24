let currentQuestion = null;
let startTime = null;
let questionId = null;
let lastSubmittedAnswer = ''; // 上次提交的答案（SQL语句或选项）
let isAnswerCorrect = false; // 当前答案是否正确
let currentComponent = null; // 当前题型组件
let questionType = 'code'; // 当前题目类型
let isFirstSubmit = true; // 是否是第一次提交
let prefetchTriggered = false; // 是否已触发预加载（每题只触发一次）
let prefetchPromise = null;   // 预加载 Promise，供跳转时等待

// ========== 下一轮推荐预加载 ==========

/**
 * 在后台异步预加载下一轮推荐数据（含 AI 决策链），缓存到 sessionStorage
 * 调用时机：用户首次提交答案时（无论对错），此时用户还在答题页，利用这段时间提前生成
 * @param {string} student_id
 * @param {number} currentQid - 当前正在作答的题目ID，下一轮必须排除
 * @returns {Promise<void>} 可供外部 await 等待完成
 */
async function prefetchNextRecommendations(student_id, currentQid) {
    // 每道题只预加载一次，避免重复请求
    if (prefetchTriggered) return prefetchPromise;
    prefetchTriggered = true;

    console.log('[预加载] 开始后台预加载下一轮推荐，排除题目ID:', currentQid);

    prefetchPromise = (async () => { try {
        // 构建推荐请求 URL，排除当前题目
        const savedChapter = localStorage.getItem('selectedChapter') || '';
        const params = [`exclude_ids=${currentQid}`];
        if (savedChapter) params.push(`chapter=${encodeURIComponent(savedChapter)}`);
        const url = `/api/recommend/recommendations/${student_id}?${params.join('&')}`;

        const response = await fetch(url);
        const result = await response.json();

        if (!result.success || !result.data || result.data.length === 0) {
            console.warn('[预加载] 推荐API返回异常，放弃预加载');
            return;
        }

        const questions = result.data;
        console.log('[预加载] 推荐API返回题目数:', questions.length);

        // 检查全局推理链开关（复用 sessionStorage 缓存的值，避免重复请求）
        let chainEnabled = true;
        try {
            const swRes = await fetch('/api/students/settings/dox-chain-enabled');
            const swData = await swRes.json();
            chainEnabled = swData.enabled !== false;
        } catch (e) { /* 默认开启 */ }

        if (!chainEnabled) {
            // 推理链关闭：直接标记并缓存
            questions.forEach(q => {
                if (q.recommendation_reason) {
                    q.recommendation_reason.decision_chain = '__CHAIN_DISABLED__';
                    q.recommendation_reason.decision_chain_ready = true;
                }
            });
        } else {
            // 并发生成所有决策链（带 10 秒整体超时）
            const aiConfig = Storage.getAIConfig();
            const generateOne = async (question) => {
                try {
                    const reason = question.recommendation_reason;
                    if (!reason) return;

                    const decisionData = DecisionChainGenerator.buildDecisionDataFromReason(reason, question);
                    const doxLevel = reason.dox_level || 'medium';
                    const chain = await DecisionChainGenerator.generateDecisionChain(decisionData, doxLevel, student_id);
                    reason.decision_chain = chain;
                    reason.decision_chain_ready = true;
                    console.log(`[预加载] 题目 ${question.id} 决策链生成完成`);
                } catch (e) {
                    console.warn(`[预加载] 题目 ${question.id} 决策链生成失败:`, e.message);
                    if (question.recommendation_reason) {
                        question.recommendation_reason.decision_chain_ready = true;
                    }
                }
            };

            await Promise.race([
                Promise.allSettled(questions.map(generateOne)),
                new Promise(resolve => setTimeout(resolve, 10000))
            ]);

            // 超时后对仍未完成的题目使用降级文本，确保缓存数据完整可用
            questions.forEach(q => {
                const r = q.recommendation_reason;
                if (r && !r.decision_chain_ready) {
                    const decisionData = DecisionChainGenerator.buildDecisionDataFromReason(r, q);
                    r.decision_chain = DecisionChainGenerator.generateFallbackExplanation(decisionData);
                    r.decision_chain_ready = true;
                }
            });
        }

        // 将预加载结果写入 sessionStorage
        const cacheData = {
            questions,
            chapter: savedChapter,
            excludedId: currentQid,
            timestamp: Date.now()
        };
        sessionStorage.setItem('prefetchedRecommendations', JSON.stringify(cacheData));
        console.log('[预加载] 数据已缓存到 sessionStorage');

    } catch (error) {
        console.error('[预加载] 预加载失败:', error.message);
        // 失败时清除可能的旧缓存，避免 recommend.html 使用过期数据
        sessionStorage.removeItem('prefetchedRecommendations');
    } })();

    return prefetchPromise;
}

// 🎉 庆祝消息库
const celebrationMessages = [
    "太棒了！继续保持！",
    "你真是个天才！",
    "完美答对！",
    "做得漂亮！",
    "你是最棒的！",
    "继续加油！",
    "真厉害！",
    "答对啦！真棒！",
    "太优秀了！",
    "你太聪明了！"
];

const celebrationIcons = ['🎉', '🎊', '🌟', '✨', '🎈', '🏆', '👏', '💯', '🔥', '⭐'];

// 💪 鼓励消息库
const encouragementMessages = [
    "别灰心！再试一次吧！",
    "失败是成功之母，继续加油！",
    "不要放弃，你可以的！",
    "每一次尝试都是进步！",
    "相信自己，你能做到！",
    "错误是最好的老师！",
    "再想想，你一定能找到答案！",
    "坚持下去，成功就在前方！",
    "加油！你离成功只差一步！",
    "不经历风雨，怎能见彩虹！"
];

const encouragementIcons = ['💪', '🌈', '⚡', '🚀', '💡', '🎯', '🔥', '✊', '🌟', '💫'];

// 💪 显示鼓励动画
function showEncouragement() {
    const overlay = document.getElementById('encouragementOverlay');
    const icon = document.getElementById('encouragementIcon');
    const message = document.getElementById('encouragementMessage');
    
    // 随机选择鼓励消息和图标
    const randomMessage = encouragementMessages[Math.floor(Math.random() * encouragementMessages.length)];
    const randomIcon = encouragementIcons[Math.floor(Math.random() * encouragementIcons.length)];
    
    message.textContent = randomMessage;
    icon.textContent = randomIcon;
    
    // 显示覆盖层
    overlay.style.display = 'flex';
    
    // 1.5秒后自动关闭
    setTimeout(() => {
        overlay.style.display = 'none';
    }, 1500);
}

// 🎨 显示庆祝动画
function showCelebration(stats = {}) {
    const overlay = document.getElementById('celebrationOverlay');
    const icon = document.getElementById('celebrationIcon');
    const message = document.getElementById('celebrationMessage');
    const progressBar = document.getElementById('progressBar');
    const statTime = document.getElementById('statTime');
    
    // 随机选择庆祝消息和图标
    const randomMessage = celebrationMessages[Math.floor(Math.random() * celebrationMessages.length)];
    const randomIcon = celebrationIcons[Math.floor(Math.random() * celebrationIcons.length)];
    
    message.textContent = randomMessage;
    icon.textContent = randomIcon;
    
    // 计算并显示作答时间（秒）
    if (stats.timeSpent !== undefined && stats.timeSpent !== null) {
        const seconds = Math.round(stats.timeSpent / 1000);
        statTime.textContent = seconds;
    } else {
        statTime.textContent = '--';
    }
    
    // 显示覆盖层
    overlay.style.display = 'flex';
    
    // 创建彩带效果
    createConfetti(overlay);
    
    // 创建表情符号雨
    createEmojiRain(overlay);
    
    // 进度条动画
    setTimeout(() => {
        progressBar.style.width = '100%';
    }, 100);
    
    // 3秒后跳转；若预加载尚未完成则额外等待（最多再等 8 秒），确保缓存写入后再跳转
    setTimeout(async () => {
        if (prefetchPromise) {
            try {
                await Promise.race([
                    prefetchPromise,
                    new Promise(resolve => setTimeout(resolve, 8000))
                ]);
            } catch (e) { /* 预加载失败不影响跳转 */ }
        }
        window.location.href = 'recommend.html';
    }, 3000);
}

// 🎊 创建彩带效果
function createConfetti(container) {
    const colors = ['#667eea', '#764ba2', '#f093fb', '#4facfe', '#43e97b', '#fa709a'];
    const confettiCount = 50;
    
    for (let i = 0; i < confettiCount; i++) {
        const confetti = document.createElement('div');
        confetti.className = 'confetti';
        confetti.style.left = Math.random() * 100 + '%';
        confetti.style.background = colors[Math.floor(Math.random() * colors.length)];
        confetti.style.animationDelay = Math.random() * 3 + 's';
        confetti.style.animationDuration = (Math.random() * 2 + 2) + 's';
        container.appendChild(confetti);
        
        // 5秒后移除
        setTimeout(() => confetti.remove(), 5000);
    }
}

// ✨ 创建表情符号雨
function createEmojiRain(container) {
    const emojis = ['🎉', '🎊', '⭐', '✨', '🌟', '💫', '🎈', '🎁'];
    const emojiCount = 20;
    
    for (let i = 0; i < emojiCount; i++) {
        const emoji = document.createElement('div');
        emoji.className = 'emoji-rain';
        emoji.textContent = emojis[Math.floor(Math.random() * emojis.length)];
        emoji.style.left = Math.random() * 100 + '%';
        emoji.style.animationDelay = Math.random() * 2 + 's';
        emoji.style.animationDuration = (Math.random() * 2 + 3) + 's';
        container.appendChild(emoji);
        
        // 8秒后移除
        setTimeout(() => emoji.remove(), 8000);
    }
}


document.addEventListener('DOMContentLoaded', () => {
    // 检查登录状态
    const user = Storage.getUser();
    if (!user) {
        window.location.href = 'login.html';
        return;
    }

    // 从URL获取题目ID
    const urlParams = new URLSearchParams(window.location.search);
    questionId = urlParams.get('id');

    if (!questionId) {
        alert('缺少题目ID参数');
        window.location.href = 'recommend.html';
        return;
    }

    // 加载题目
    loadQuestion(questionId);

    // 提交按钮事件
    document.getElementById('submitBtn').addEventListener('click', submitAnswer);

    // 下一题按钮事件
    document.getElementById('nextBtn').addEventListener('click', async () => {
        // 答错时手动点"下一题"，同样等待预加载完成（最多 8 秒），确保缓存可用
        if (prefetchPromise) {
            const btn = document.getElementById('nextBtn');
            btn.disabled = true;
            btn.textContent = '加载中...';
            try {
                await Promise.race([
                    prefetchPromise,
                    new Promise(resolve => setTimeout(resolve, 8000))
                ]);
            } catch (e) { /* 预加载失败不影响跳转 */ }
        }
        window.location.href = 'recommend.html';
    });

    // 监听选择题组件的变化事件
    document.addEventListener('multipleChoiceSelectionChange', (e) => {
        // console.log('收到multipleChoiceSelectionChange事件:', e.detail);
        updateSubmitButtonState();
    });
});

async function loadQuestion(id) {
    try {
        const result = await API.getQuestion(id);
        
        if (result.success) {
            currentQuestion = result.data;
            questionType = currentQuestion.question_type || 'code';
            startTime = Date.now(); // 使用时间戳而不是 ISO 字符串
            
            // 显示题目标题
            document.getElementById('questionTitle').textContent = currentQuestion.title;
            
            // 清空结果和重置状态
            document.getElementById('resultBox').style.display = 'none';
            document.getElementById('nextBtn').style.display = 'none';
            
            // 重置提交状态
            lastSubmittedAnswer = '';
            isAnswerCorrect = false;
            isFirstSubmit = true; // 重置为第一次提交
            prefetchTriggered = false; // 重置预加载标记
            prefetchPromise = null;   // 清空预加载 Promise
            
            // 清除题目上下文
            if (typeof aiChatAssistant !== 'undefined') {
                aiChatAssistant.clearQuestionContext();
            }
            
            // 根据题目类型加载不同的组件
            loadQuestionComponent();
            
            // 更新提交按钮状态
            updateSubmitButtonState();
        } else {
            alert('加载题目失败: ' + (result.message || '未知错误'));
            window.location.href = 'recommend.html';
        }
    } catch (error) {
        console.error('加载题目错误:', error);
        alert('加载题目失败，请重试');
    }
}

function loadQuestionComponent() {
    // 根据题目类型加载不同的组件
    if (questionType === 'multiple_choice') {
        loadMultipleChoiceComponent();
    } else {
        loadCodeQuestionComponent();
    }
}

function loadCodeQuestionComponent() {
    // 显示题目描述
    const descriptionElement = document.getElementById('questionDescription');
    if (descriptionElement) {
        descriptionElement.textContent = currentQuestion.description || '';
    }
    
    // 显示表结构和参考数据
    const schemaContainer = document.getElementById('tableSchema');
    const dataContainer = document.getElementById('referenceData');
    
    if (schemaContainer && dataContainer) {
        renderTableInfo(
            currentQuestion.table_schema || '',
            currentQuestion.reference_data || '',
            schemaContainer,
            dataContainer
        );
    }
    
    // 显示表结构区域
    const schemaBox1 = document.getElementById('schemaBox1');
    const schemaBox2 = document.getElementById('schemaBox2');
    if (schemaBox1) schemaBox1.style.display = 'block';
    if (schemaBox2) schemaBox2.style.display = 'block';
    
    // 隐藏选择题容器
    const mcContainer = document.getElementById('multipleChoiceContainer');
    if (mcContainer) {
        mcContainer.style.display = 'none';
    }
    
    // 显示SQL编辑器区域
    const sqlEditorSection = document.getElementById('sqlEditorSection');
    if (sqlEditorSection) {
        sqlEditorSection.style.display = 'block';
        
        // 确保SQL编辑器标题和输入框可见
        const sqlEditorTitle = sqlEditorSection.querySelector('h3');
        const sqlEditor = document.getElementById('sqlEditor');
        if (sqlEditorTitle) sqlEditorTitle.style.display = 'block';
        if (sqlEditor) sqlEditor.style.display = 'block';
        
        // 确保操作按钮可见
        const examActions = sqlEditorSection.querySelector('.exam-actions');
        if (examActions) examActions.style.display = 'block';
    }
    
    // 使用已有的SQL编辑器
    const sqlEditor = document.getElementById('sqlEditor');
    if (sqlEditor) {
        // 清空编辑器内容
        sqlEditor.value = '';
        // 确保事件监听器已绑定
        sqlEditor.addEventListener('input', updateSubmitButtonState);
    }
    
    // 存储组件引用
    currentComponent = {
        type: 'code',
        getAnswer: () => {
            const editor = document.getElementById('sqlEditor');
            return editor ? editor.value.trim() : '';
        },
        validate: () => {
            const sql = document.getElementById('sqlEditor')?.value.trim() || '';
            if (!sql) return { valid: false, message: '请输入SQL语句' };
            return { valid: true, data: sql };
        }
    };
}

function loadMultipleChoiceComponent() {
    // 获取选择题容器
    const mcContainer = document.getElementById('multipleChoiceContainer');
    
    if (!mcContainer) {
        console.error('找不到选择题容器');
        return;
    }
    
    // 显示选择题容器
    mcContainer.style.display = 'block';
    
    // 清空容器内容
    mcContainer.innerHTML = '';
    
    // 初始化选择题组件
    currentComponent = new MultipleChoiceComponent(currentQuestion);
    currentComponent.render('multipleChoiceContainer');
    
    // 显示右侧面板，但隐藏SQL编辑器相关元素
    const sqlEditorSection = document.getElementById('sqlEditorSection');
    if (sqlEditorSection) {
        sqlEditorSection.style.display = 'block'; // 确保显示
        
        // 隐藏SQL编辑器标题和输入框
        const sqlEditorTitle = sqlEditorSection.querySelector('h3');
        const sqlEditor = document.getElementById('sqlEditor');
        if (sqlEditorTitle) sqlEditorTitle.style.display = 'none';
        if (sqlEditor) sqlEditor.style.display = 'none';
        
        // 确保结果框和操作按钮可见
        const resultBox = document.getElementById('resultBox');
        const examActions = sqlEditorSection.querySelector('.exam-actions');
        if (resultBox) resultBox.style.display = 'none'; // 初始隐藏结果框
        if (examActions) examActions.style.display = 'block';
    }
    
    // 隐藏表结构区域（选择题不需要显示表结构）
    const schemaBox1 = document.getElementById('schemaBox1');
    const schemaBox2 = document.getElementById('schemaBox2');
    if (schemaBox1) schemaBox1.style.display = 'none';
    if (schemaBox2) schemaBox2.style.display = 'none';
}

async function submitAnswer() {
    const submitBtn = document.getElementById('submitBtn');
    const resultBox = document.getElementById('resultBox');
    const nextBtn = document.getElementById('nextBtn');

    if (!currentQuestion || !currentComponent) {
        alert('题目未加载完成');
        return;
    }

    // 检查是否已经回答正确
    if (isAnswerCorrect) {
        alert('答案已正确，无需再次提交');
        return;
    }

    // 验证答案
    const validation = currentComponent.validate();
    if (!validation.valid) {
        alert(validation.message);
        return;
    }

    const userAnswer = validation.data;

    // 检查是否为重复提交（仅在答案错误时检查）
    if (!isAnswerCorrect && lastSubmittedAnswer === userAnswer) {
        alert('请修改答案后再提交');
        return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = '提交中...';
    resultBox.style.display = 'none';

    try {
        const user = Storage.getUser();
        const requestData = {
            student_id: user.student_id,
            question_id: currentQuestion.id,
            start_time: new Date(startTime).toISOString() // 转换为 ISO 字符串
        };

        // 根据题目类型添加不同的参数
        if (questionType === 'multiple_choice') {
            requestData.selected_option = userAnswer;
        } else {
            requestData.sql_statement = userAnswer;
        }

        const result = await API.submitAnswer(requestData);

        if (result.success) {
            // 记录提交状态
            const wasFirstSubmit = isFirstSubmit; // 保存当前是否是第一次提交
            isFirstSubmit = false; // 标记已经提交过了
            lastSubmittedAnswer = userAnswer;
            isAnswerCorrect = result.data.is_correct;

            // 首次提交成功时立即在后台预加载下一轮推荐（无论对错），利用答题时间提前生成
            if (wasFirstSubmit) {
                const user = Storage.getUser();
                prefetchNextRecommendations(user.student_id, currentQuestion.id);
            }
            
            // 如果答案正确，显示庆祝动画
            if (result.data.is_correct) {
                // 清除题目上下文（答对了就不需要了）
                if (typeof aiChatAssistant !== 'undefined') {
                    aiChatAssistant.clearQuestionContext();
                }
                
                const timeSpent = Date.now() - startTime;
                showCelebration({ timeSpent });
                return;
            }
            
            // 答案错误，设置题目上下文供AI使用
            if (typeof aiChatAssistant !== 'undefined') {
                const questionContext = {
                    question_title: currentQuestion.title,
                    question_description: currentQuestion.description,
                    question_type: questionType,
                    student_answer: userAnswer,
                    error_analysis: result.data.error_analysis || '',
                    table_schema: currentQuestion.table_schema || '',
                    reference_data: currentQuestion.reference_data || ''
                };
                aiChatAssistant.setQuestionContext(questionContext);
                console.log('已设置题目上下文供AI使用');
            }
            
            // 答案错误，如果是第一次提交，显示鼓励动画
            if (wasFirstSubmit) {
                showEncouragement();
            }
            
            // 显示错误信息
            resultBox.style.display = 'block';
            
            // 根据题目类型显示不同的结果
            if (questionType === 'multiple_choice') {
                // 选择题结果显示
                resultBox.className = 'result-box error';
                const errorAnalysis = result.data.error_analysis || '';
                resultBox.innerHTML = `
                    <h4>✗ 答案错误</h4>
                    <p>您选择了选项 <strong>${userAnswer}</strong></p>
                    ${errorAnalysis ? `<p><strong>解析：</strong>${errorAnalysis}</p>` : ''}
                    <p>请重新选择答案</p>
                `;
                
                // 更新选择题组件显示
                if (currentComponent && currentComponent.showResult) {
                    currentComponent.showResult(false, errorAnalysis, userAnswer);
                }
                
                // 答案错误，启用提交按钮但需要检查修改
                submitBtn.disabled = false;
                submitBtn.textContent = '提交';
            } else {
                // 代码题结果显示
                resultBox.className = 'result-box error';
                const errorAnalysis = result.data.error_analysis || '';
                const executionResult = result.data.execution_result;
                
                resultBox.innerHTML = `
                    <h4>✗ 答案错误</h4>
                    ${errorAnalysis ? `<p><strong>错误分析：</strong><span>${escapeHtml(errorAnalysis)}</span></p>` : ''}
                    ${executionResult ? `
                        <p><strong>执行结果：</strong></p>
                        <pre>${JSON.stringify(executionResult, null, 2)}</pre>
                    ` : ''}
                `;
                
                // 答案错误，启用提交按钮但需要检查修改
                submitBtn.disabled = false;
                submitBtn.textContent = '提交';
            }

            nextBtn.style.display = 'inline-block';
            updateSubmitButtonState();
        } else {
            alert('提交失败: ' + (result.message || '未知错误'));
            submitBtn.disabled = false;
            submitBtn.textContent = '提交';
        }
    } catch (error) {
        console.error('提交答案错误:', error);
        alert('提交失败，请检查网络连接');
        submitBtn.disabled = false;
        submitBtn.textContent = '提交';
    }
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function updateSubmitButtonState() {
    console.log('updateSubmitButtonState called');
    const submitBtn = document.getElementById('submitBtn');
    console.log('submitBtn:', submitBtn);
    
    if (isAnswerCorrect) {
        console.log('答案已正确，禁用提交按钮');
        // 答案正确，禁用提交按钮
        submitBtn.disabled = true;
        submitBtn.textContent = '已答对';
        return;
    }
    
    if (!currentComponent) {
        console.log('当前组件未初始化，禁用提交按钮');
        submitBtn.disabled = true;
        submitBtn.textContent = '提交';
        return;
    }
    
    // 检查是否有答案
    let hasAnswer = false;
    let canSubmit = false;
    
    if (questionType === 'multiple_choice') {
        // 选择题：检查是否选择了选项
        if (currentComponent && currentComponent.getSelectedOption) {
            const selected = currentComponent.getSelectedOption();
            // console.log('选择题当前选中:', selected);
            hasAnswer = selected !== null;
            canSubmit = hasAnswer && !isAnswerCorrect;
        }
    } else {
        // 代码题：检查SQL编辑器内容
        const sqlEditor = document.getElementById('sqlEditor');
        if (sqlEditor) {
            const currentSql = sqlEditor.value.trim();
            hasAnswer = currentSql.length > 0;
            canSubmit = hasAnswer && (!lastSubmittedAnswer || currentSql !== lastSubmittedAnswer);
        }
    }
    
    // console.log(`hasAnswer: ${hasAnswer}, canSubmit: ${canSubmit}, lastSubmittedAnswer: ${lastSubmittedAnswer}, isAnswerCorrect: ${isAnswerCorrect}`);
    
    // 检查是否为重复提交
    if (lastSubmittedAnswer && !isAnswerCorrect) {
        // console.log('检查重复提交，上次提交:', lastSubmittedAnswer);
        // 如果有上次提交记录且答案未修改，禁用提交按钮
        if (questionType === 'multiple_choice') {
            const selected = currentComponent.getSelectedOption ? currentComponent.getSelectedOption() : null;
            if (selected === lastSubmittedAnswer) {
                console.log('答案未修改，禁用提交按钮');
                submitBtn.disabled = true;
                submitBtn.textContent = '请修改后提交';
                return;
            }
        } else {
            const sqlEditor = document.getElementById('sqlEditor');
            if (sqlEditor && sqlEditor.value.trim() === lastSubmittedAnswer) {
                submitBtn.disabled = true;
                submitBtn.textContent = '请修改后提交';
                return;
            }
        }
    }
    
    if (hasAnswer && canSubmit) {
        console.log('有答案且可提交，启用提交按钮');
        submitBtn.disabled = false;
        submitBtn.textContent = '提交';
    } else if (hasAnswer) {
        console.log('有答案但不可提交，禁用提交按钮');
        submitBtn.disabled = true;
        submitBtn.textContent = '已提交';
    } else {
        console.log('无答案，禁用提交按钮');
        submitBtn.disabled = true;
        submitBtn.textContent = '提交';
    }
}

// 监听SQL编辑器内容变化
document.addEventListener('DOMContentLoaded', () => {
    const sqlEditor = document.getElementById('sqlEditor');
    if (sqlEditor) {
        sqlEditor.addEventListener('input', updateSubmitButtonState);
    }
});

function logout() {
    if (confirm('确定要退出登录吗？')) {
        Storage.clearUser();
        window.location.href = 'login.html';
    }
}
