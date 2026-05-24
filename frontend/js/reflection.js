// 反思报告页面逻辑
class ReflectionApp {
    constructor() {
        this.currentUser = null;
        this.template = null;
        this.questions = [];
        this.currentQuestionIndex = 0;
        this.responses = {};
        this.submissionStatus = null;
        
        // 初始化marked（适配 marked v11 API）
        marked.use({ breaks: true, gfm: true });
    }

    // 初始化应用
    async init() {
        // 检查登录状态
        this.currentUser = Storage.getUser();
        if (!this.currentUser) {
            window.location.href = 'login.html';
            return;
        }

        console.log('当前用户对象:', this.currentUser);

        // 先展示可选反思报告列表，用户选择后再进入答题
        await this.showTemplateList();
    }

    // 展示反思报告选择列表
    async showTemplateList() {
        const listPanel = document.getElementById('templateListPanel');
        const reflectionContainer = document.querySelector('.reflection-container');
        const grid = document.getElementById('templateListGrid');

        listPanel.style.display = 'block';
        reflectionContainer.style.display = 'none';
        grid.innerHTML = '<div class="tl-empty"><i class="fas fa-spinner fa-spin"></i> 加载中...</div>';

        try {
            const templates = await API.request('/templates/active');
            if (!templates.success) throw new Error(templates.message);

            // 只取 allow_answer=true 的 reflection 类型模板
            const list = (templates.data || []).filter(
                t => t.template_type === 'reflection' && t.allow_answer
            );

            if (list.length === 0) {
                grid.innerHTML = '<div class="tl-empty"><i class="fas fa-clipboard-list"></i>暂无开放的反思报告，请等待教师开启。</div>';
                return;
            }

            // 如果只有一个，直接进入
            if (list.length === 1) {
                listPanel.style.display = 'none';
                await this.enterTemplate(list[0]);
                return;
            }

            // 查询每个模板的提交状态（并发）
            const statusMap = {};
            await Promise.all(list.map(async t => {
                try {
                    const s = await API.request(`/submissions/status/${t.id}?student_id=${this.currentUser.student_id}`);
                    statusMap[t.id] = s.success ? s.data : null;
                } catch (_) { statusMap[t.id] = null; }
            }));

            grid.innerHTML = list.map(t => {
                const st = statusMap[t.id];
                const submittedBadge = st && st.completed
                    ? '<span class="tl-badge submitted"><i class="fas fa-check"></i> 已提交</span>'
                    : (st && st.submitted
                        ? '<span class="tl-badge"><i class="fas fa-pen"></i> 作答中</span>'
                        : '<span class="tl-badge"><i class="fas fa-circle-notch"></i> 未开始</span>');
                const desc = t.description ? `<div class="tl-card-desc">${t.description}</div>` : '';
                return `
                <div class="tl-card" onclick="reflectionApp.selectTemplate(${t.id})">
                    <div class="tl-card-title"><i class="fas fa-clipboard-check"></i>${t.title}</div>
                    ${desc}
                    <div class="tl-card-meta">${submittedBadge}</div>
                </div>`;
            }).join('');

        } catch (error) {
            console.error('加载反思报告列表失败:', error);
            grid.innerHTML = `<div class="tl-empty"><i class="fas fa-exclamation-circle"></i>加载失败：${error.message}</div>`;
        }
    }

    // 用户点击某一反思报告
    async selectTemplate(templateId) {
        const listPanel = document.getElementById('templateListPanel');
        const templates = await API.request('/templates/active');
        const t = (templates.data || []).find(x => x.id === templateId);
        if (!t) return;
        listPanel.style.display = 'none';
        await this.enterTemplate(t);
    }

    // 进入某个具体反思报告的答题流程
    async enterTemplate(template) {
        const reflectionContainer = document.querySelector('.reflection-container');
        reflectionContainer.style.display = 'flex';

        this.template = template;

        try {
            const questions = await API.request(`/templates/${this.template.id}/questions`);
            if (!questions.success) throw new Error(questions.message);
            this.questions = questions.data;
            console.log('加载问题成功:', this.questions);
        } catch (error) {
            console.error('加载模板失败:', error);
            this.showError('加载反思报告模板失败: ' + error.message);
            return;
        }

        // 加载提交状态
        await this.loadSubmissionStatus();

        // 加载已回答的问题
        await this.loadResponses();

        // 渲染模板描述
        this.renderTemplateDesc();

        // 渲染题目导航
        this.renderQuestionNav();

        // 显示第一个问题
        this.showQuestion(this.currentQuestionIndex);

        // 更新进度
        this.updateProgress();
    }

