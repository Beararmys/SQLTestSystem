let pageEnterTime = null;
let questionAppearTime = null; // 题目出现在页面上的时间
let recommendedQuestions = [];
let currentChapter = null;
let doxChainEnabled = true; // 全局推理链开关缓存

document.addEventListener('DOMContentLoaded', () => {
    // 检查登录状态
    const user = Storage.getUser();
    if (!user) {
        window.location.href = 'login.html';
        return;
    }

    // 记录页面进入时间戳
    pageEnterTime = new Date().toISOString();

    // 先加载章节列表、学生DoX偏好和全局开关，然后加载推荐题目
    Promise.all([
        loadChapters(),
        loadStudentDoxPreference(user.student_id),
        loadDoxChainSwitch()
    ]).then(() => {
        loadChapterStats(user.student_id);
        loadRecommendations(user.student_id).catch(error => {
            console.error('加载推荐失败:', error);
        });
    });

    // 页面卸载时记录离开时间
    window.addEventListener('beforeunload', () => {
        recordPageLeave(user.student_id);
    });
    
    // 页面隐藏时也记录（处理切换标签页等情况）
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            recordPageLeave(user.student_id);
        }
    });
});

// 加载全局推理链开关
async function loadDoxChainSwitch() {
    try {
        const response = await fetch('/api/students/settings/dox-chain-enabled');
        const result = await response.json();
        doxChainEnabled = result.enabled !== false;
    } catch (e) {
        doxChainEnabled = true; // 网络错误默认开启
    }
}

// 加载章节列表
async function loadChapters() {
    try {
        const response = await fetch('/api/recommend/chapters');
        const result = await response.json();
        
        if (result.success && result.data && result.data.length > 0) {
            const chapterSelect = document.getElementById('chapterSelect');
            // 清空选项
            chapterSelect.innerHTML = '';
            
            // 默认添加一个"全部章节"选项
            const allOption = document.createElement('option');
            allOption.value = '';
            allOption.textContent = '全部章节';
            chapterSelect.appendChild(allOption);
            
            // 添加章节选项
            result.data.forEach(chapter => {
                const option = document.createElement('option');
                option.value = chapter;
                option.textContent = chapter;
                chapterSelect.appendChild(option);
            });
            
            // 尝试从localStorage恢复用户上次选择的章节
            const savedChapter = localStorage.getItem('selectedChapter');
            
            // 检查保存的章节是否在当前章节列表中
            if (savedChapter && (savedChapter === '' || result.data.includes(savedChapter))) {
                currentChapter = savedChapter === '' ? null : savedChapter;
                chapterSelect.value = savedChapter;
            } else {
                // 如果没有保存的章节或保存的章节不在列表中，默认选择第一个章节
                if (result.data.length > 0) {
                    currentChapter = result.data[0];
                    chapterSelect.value = currentChapter;
                }
            }
        } else {
            console.warn('获取章节列表失败或没有章节数据:', result);
            // 如果获取失败，显示一个默认选项
            const chapterSelect = document.getElementById('chapterSelect');
            chapterSelect.innerHTML = '<option value="">暂无章节数据</option>';
        }
    } catch (error) {
        console.error('加载章节列表错误:', error);
        const chapterSelect = document.getElementById('chapterSelect');
        chapterSelect.innerHTML = '<option value="">加载失败</option>';
    }
}

// 章节变化事件处理
function onChapterChange() {
    const chapterSelect = document.getElementById('chapterSelect');
    currentChapter = chapterSelect.value === '' ? null : chapterSelect.value;
    
    // 保存用户选择的章节到localStorage
    localStorage.setItem('selectedChapter', chapterSelect.value);
    
    const user = Storage.getUser();
    if (user) {
        loadChapterStats(user.student_id);
        loadRecommendations(user.student_id);
    }
}