    // 渲染模板描述
    renderTemplateDesc() {
        if (!this.template) return;
        const block = document.getElementById('templateDescBlock');
        const titleEl = document.getElementById('templateDescTitle');
        const descEl = document.getElementById('templateDescText');
        if (!block || !titleEl || !descEl) return;
        titleEl.textContent = this.template.title || '';
        if (this.template.description) {
            descEl.textContent = this.template.description;
            block.style.display = 'block';
        } else {
            block.style.display = 'none';
        }
    }

    // 加载提交状态
    async loadSubmissionStatus() {
        try {
            const status = await API.request(`/submissions/status/${this.template.id}?student_id=${this.currentUser.student_id}`);
            if (status.success) {
                this.submissionStatus = status.data;
                
                // 如果已经提交完成，禁用编辑功能
                if (this.submissionStatus.completed) {
                    this.disableEditing();
                    this.showMessage('您已经提交了反思报告，可以查看历史记录。');
                }
            }
        } catch (error) {
            console.error('加载提交状态失败:', error);
        }
    }

    // 加载已回答的问题
    async loadResponses() {
        if (!this.submissionStatus || !this.submissionStatus.responses) {
            return;
        }
        
        this.submissionStatus.responses.forEach(response => {
            this.responses[response.question_id] = {
                answer: response.answer,
                word_count: response.word_count
            };
        });
    }

    // 渲染题目导航
    renderQuestionNav() {
        const navContainer = document.getElementById('questionNav');
        if (!navContainer) return;
        
        let html = '';
        this.questions.forEach((question, index) => {
            const response = this.responses[question.id];
            const hasAnswer = response && response.answer;
            const wordCount = response ? response.word_count : 0;
            const minWords = question.min_words || 0;
            const isMet = hasAnswer && (minWords === 0 || wordCount >= minWords);
            const isCurrent = index === this.currentQuestionIndex;
            
            let statusClass = '';
            let statusText = '未回答';
            let statusStyle = '';
            
            if (hasAnswer) {
                if (isMet) {
                    statusClass = 'completed';
                    statusText = '✓ 已完成';
                } else {
                    statusClass = 'incomplete';
                    statusText = '⚠ 未完成';
                    statusStyle = 'style="color: #ff9800;"';
                }
            }
            
            html += `
                <div class="nav-item ${isCurrent ? 'active current' : ''} ${statusClass}" 
                     onclick="reflectionApp.showQuestion(${index})">
                    <div>
                        <strong>第${index + 1}题</strong>
                        <div style="font-size: 12px; color: #666; margin-top: 4px;">
                            ${question.question_text.substring(0, 30)}...
                        </div>
                    </div>
                    <div class="status" ${statusStyle}>
                        ${statusText}
                    </div>
                </div>
            `;
        });
        
        navContainer.innerHTML = html;
    }

    // 显示问题
    showQuestion(index) {
        if (index < 0 || index >= this.questions.length) {
            return;
        }
        
        this.currentQuestionIndex = index;
        const question = this.questions[index];
        
        // 更新导航项状态
        this.updateNavItems();
        
        // 更新问题标题和内容
        document.getElementById('questionTitle').textContent = `第${index + 1}题`;
        document.getElementById('questionMeta').innerHTML = `
            <span><i class="fas fa-question-circle"></i> ${this.getQuestionTypeText(question.question_type)}</span>
            ${question.min_words > 0 ? `<span style="margin-left: 15px;"><i class="fas fa-font"></i> 不少于${question.min_words}字</span>` : ''}
        `;
        
        // 渲染问题内容（支持Markdown）
        const questionContent = document.getElementById('questionContent');
        questionContent.innerHTML = marked.parse(question.question_text);
        
        // 应用代码高亮
        questionContent.querySelectorAll('pre code').forEach((block) => {
            hljs.highlightElement(block);
        });
        
        // 渲染答案区域
        this.renderAnswerArea(question);
        
        // 更新按钮状态
        this.updateButtonStates();
    }

    // 渲染答案区域
    renderAnswerArea(question) {
        const answerArea = document.getElementById('answerArea');
        answerArea.style.display = 'block';
        
        let html = '';
        const currentAnswer = this.responses[question.id] ? this.responses[question.id].answer : '';
        
        switch (question.question_type) {
            case 'text':
                html = this.renderTextAnswerArea(question, currentAnswer);
                break;
            case 'single_choice':
                html = this.renderSingleChoiceArea(question, currentAnswer);
                break;
            case 'multiple_choice':
                html = this.renderMultipleChoiceArea(question, currentAnswer);
                break;
            case 'rating':
                html = this.renderRatingArea(question, currentAnswer);
                break;
            default:
                html = '<p>不支持的问题类型</p>';
        }
        
        answerArea.innerHTML = html;
        
        // 绑定事件
        this.bindAnswerEvents(question);
    }

    // 渲染文本答案区域
    renderTextAnswerArea(question, currentAnswer) {
        const wordCount = this.responses[question.id] ? this.responses[question.id].word_count : 0;
        const minWords = question.min_words || 0;
        const isMet = wordCount >= minWords;
        
        return `
            <div class="answer-area">
                <label class="answer-label">您的回答：</label>
                <textarea class="text-answer" id="textAnswer" 
                          placeholder="请输入您的回答（不少于${minWords}字）..."
                          oninput="reflectionApp.updateWordCount(${question.id}, ${minWords})"
                          ${this.submissionStatus && this.submissionStatus.completed ? 'readonly' : ''}>${currentAnswer || ''}</textarea>
                <div class="word-counter ${isMet ? 'minimum-met' : 'minimum-not-met'}" id="wordCounter">
                    字数: ${wordCount} ${minWords > 0 ? `/ ${minWords}` : ''}
                </div>
            </div>
        `;
    }

    // 渲染单选题区域
    renderSingleChoiceArea(question, currentAnswer) {
        const options = question.options || [];
        let html = '<div class="options-container">';
        
        options.forEach((option, index) => {
            const isSelected = currentAnswer === option;
            html += `
                <div class="option-item ${isSelected ? 'selected' : ''}" 
                     onclick="reflectionApp.selectSingleChoice(${question.id}, '${option.replace(/'/g, "\\'")}')">
                    <label>
                        <span class="option-label">${String.fromCharCode(65 + index)}.</span>
                        <span class="option-text">${option}</span>
                    </label>
                </div>
            `;
        });
        
        html += '</div>';
        return html;
    }

    // 渲染多选题区域
    renderMultipleChoiceArea(question, currentAnswer) {
        const options = question.options || [];
        const selectedOptions = currentAnswer ? currentAnswer.split(',').map(s => s.trim()) : [];
        
        let html = '<div class="options-container">';
        
        options.forEach((option, index) => {
            const isSelected = selectedOptions.includes(option);
            html += `
                <div class="option-item ${isSelected ? 'selected' : ''}" 
                     onclick="reflectionApp.toggleMultipleChoice(${question.id}, '${option.replace(/'/g, "\\'")}')">
                    <label>
                        <span class="option-label">${String.fromCharCode(65 + index)}.</span>
                        <span class="option-text">${option}</span>
                    </label>
                </div>
            `;
        });
        
        html += '</div>';
        return html;
    }

    // 渲染评分区域
    renderRatingArea(question, currentAnswer) {
        const rating = currentAnswer ? parseInt(currentAnswer) : 0;
        const labels = ['', '非常不符合', '不符合', '比较不符合', '一般', '比较符合', '符合', '非常符合'];
        let html = '<div class="rating-container">';
        html += `<label class="answer-label">请选择评分：</label>`;
        html += '<div class="stars" id="starsRow_' + question.id + '">';
        
        for (let i = 1; i <= 7; i++) {
            html += `<span class="star ${i <= rating ? 'active' : ''}" 
                          data-value="${i}"
                          onmouseenter="reflectionApp.previewRating(${question.id}, ${i})"
                          onmouseleave="reflectionApp.cancelPreview(${question.id})"
                          onclick="reflectionApp.setRating(${question.id}, ${i})">★</span>`;
        }
        
        const displayText = rating > 0 ? `${rating} 星 · ${labels[rating]}` : '请点击星星评分';
        html += `<span class="rating-value-display" id="ratingDisplay_${question.id}">${displayText}</span>`;
        html += '</div>';
        html += '<div class="rating-label-hint"><span>1 — 非常不符合</span><span>7 — 非常符合</span></div>';
        html += '</div>';
        return html;
    }