// 加载当前章节统计（题库数量 + 已答题数量）
async function loadChapterStats(student_id) {
    const totalEl = document.getElementById('statTotal');
    const answeredEl = document.getElementById('statAnswered');
    if (!totalEl || !answeredEl) return;

    // 显示加载中
    totalEl.textContent = '…';
    answeredEl.textContent = '…';

    try {
        let url = `/api/recommend/chapter-stats/${encodeURIComponent(student_id)}`;
        if (currentChapter) {
            url += `?chapter=${encodeURIComponent(currentChapter)}`;
        }
        const response = await fetch(url);
        const result = await response.json();
        if (result.success && result.data) {
            totalEl.textContent = result.data.total;
            answeredEl.textContent = result.data.answered;
        } else {
            totalEl.textContent = '—';
            answeredEl.textContent = '—';
        }
    } catch (e) {
        console.error('加载章节统计失败:', e);
        totalEl.textContent = '—';
        answeredEl.textContent = '—';
    }
}

// 刷新推荐题目（排除当前显示的题目）
function refreshRecommendations() {
    const user = Storage.getUser();
    if (user) {
        // 手动刷新时清除预加载缓存，避免使用旧数据
        sessionStorage.removeItem('prefetchedRecommendations');
        // 收集当前页面正在展示的题目ID，刷新时排除它们
        const excludeIds = (recommendedQuestions || []).map(q => q.id).filter(Boolean);
        loadRecommendations(user.student_id, excludeIds);
    }
}

async function loadRecommendations(student_id, excludeIds = []) {
    try {
        // 尝试使用 exam.html 预加载的缓存数据（最多保留 5 分钟）
        const cached = sessionStorage.getItem('prefetchedRecommendations');
        if (cached && excludeIds.length === 0) {
            try {
                const cacheData = JSON.parse(cached);
                const cacheAge = Date.now() - (cacheData.timestamp || 0);
                const savedChapter = localStorage.getItem('selectedChapter') || '';
                const chapterMatch = cacheData.chapter === savedChapter;

                if (cacheAge < 5 * 60 * 1000 && chapterMatch && cacheData.questions?.length > 0) {
                    console.log('[缓存命中] 使用预加载数据，跳过等待，题目数:', cacheData.questions.length);
                    sessionStorage.removeItem('prefetchedRecommendations'); // 用完即删
                    recommendedQuestions = cacheData.questions;

                    // 检查是否有未完成的决策链（超时降级或失败），若有则在本地补全后再渲染
                    const incomplete = cacheData.questions.filter(q =>
                        q.recommendation_reason && !q.recommendation_reason.decision_chain_ready
                    );
                    if (incomplete.length > 0 && doxChainEnabled) {
                        console.log('[缓存命中] 发现', incomplete.length, '道题决策链未完成，继续补全...');
                        try {
                            await Promise.race([
                                Promise.allSettled(incomplete.map(q => generateDecisionChainForQuestion(q, student_id))),
                                new Promise(resolve => setTimeout(resolve, 8000))
                            ]);
                            // 超时后对仍未完成的填充降级文本
                            incomplete.forEach(q => {
                                const r = q.recommendation_reason;
                                if (r && !r.decision_chain_ready) {
                                    const dd = DecisionChainGenerator.buildDecisionDataFromReason(r, q);
                                    r.decision_chain = DecisionChainGenerator.generateFallbackExplanation(dd);
                                    r.decision_chain_ready = true;
                                }
                            });
                        } catch (e) {
                            console.warn('[缓存命中] 补全决策链异常:', e.message);
                        }
                    }

                    renderRecommendations(cacheData.questions);
                    questionAppearTime = new Date().toISOString();
                    return;
                }
            } catch (e) {
                console.warn('预加载缓存解析失败，重新加载:', e.message);
                sessionStorage.removeItem('prefetchedRecommendations');
            }
        }
        // Show loading animation
        showLoadingAnimation();

        // Build request URL, add chapter parameter if selected
        let url = `/api/recommend/recommendations/${student_id}`;
        const params = [];
        if (currentChapter) {
            params.push(`chapter=${encodeURIComponent(currentChapter)}`);
        }
        if (excludeIds && excludeIds.length > 0) {
            params.push(`exclude_ids=${excludeIds.join(',')}`);
        }
        if (params.length > 0) {
            url += '?' + params.join('&');
        }

        const response = await fetch(url);
        const result = await response.json();

        console.log('推荐API返回结果:', result);

        if (result.success && result.data) {
            console.log('推荐题目数据:', result.data);
            recommendedQuestions = result.data;

            // 全局推理链关闭时，跳过AI决策链生成，直接渲染
            if (!doxChainEnabled) {
                // 标记所有题目决策链为"已关闭"状态
                result.data.forEach(q => {
                    if (q.recommendation_reason) {
                        q.recommendation_reason.decision_chain = '__CHAIN_DISABLED__';
                        q.recommendation_reason.decision_chain_ready = true;
                    }
                });
                renderRecommendations(result.data);
                questionAppearTime = new Date().toISOString();
            } else {
                // 在AI推理链生成完成之前，保持加载动画显示
                // 后台轮询获取 AI 决策链（最多轮询 6 次，每次间隔 5s）
                // 设置超时：如果决策链生成超过10秒，仍然渲染题目
                try {
                    await Promise.race([
                        pollDecisionChains(student_id, result.data),
                        new Promise(resolve => setTimeout(resolve, 10000, 'timeout'))
                    ]);
                } catch (error) {
                    console.error('决策链生成错误:', error);
                }

                // AI决策链生成完成后（或超时后），渲染题目
                renderRecommendations(result.data);
                questionAppearTime = new Date().toISOString();
            }
        } else {
            console.warn('推荐API返回失败:', result);
            document.getElementById('recommendGrid').innerHTML =
                '<div class="empty-state"><div class="empty-icon">📭</div><h3>暂无推荐题目</h3><p>请尝试切换章节或稍后再试</p></div>';
        }
    } catch (error) {
        console.error('加载推荐题目错误:', error);
        document.getElementById('recommendGrid').innerHTML =
            '<div class="error-state"><div class="error-icon">😕</div><h3>加载失败</h3><p>网络连接出现问题，请刷新页面重试</p><button onclick="refreshRecommendations()" class="retry-btn"><i class="fas fa-redo"></i> 重新加载</button></div>';
    }
}