    // 悬停预览评分
    previewRating(questionId, hoverValue) {
        const stars = document.querySelectorAll(`#starsRow_${questionId} .star`);
        stars.forEach((star, idx) => {
            star.style.color = (idx + 1) <= hoverValue ? '#ffe066' : '#ddd';
            star.style.transform = (idx + 1) <= hoverValue ? 'scale(1.18)' : '';
        });
    }

    // 取消预览（恢复已选状态）
    cancelPreview(questionId) {
        const stars = document.querySelectorAll(`#starsRow_${questionId} .star`);
        stars.forEach((star) => {
            star.style.color = '';
            star.style.transform = '';
        });
    }

    // 绑定答案事件
    bindAnswerEvents(question) {
        // 对于文本输入，初始化字数统计
        if (question.question_type === 'text') {
            const textarea = document.getElementById('textAnswer');
            if (textarea && textarea.value) {
                this.updateWordCount(question.id, question.min_words || 0);
            }
        }
    }

    // 更新字数统计
    updateWordCount(questionId, minWords) {
        const textarea = document.getElementById('textAnswer');
        const wordCounter = document.getElementById('wordCounter');
        
        if (!textarea || !wordCounter) return;
        
        const text = textarea.value.trim();
        const wordCount = text.length;
        const isMet = wordCount >= minWords;
        
        // 更新显示
        wordCounter.textContent = `字数: ${wordCount} ${minWords > 0 ? `/ ${minWords}` : ''}`;
        wordCounter.className = `word-counter ${isMet ? 'minimum-met' : 'minimum-not-met'}`;
        
        // 保存到responses
        this.responses[questionId] = {
            answer: text,
            word_count: wordCount
        };
        
        // 更新导航项状态（有答案，但需要检查是否达标）
        this.updateQuestionStatus(questionId, wordCount > 0, isMet);
    }

    // 选择单选题
    selectSingleChoice(questionId, option) {
        if (this.submissionStatus && this.submissionStatus.completed) return;
        
        this.responses[questionId] = {
            answer: option,
            word_count: 0
        };
        
        // 重新渲染答案区域以更新选中状态
        const question = this.questions.find(q => q.id === questionId);
        if (question) {
            this.renderAnswerArea(question);
        }
        
        // 更新导航项状态
        this.updateQuestionStatus(questionId, true);
        this.updateProgress();
    }

    // 切换多选题
    toggleMultipleChoice(questionId, option) {
        if (this.submissionStatus && this.submissionStatus.completed) return;
        
        const currentAnswer = this.responses[questionId] ? this.responses[questionId].answer : '';
        let selectedOptions = currentAnswer ? currentAnswer.split(',').map(s => s.trim()) : [];
        
        if (selectedOptions.includes(option)) {
            selectedOptions = selectedOptions.filter(item => item !== option);
        } else {
            selectedOptions.push(option);
        }
        
        this.responses[questionId] = {
            answer: selectedOptions.join(','),
            word_count: 0
        };
        
        // 重新渲染答案区域
        const question = this.questions.find(q => q.id === questionId);
        if (question) {
            this.renderAnswerArea(question);
        }
        
        // 更新导航项状态
        this.updateQuestionStatus(questionId, selectedOptions.length > 0);
        this.updateProgress();
    }

    // 设置评分
    setRating(questionId, rating) {
        if (this.submissionStatus && this.submissionStatus.completed) return;
        
        this.responses[questionId] = {
            answer: rating.toString(),
            word_count: 0
        };
        
        // 触发点击动画：给刚选中的星星加 just-selected 类
        const stars = document.querySelectorAll(`#starsRow_${questionId} .star`);
        stars.forEach((star, idx) => {
            star.classList.remove('just-selected', 'active');
            star.style.color = '';
            star.style.transform = '';
            if (idx + 1 < rating) {
                star.classList.add('active');
            } else if (idx + 1 === rating) {
                star.classList.add('just-selected');
                star.addEventListener('animationend', () => {
                    star.classList.remove('just-selected');
                    star.classList.add('active');
                }, { once: true });
            }
        });

        // 更新评分文字显示（不重新渲染，保留动画）
        const labels = ['', '非常不符合', '不符合', '比较不符合', '一般', '比较符合', '符合', '非常符合'];
        const display = document.getElementById(`ratingDisplay_${questionId}`);
        if (display) display.textContent = `${rating} 星 · ${labels[rating]}`;
        
        // 更新导航项状态
        this.updateQuestionStatus(questionId, true);
        this.updateProgress();
    }

    // 更新问题状态
    updateQuestionStatus(questionId, isAnswered, isMet = true) {
        // 更新导航项
        const navItems = document.querySelectorAll('.nav-item');
        this.questions.forEach((question, index) => {
            if (question.id === questionId) {
                const navItem = navItems[index];
                if (navItem) {
                    // 清除所有状态类
                    navItem.classList.remove('completed', 'incomplete');
                    
                    if (isAnswered) {
                        if (isMet) {
                            // 已完成：有答案且字数达标
                            navItem.classList.add('completed');
                            navItem.querySelector('.status').textContent = '✓ 已完成';
                            navItem.querySelector('.status').style.color = '';
                        } else {
                            // 未完成：有答案但字数不足
                            navItem.classList.add('incomplete');
                            navItem.querySelector('.status').textContent = '⚠ 未完成';
                            navItem.querySelector('.status').style.color = '#ff9800'; // 黄色
                        }
                    } else {
                        // 未回答
                        navItem.querySelector('.status').textContent = '未回答';
                        navItem.querySelector('.status').style.color = '';
                    }
                }
            }
        });
        // 同步刷新进度条和提交按钮
        this.updateProgress();
        this.updateButtonStates();
    }

    // 更新导航项状态
    updateNavItems() {
        const navItems = document.querySelectorAll('.nav-item');
        navItems.forEach((item, index) => {
            item.classList.remove('active', 'current');
            if (index === this.currentQuestionIndex) {
                item.classList.add('active', 'current');
            }
        });
    }

    // 更新按钮状态
    updateButtonStates() {
        const prevBtn = document.getElementById('prevBtn');
        const nextBtn = document.getElementById('nextBtn');
        const submitBtn = document.getElementById('submitBtn');
        
        if (prevBtn) {
            prevBtn.disabled = this.currentQuestionIndex === 0;
        }
        
        if (nextBtn) {
            nextBtn.disabled = this.currentQuestionIndex === this.questions.length - 1;
            nextBtn.textContent = this.currentQuestionIndex === this.questions.length - 1 ? '最后一题' : '下一题';
        }
        
        // 检查是否可以提交（所有必答题都已回答）
        const canSubmit = this.canSubmit();
        if (submitBtn) {
            submitBtn.disabled = !canSubmit || (this.submissionStatus && this.submissionStatus.completed);
        }
    }

    // 检查是否可以提交
    canSubmit() {
        if (!this.questions.length) return false;
        
        for (const question of this.questions) {
            if (question.required === 1) {
                const response = this.responses[question.id];
                if (!response || !response.answer || response.answer.trim() === '') {
                    return false;
                }
                
                // 检查字数限制
                if (question.min_words > 0 && response.word_count < question.min_words) {
                    return false;
                }
            }
        }
        
        return true;
    }

    // 更新进度
    updateProgress() {
        const answeredCount = Object.keys(this.responses).filter(id => {
            const response = this.responses[id];
            return response && response.answer && response.answer.trim() !== '';
        }).length;
        
        const totalCount = this.questions.length;
        const percentage = totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;
        
        // 更新进度条
        const progressFill = document.getElementById('progressFill');
        if (progressFill) {
            progressFill.style.width = `${percentage}%`;
        }
        
        // 更新进度文本
        const progressText = document.getElementById('progressText');
        if (progressText) {
            progressText.textContent = `${answeredCount}/${totalCount} 已完成 (${percentage}%)`;
        }
    }

    // 上一题
    prevQuestion() {
        if (this.currentQuestionIndex > 0) {
            this.showQuestion(this.currentQuestionIndex - 1);
        }
    }

    // 下一题
    nextQuestion() {
        if (this.currentQuestionIndex < this.questions.length - 1) {
            this.showQuestion(this.currentQuestionIndex + 1);
        }
    }