function showLoadingAnimation() {
    document.getElementById('recommendGrid').innerHTML = `
        <div class="loading-container">
            <div class="thinking-animation">
              
                <lottie-player src="./static/Browsing.json" background="transparent" speed="1" loop autoplay>
                        </lottie-player>
            </div>
            <div class="loading-text">
                <h3>AI 正在为你精心挑选题目...</h3>
                <div class="loading-dots">
                    <span></span>
                    <span></span>
                    <span></span>
                </div>
                <p class="loading-tip">根据你的学习情况量身定制</p>
            </div>
        </div>
    `;
}

function renderRecommendations(questions) {
    const grid = document.getElementById('recommendGrid');
    
    console.log('渲染推荐题目，数量:', questions ? questions.length : 0);
    console.log('题目详情:', questions);
    
    if (!questions || questions.length === 0) {
        grid.innerHTML = '<p>暂无推荐题目</p>';
        return;
    }

    grid.innerHTML = questions.map((question, index) => {
        console.log(`题目${index + 1}:`, question);
        
        // 生成推荐理由HTML
        const reasonHtml = generateReasonHTML(question);
        
        return `
        <div class="recommend-card" data-qid="${question.id}" onclick="selectQuestion(${question.id})">
            <h3>
                ${escapeHtml(question.title || '题目 ' + question.id)}
            </h3>

            <div class="meta">
                <span>难度: ${'★'.repeat(question.difficulty || 1)}</span> |
                <span>章节: ${escapeHtml(question.chapter || '未知')}</span> |
                <span>知识点: ${escapeHtml(question.knowledge_point || '未知')}</span>
            </div>
            ${reasonHtml}
        </div>
    `;
    }).join('');
}