    // 保存草稿
    async saveDraft() {
        const question = this.questions[this.currentQuestionIndex];
        if (!question) return;
        
        const response = this.responses[question.id];
        if (!response || !response.answer) {
            this.showMessage('当前题目没有答案需要保存');
            return;
        }

        // 调试：打印参数
        console.log('保存草稿参数:', {
            student_id: this.currentUser?.student_id,
            template_id: this.template?.id,
            template_version: this.template?.version,
            question_id: question?.id,
            answer: response.answer,
            word_count: response.word_count || 0
        });
        
        // 检查必要参数
        if (!this.currentUser?.student_id || !this.template?.id || !question?.id) {
            this.showMessage('缺少必要参数，请刷新页面重试', 'error');
            return;
        }
        
        try {
            const result = await API.request('/responses/submit', {
                method: 'POST',
                body: {
                    student_id: this.currentUser.student_id,
                    template_id: this.template.id,
                    template_version: this.template.version || 1,
                    question_id: question.id,
                    answer: response.answer,
                    word_count: response.word_count || 0
                }
            });
            
            if (result.success) {
                this.showMessage('草稿保存成功', 'success');
            } else {
                throw new Error(result.message);
            }
        } catch (error) {
            console.error('保存草稿失败:', error);
            this.showMessage('保存草稿失败: ' + error.message, 'error');
        }
    }

    // 保存所有草稿
    async saveAllDrafts() {
        const questionsToSave = this.questions.filter(q => {
            const response = this.responses[q.id];
            return response && response.answer;
        });
        
        if (questionsToSave.length === 0) {
            this.showMessage('没有需要保存的答案');
            return;
        }
        
        let savedCount = 0;
        let errorCount = 0;
        
        for (const question of questionsToSave) {
            try {
                const response = this.responses[question.id];
                // 检查必要参数
                if (!this.currentUser?.student_id || !this.template?.id || !question?.id) {
                    console.error('保存所有草稿时缺少必要参数', {
                        student_id: this.currentUser?.student_id,
                        template_id: this.template?.id,
                        question_id: question?.id
                    });
                    errorCount++;
                    continue;
                }
                const result = await API.request('/responses/submit', {
                    method: 'POST',
                    body: {
                        student_id: this.currentUser.student_id,
                        template_id: this.template.id,
                        template_version: this.template.version || 1,
                        question_id: question.id,
                        answer: response.answer,
                        word_count: response.word_count || 0
                    }
                });
                
                if (result.success) {
                    savedCount++;
                } else {
                    errorCount++;
                }
            } catch (error) {
                errorCount++;
            }
        }
        
        if (errorCount === 0) {
            this.showMessage(`成功保存 ${savedCount} 个题目的答案`, 'success');
        } else {
            this.showMessage(`保存完成: ${savedCount} 个成功, ${errorCount} 个失败`, 'warning');
        }
    }

    // 提交反思报告
    async submitReflection() {
        if (!this.canSubmit()) {
            this.showMessage('请完成所有必答题后再提交', 'error');
            return;
        }
        
        if (!confirm('确定要提交反思报告吗？提交后不可修改。')) {
            return;
        }
        
        try {
            // 先保存所有草稿
            await this.saveAllDrafts();
            
            // 提交完成
            const result = await API.request('/submissions/complete', {
                method: 'POST',
                body: {
                    student_id: this.currentUser.student_id,
                    template_id: this.template.id,
                    template_version: this.template.version
                }
            });
            
            if (result.success) {
                this.showMessage('反思报告提交成功！', 'success');
                this.disableEditing();
                this.submissionStatus = { completed: true, submitted_at: result.submitted_at };
                document.getElementById('submitBtn').disabled = true;
            } else {
                throw new Error(result.message);
            }
        } catch (error) {
            console.error('提交失败:', error);
            this.showMessage('提交失败: ' + error.message, 'error');
        }
    }

    // 禁用编辑功能
    disableEditing() {
        // 禁用所有输入
        const inputs = document.querySelectorAll('textarea, .option-item, .star');
        inputs.forEach(input => {
            if (input.tagName === 'TEXTAREA') {
                input.readOnly = true;
            } else {
                input.style.pointerEvents = 'none';
                input.style.opacity = '0.7';
            }
        });
        
        // 禁用按钮
        const buttons = document.querySelectorAll('.btn:not(#submitBtn)');
        buttons.forEach(btn => {
            btn.disabled = true;
        });
    }