// 生成推荐理由可视化组件
function generateReasonHTML(question) {
    if (!question.recommendation_reason) {
        return '';
    }
    
    const reason = question.recommendation_reason;

    // 判断 AI 决策链是否仍在加载中，或已被全局关闭
    const chainDisabled = reason.decision_chain === '__CHAIN_DISABLED__';
    const chainLoading = !chainDisabled && (!reason.decision_chain_ready || (reason.decision_chain && reason.decision_chain.includes('加载中')));
    let chainContent;
    if (chainDisabled) {
        chainContent = `<div class="decision-chain-disabled">
            <i class="fas fa-clock"></i>
            <span>AI决策链稍后开放</span>
        </div>`;
    } else if (chainLoading) {
        chainContent = `<div class="decision-chain-loading">
               <div class="dc-spinner"></div>
               <span>AI 决策链解释生成中...</span>
           </div>`;
    } else {
        chainContent = `<div class="decision-chain-content" data-qid="${question.id}">${(typeof marked !== 'undefined' ? marked.parse(reason.decision_chain || '') : escapeHtml(reason.decision_chain))}</div>`;
    }

    return `
        <div class="recommendation-reason">
            <div class="reason-header">
                <i class="fas fa-lightbulb"></i>
                <span class="reason-title">推荐理由</span>
            </div>
            
            <div class="decision-chain">
                <div class="decision-chain-header">
                    <i class="fas fa-route"></i>
                    <span>AI决策链解释</span>
                </div>
                ${chainContent}
            </div>
            
            <div class="reason-metrics">
                <div class="metric-item">
                    <div class="metric-label">
                        <i class="fas fa-bullseye"></i> 匹配度
                    </div>
                    <div class="metric-bar">
                        <div class="metric-fill" style="width: ${reason.match_score}%"></div>
                    </div>
                    <div class="metric-value">${reason.match_score}%</div>
                </div>
                <div class="metric-item">
                    <div class="metric-label">
                        <i class="fas fa-chart-line"></i> 预期正确率
                    </div>
                    <div class="metric-bar">
                        <div class="metric-fill accuracy" style="width: ${reason.expected_accuracy}%"></div>
                    </div>
                    <div class="metric-value">${reason.expected_accuracy}%</div>
                </div>
                <div class="metric-item">
                    <div class="metric-label">
                        <i class="fas fa-balance-scale"></i> 难度适配
                    </div>
                    <div class="metric-bar">
                        <div class="metric-fill difficulty" style="width: ${reason.difficulty_match}%"></div>
                    </div>
                    <div class="metric-value">${reason.difficulty_match}%</div>
                </div>
            </div>
            <div class="reason-footer">
                <span class="elo-info">
                    <i class="fas fa-user"></i> 你的能力: ${Math.round(reason.student_elo*100)/100 || 'N/A'} 
                    <i class="fas fa-tasks"></i> 题目难度: ${Math.round(reason.question_elo*100)/100 || 'N/A'}
                </span>
            </div>
        </div>
    `;
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function selectQuestion(questionId) {
    const user = Storage.getUser();
    
    // 记录选择行为（包含离开时间）
    const leaveTime = new Date().toISOString();
    recordRecommendation(user.student_id, questionId, leaveTime);
    
    // 跳转到答题页面
    window.location.href = `exam.html?id=${questionId}`;
}

function recordPageLeave(student_id) {
    if (!pageEnterTime) return;
    
    const leaveTime = new Date().toISOString();
    recordRecommendation(student_id, null, leaveTime);
}

function recordRecommendation(student_id, selected_question_id, leave_timestamp) {
    if (!pageEnterTime) return;
    
    const questionIds = recommendedQuestions.map(q => q.id);
    
    // 异步记录，不阻塞页面跳转
    API.recordRecommendation(
        student_id,
        questionIds,
        selected_question_id,
        pageEnterTime,
        leave_timestamp,
        questionAppearTime
    ).catch(err => {
        console.error('记录推荐行为失败:', err);
    });
}

function logout() {
    if (confirm('确定要退出登录吗？')) {
        Storage.clearUser();
        window.location.href = 'login.html';
    }
}

// ========== DoX参数设置相关函数(研究实验用) ==========

// 加载学生的DoX参数设置
async function loadStudentDoxPreference(student_id) {
    try {
        const response = await fetch(`/api/students/${student_id}`);
        const result = await response.json();
        
        if (result.success && result.data) {
            const data = result.data;
            
            // 为三个题目分别设置对应的DoX等级
            if (data.dox_q1) {
                const q1Radio = document.querySelector(`input[name="dox_q1"][value="${data.dox_q1}"]`);
                if (q1Radio) q1Radio.checked = true;
            }
            
            if (data.dox_q2) {
                const q2Radio = document.querySelector(`input[name="dox_q2"][value="${data.dox_q2}"]`);
                if (q2Radio) q2Radio.checked = true;
            }
            
            if (data.dox_q3) {
                const q3Radio = document.querySelector(`input[name="dox_q3"][value="${data.dox_q3}"]`);
                if (q3Radio) q3Radio.checked = true;
            }
            
            console.log('已加载学生DoX设置:', {
                q1: data.dox_q1,
                q2: data.dox_q2,
                q3: data.dox_q3
            });
        }
    } catch (error) {
        console.error('加载DoX参数失败:', error);
    }
}

// 打开DoX参数设置弹窗
function openDoxSettings() {
    document.getElementById('doxSettingsModal').style.display = 'block';
}

// 关闭DoX参数设置弹窗
function closeDoxSettings() {
    document.getElementById('doxSettingsModal').style.display = 'none';
}

// 保存DoX参数设置(研究实验控制)
async function saveDoxSettings() {
    const user = Storage.getUser();
    if (!user) {
        alert('未登录，请先登录');
        return;
    }
    
    // 获取三个题目的DoX设置
    const dox_q1 = document.querySelector('input[name="dox_q1"]:checked');
    const dox_q2 = document.querySelector('input[name="dox_q2"]:checked');
    const dox_q3 = document.querySelector('input[name="dox_q3"]:checked');
    
    if (!dox_q1 || !dox_q2 || !dox_q3) {
        alert('请为所有三道题目选择DoX等级');
        return;
    }
    
    const settings = {
        dox_q1: dox_q1.value,
        dox_q2: dox_q2.value,
        dox_q3: dox_q3.value
    };
    
    console.log('保存DoX设置:', settings);
    
    try {
        const response = await fetch(`/api/students/${user.student_id}/dox-settings`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(settings)
        });
        
        const result = await response.json();
        
        if (result.success) {
            alert(`DoX参数已保存!\n题目1: ${settings.dox_q1}\n题目2: ${settings.dox_q2}\n题目3: ${settings.dox_q3}\n\n即将刷新推荐题目...`);
            closeDoxSettings();
            // 刷新推荐题目以应用新的DoX设置
            loadRecommendations(user.student_id);
        } else {
            alert('保存失败: ' + (result.message || '未知错误'));
        }
    } catch (error) {
        console.error('保存DoX参数失败:', error);
        alert('保存失败，请稍后重试');
    }
}