    // 获取问题类型文本
    getQuestionTypeText(type) {
        const types = {
            'text': '简答题',
            'single_choice': '单选题',
            'multiple_choice': '多选题',
            'rating': '评分题'
        };
        return types[type] || type;
    }

    // 显示消息
    showMessage(message, type = 'info') {
        // 创建消息元素
        const messageDiv = document.createElement('div');
        messageDiv.className = `message ${type}`;
        messageDiv.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 15px 20px;
            border-radius: 5px;
            color: white;
            font-weight: bold;
            z-index: 1000;
            animation: slideIn 0.3s ease;
        `;
        
        const colors = {
            'success': '#27ae60',
            'error': '#e74c3c',
            'warning': '#f39c12',
            'info': '#3498db'
        };
        
        messageDiv.style.backgroundColor = colors[type] || colors.info;
        messageDiv.innerHTML = `
            <i class="fas fa-${type === 'success' ? 'check-circle' : type === 'error' ? 'exclamation-circle' : 'info-circle'}"></i>
            ${message}
        `;
        
        document.body.appendChild(messageDiv);
        
        // 3秒后自动移除
        setTimeout(() => {
            messageDiv.style.animation = 'slideOut 0.3s ease';
            setTimeout(() => {
                if (messageDiv.parentNode) {
                    document.body.removeChild(messageDiv);
                }
            }, 300);
        }, 3000);
        
        // 添加CSS动画
        if (!document.querySelector('#messageStyles')) {
            const style = document.createElement('style');
            style.id = 'messageStyles';
            style.textContent = `
                @keyframes slideIn {
                    from { transform: translateX(100%); opacity: 0; }
                    to { transform: translateX(0); opacity: 1; }
                }
                @keyframes slideOut {
                    from { transform: translateX(0); opacity: 1; }
                    to { transform: translateX(100%); opacity: 0; }
                }
            `;
            document.head.appendChild(style);
        }
    }

    // 显示等待作答页面
    showWaiting() {
        const container = document.querySelector('.reflection-container');
        if (container) {
            container.style.display = 'none';
        }
        const mainDiv = document.querySelector('.container');
        if (!mainDiv) return;
        const waiting = document.createElement('div');
        waiting.id = 'waitingBlock';
        waiting.innerHTML = `
            <div style="
                display:flex;flex-direction:column;align-items:center;justify-content:center;
                min-height:50vh;text-align:center;padding:40px 20px;
            ">
                <div style="
                    background:white;border-radius:16px;padding:48px 40px;
                    box-shadow:0 4px 24px rgba(0,0,0,0.1);max-width:480px;width:100%
                ">
                    <div style="font-size:56px;margin-bottom:20px">⏳</div>
                    <h2 style="color:#667eea;margin-bottom:12px">反思报告尚未开放</h2>
                    <p style="color:#666;line-height:1.7;margin-bottom:24px">
                        ${this.template ? `<strong>${this.template.title}</strong><br>` : ''}
                        教师尚未开启作答，请稍后再来。
                    </p>
                    <button onclick="location.reload()" style="
                        padding:10px 28px;background:linear-gradient(135deg,#667eea,#764ba2);
                        color:white;border:none;border-radius:8px;cursor:pointer;font-size:14px
                    "><i class="fas fa-sync-alt"></i> 刷新页面</button>
                </div>
            </div>`;
        mainDiv.appendChild(waiting);
    }

    // 显示错误
    showError(message) {
        this.showMessage(message, 'error');
    }
}

// 创建全局实例
const reflectionApp = new ReflectionApp();

// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', function() {
    reflectionApp.init();
});

// 登出函数
function logout() {
    Storage.clearUser();
    window.location.href = 'login.html';
}

// 全局函数供HTML调用
function prevQuestion() {
    reflectionApp.prevQuestion();
}

function nextQuestion() {
    reflectionApp.nextQuestion();
}

function saveDraft() {
    reflectionApp.saveDraft();
}

function saveAllDrafts() {
    reflectionApp.saveAllDrafts();
}

function submitReflection() {
    reflectionApp.submitReflection();
}