// 点击弹窗外部关闭弹窗
window.onclick = function(event) {
    const modal = document.getElementById('doxSettingsModal');
    if (event.target == modal) {
        closeDoxSettings();
    }
}

// 客户端生成 AI 决策链（直接调用代理端点，并发执行）
async function pollDecisionChains(student_id, questions) {
    // 找出还未生成（无内容或含"加载中"占位）的题目
    const pending = questions.filter(q =>
        q.recommendation_reason &&
        (!q.recommendation_reason.decision_chain_ready ||
         (q.recommendation_reason.decision_chain && q.recommendation_reason.decision_chain.includes('加载中')))
    );

    console.log(`开始生成决策链，待处理题目数: ${pending.length}`);

    if (pending.length === 0) return;

    // 先设置所有题目的加载状态
    // 注意：此时题目卡片尚未渲染，所以不更新UI
    pending.forEach(question => {
        console.log(`设置题目 ${question.id} 加载状态`);
        // updateDecisionChainUI(question.id, 'loading', 'AI决策链生成中...');
    });

    // 为每个待生成题目创建决策链（并发执行）
    const generationPromises = pending.map(question =>
        generateDecisionChainForQuestion(question, student_id)
    );

    // 等待所有决策链生成完成
    await Promise.allSettled(generationPromises);
    console.log('所有决策链生成完成');
}

// 为单个题目生成决策链
async function generateDecisionChainForQuestion(question, student_id) {
    console.log(`开始为题目 ${question.id} 生成决策链`);

    // 构建决策数据（在try-catch外部，以便错误时也能使用）
    const decisionData = DecisionChainGenerator.buildDecisionDataFromReason(
        question.recommendation_reason,
        question
    );

    const doxLevel = question.recommendation_reason.dox_level || 'medium';
    console.log(`题目 ${question.id} DoX等级: ${doxLevel}`);

    try {
        // 生成决策链
        console.log(`调用决策链生成API，题目: ${question.id}`);
        const decisionChain = await DecisionChainGenerator.generateDecisionChain(
            decisionData,
            doxLevel,
            student_id
        );

        console.log(`题目 ${question.id} 决策链生成成功，长度: ${decisionChain.length}`);

        // 更新问题数据
        question.recommendation_reason.decision_chain = decisionChain;
        question.recommendation_reason.decision_chain_ready = true;

        // 更新UI（题目卡片渲染后会显示）
        // updateDecisionChainUI(question.id, 'content', decisionChain);

    } catch (error) {
        console.error(`生成题目 ${question.id} 决策链失败:`, error);
        // 使用降级解释
        const fallback = DecisionChainGenerator.generateFallbackExplanation(decisionData);
        console.log(`题目 ${question.id} 使用降级解释，长度: ${fallback.length}`);
        question.recommendation_reason.decision_chain = fallback;
        question.recommendation_reason.decision_chain_ready = true;
        // updateDecisionChainUI(question.id, 'content', fallback);
    }
}

// 更新决策链UI
function updateDecisionChainUI(questionId, type, content) {
    console.log(`更新题目 ${questionId} 决策链UI，类型: ${type}, 内容长度: ${content ? content.length : 0}`);

    // 查找决策链容器
    const cardSelector = `.recommend-card[data-qid="${questionId}"]`;
    const decisionChainContainer = document.querySelector(`${cardSelector} .decision-chain`);

    if (!decisionChainContainer) {
        console.warn(`未找到题目 ${questionId} 的决策链容器，选择器: ${cardSelector}`);
        // 尝试查找卡片本身
        const card = document.querySelector(cardSelector);
        console.log(`卡片元素:`, card ? '找到' : '未找到');
        if (card) {
            console.log(`卡片HTML:`, card.outerHTML.substring(0, 200));
        }
        return;
    }

    console.log(`找到决策链容器，开始更新`);

    if (type === 'loading') {
        // 设置加载状态
        const loadingHtml = `<div class="decision-chain-loading">
            <div class="dc-spinner"></div>
            <span>${escapeHtml(content || 'AI决策链生成中...')}</span>
        </div>`;

        // 查找并替换内容区域
        const contentArea = decisionChainContainer.querySelector('.decision-chain-content, .decision-chain-loading');
        if (contentArea) {
            contentArea.outerHTML = loadingHtml;
        } else {
            // 如果没有内容区域，直接添加到决策链容器
            decisionChainContainer.insertAdjacentHTML('beforeend', loadingHtml);
        }
    } else if (type === 'content') {
        // 更新为实际内容
        const contentHtml = `<div class="decision-chain-content" data-qid="${questionId}">${(typeof marked !== 'undefined' ? marked.parse(content || '') : escapeHtml(content))}</div>`;

        // 查找并替换内容区域
        const contentArea = decisionChainContainer.querySelector('.decision-chain-content, .decision-chain-loading');
        if (contentArea) {
            contentArea.outerHTML = contentHtml;
        } else {
            // 如果没有内容区域，直接添加到决策链容器
            decisionChainContainer.insertAdjacentHTML('beforeend', contentHtml);
        }
    }
}

