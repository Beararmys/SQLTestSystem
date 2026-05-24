// 教师测试页面JavaScript
let currentQuestion = null;
let allQuestions = [];
let knowledgePoints = [];
let chapters = [];

document.addEventListener('DOMContentLoaded', () => {
    initializePage();
    setupEventListeners();
});

async function initializePage() {
    try {
        // 加载所有题目
        await loadQuestions();
        
        // 加载所有知识点
        await loadKnowledgePoints();
        
        // 加载章节列表
        await loadChapters();
        
        // 初始化过滤器
        initializeFilters();
        
    } catch (error) {
        console.error('初始化页面失败:', error);
        alert('页面初始化失败，请刷新重试');
    }
}

function setupEventListeners() {
    // 搜索框输入事件
    document.getElementById('searchInput').addEventListener('input', filterQuestions);
    
    // 过滤器变化事件
    document.getElementById('difficultyFilter').addEventListener('change', filterQuestions);
    document.getElementById('chapterFilter').addEventListener('change', filterQuestions);
    
    // 新题目按钮
    document.getElementById('newQuestionBtn').addEventListener('click', createNewQuestion);
    
    // 保存按钮
    document.getElementById('saveBtn').addEventListener('click', saveQuestion);
    
    // 取消按钮
    document.getElementById('cancelBtn').addEventListener('click', cancelEdit);
    
    // 测试按钮
    document.getElementById('testBtn').addEventListener('click', showTestSection);
    
    // 删除按钮
    document.getElementById('deleteBtn').addEventListener('click', deleteQuestion);
    
    // 执行测试按钮
    document.getElementById('runTestBtn').addEventListener('click', runTest);
    
    // 清空测试按钮
    document.getElementById('clearTestBtn').addEventListener('click', clearTest);
    
    // 新知识点输入框回车事件
    document.getElementById('newKnowledgePoint').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            addNewKnowledgePoint();
        }
    });
    
    // 题目类型变化事件
    document.getElementById('questionType').addEventListener('change', handleQuestionTypeChange);
}

async function loadQuestions() {
    try {
        const result = await API.getTeacherQuestions();
        if (result.success) {
            allQuestions = result.data;
            renderQuestionList(allQuestions);
        } else {
            throw new Error(result.message || '加载题目失败');
        }
    } catch (error) {
        console.error('加载题目失败:', error);
        alert('加载题目列表失败: ' + error.message);
    }
}

async function loadKnowledgePoints() {
    try {
        const result = await API.getKnowledgePoints();
        if (result.success) {
            knowledgePoints = result.data;
            renderKnowledgePointsSelector();
        } else {
            console.warn('加载知识点失败:', result.message);
        }
    } catch (error) {
        console.error('加载知识点失败:', error);
    }
}

async function loadChapters() {
    // 从题目中提取所有不重复的章节
    const chapterSet = new Set();
    allQuestions.forEach(question => {
        if (question.chapter) {
            chapterSet.add(question.chapter);
        }
    });
    
    chapters = Array.from(chapterSet).sort();
    
    const chapterFilter = document.getElementById('chapterFilter');
    // 保留当前选中值，重建后恢复
    const previousValue = chapterFilter.value;
    chapterFilter.innerHTML = '<option value="">所有章节</option>';
    
    chapters.forEach(chapter => {
        const option = document.createElement('option');
        option.value = chapter;
        option.textContent = chapter;
        chapterFilter.appendChild(option);
    });

    // 恢复之前的选中值（若该章节仍存在）
    if (previousValue && chapters.includes(previousValue)) {
        chapterFilter.value = previousValue;
    }
}

function renderQuestionList(questions) {
    const questionList = document.getElementById('questionList');
    questionList.innerHTML = '';
    
    if (questions.length === 0) {
        questionList.innerHTML = '<div style="text-align: center; color: #666; padding: 20px;">暂无题目</div>';
        return;
    }
    
    questions.forEach(question => {
        const questionItem = document.createElement('div');
        questionItem.className = 'question-item';
        questionItem.dataset.id = question.id;
        
        const difficultyText = getDifficultyText(question.difficulty);
        const difficultyColor = getDifficultyColor(question.difficulty);
        
        questionItem.innerHTML = `
            <h4>${question.title || '无标题'}</h4>
            <div class="question-meta">
                <span style="color: ${difficultyColor}">${difficultyText}</span>
                <span>${question.chapter || '未分类'}</span>
            </div>
        `;
        
        questionItem.addEventListener('click', () => {
            selectQuestion(question.id);
        });
        
        questionList.appendChild(questionItem);
    });
}

function renderKnowledgePointsSelector() {
    const selector = document.getElementById('knowledgePointsSelector');
    selector.innerHTML = '';
    
    knowledgePoints.forEach(kp => {
        const tag = document.createElement('label');
        tag.className = 'kp-tag';
        tag.innerHTML = `
            <input type="checkbox" value="${kp.id}">
            <span>${kp.name}</span>
        `;
        selector.appendChild(tag);
    });
}

function initializeFilters() {
    filterQuestions();
}

function filterQuestions() {
    const searchText = document.getElementById('searchInput').value.toLowerCase();
    const difficultyFilter = document.getElementById('difficultyFilter').value;
    const chapterFilter = document.getElementById('chapterFilter').value;
    
    const filteredQuestions = allQuestions.filter(question => {
        // 搜索过滤
        const titleMatch = question.title && question.title.toLowerCase().includes(searchText);
        const descriptionMatch = question.description && question.description.toLowerCase().includes(searchText);
        
        if (searchText && !titleMatch && !descriptionMatch) {
            return false;
        }
        
        // 难度过滤
        if (difficultyFilter && question.difficulty != difficultyFilter) {
            return false;
        }
        
        // 章节过滤
        if (chapterFilter && question.chapter !== chapterFilter) {
            return false;
        }
        
        return true;
    });
    
    renderQuestionList(filteredQuestions);
}

async function selectQuestion(questionId) {
    try {
        // 移除之前选中的题目
        document.querySelectorAll('.question-item').forEach(item => {
            item.classList.remove('active');
        });
        
        // 标记当前选中的题目
        const selectedItem = document.querySelector(`.question-item[data-id="${questionId}"]`);
        if (selectedItem) {
            selectedItem.classList.add('active');
        }
        
        // 加载题目详情
        const result = await API.getTeacherQuestion(questionId);
        if (result.success) {
            currentQuestion = result.data;
            showQuestionEditor();
            populateQuestionForm(currentQuestion);
            showWelcomeMessage(false);
        } else {
            throw new Error(result.message || '加载题目详情失败');
        }
    } catch (error) {
        console.error('选择题目失败:', error);
        alert('加载题目详情失败: ' + error.message);
    }
}

function showQuestionEditor() {
    document.getElementById('questionEditor').style.display = 'block';
    document.getElementById('welcomeMessage').style.display = 'none';
}

function showWelcomeMessage(show = true) {
    document.getElementById('questionEditor').style.display = show ? 'none' : 'block';
    document.getElementById('welcomeMessage').style.display = show ? 'block' : 'none';
}

function populateQuestionForm(question) {
    // 基本信息
    document.getElementById('questionTitle').value = question.title || '';
    document.getElementById('questionDifficulty').value = question.difficulty || 1;
    document.getElementById('questionChapter').value = question.chapter || '';
    document.getElementById('questionDescription').value = question.description || '';
    
    // 题目类型
    const questionType = question.question_type || 'code';
    document.getElementById('questionType').value = questionType;
    
    // 根据题目类型显示/隐藏相关字段
    handleQuestionTypeChange();
    
    // 如果是选择题，填充选择题相关字段
    if (questionType === 'multiple_choice') {
        try {
            const options = question.options ? JSON.parse(question.options) : [];
            document.getElementById('optionsJson').value = JSON.stringify(options, null, 2);
        } catch (e) {
            console.error('解析选项失败:', e);
            document.getElementById('optionsJson').value = '[]';
        }
        
        document.getElementById('correctAnswer').value = question.correct_answer || '';
        document.getElementById('explanation').value = question.explanation || '';
    }
    
    // 表结构和数据
    document.getElementById('tableSchema').value = question.table_schema || '';
    document.getElementById('referenceData').value = question.reference_data || '';
    
    // 预期结果
    try {
        const expectedResult = typeof question.expected_result === 'string' 
            ? JSON.parse(question.expected_result)
            : question.expected_result;
        document.getElementById('expectedResult').value = JSON.stringify(expectedResult, null, 2);
    } catch (e) {
        document.getElementById('expectedResult').value = question.expected_result || '[]';
    }
    
    // 知识点
    const kpCheckboxes = document.querySelectorAll('#knowledgePointsSelector input[type="checkbox"]');
    kpCheckboxes.forEach(checkbox => {
        checkbox.checked = question.knowledge_points?.some(kp => kp.id == checkbox.value) || false;
    });
    
    // 新知识点输入框
    document.getElementById('newKnowledgePoint').value = question.knowledge_point || '';
    
    // 显示统计信息
    if (question.stats) {
        document.getElementById('questionStats').style.display = 'block';
        document.getElementById('totalAttempts').textContent = question.stats.total_attempts || 0;
        document.getElementById('correctAttempts').textContent = question.stats.correct_attempts || 0;
        document.getElementById('correctRate').textContent = question.stats.correct_rate || '0%';
        document.getElementById('questionElo').textContent = Math.round(question.elo || 1200);
    } else {
        document.getElementById('questionStats').style.display = 'none';
    }
    
    // 清空测试区域
    clearTest();
}

function createNewQuestion() {
    currentQuestion = null;
    
    // 清空表单
    document.getElementById('questionTitle').value = '';
    document.getElementById('questionDifficulty').value = '1';
    document.getElementById('questionChapter').value = '';
    document.getElementById('questionDescription').value = '';
    document.getElementById('questionType').value = 'code';
    document.getElementById('tableSchema').value = '';
    document.getElementById('referenceData').value = '';
    document.getElementById('expectedResult').value = '[]';
    document.getElementById('newKnowledgePoint').value = '';
    
    // 重置选择题相关字段
    document.getElementById('optionsJson').value = '';
    document.getElementById('correctAnswer').value = '';
    document.getElementById('explanation').value = '';
    
    // 根据题目类型显示/隐藏相关字段
    handleQuestionTypeChange();
    
    // 重置知识点选择
    const kpCheckboxes = document.querySelectorAll('#knowledgePointsSelector input[type="checkbox"]');
    kpCheckboxes.forEach(checkbox => {
        checkbox.checked = false;
    });
    
    // 隐藏统计信息
    document.getElementById('questionStats').style.display = 'none';
    
    // 清空测试区域
    clearTest();
    
    // 显示编辑器
    showQuestionEditor();
    showWelcomeMessage(false);
    
    // 移除题目选中状态
    document.querySelectorAll('.question-item').forEach(item => {
        item.classList.remove('active');
    });
}

async function saveQuestion() {
    // 收集表单数据
    const questionData = collectQuestionData();
    
    // 验证必填字段
    if (!validateQuestionData(questionData)) {
        return;
    }
    
    try {
        let result;
        
        if (currentQuestion) {
            // 更新现有题目
            result = await API.updateTeacherQuestion(currentQuestion.id, questionData);
        } else {
            // 创建新题目
            result = await API.createTeacherQuestion(questionData);
            if (result.success && result.data && result.data.id) {
                currentQuestion = { id: result.data.id };
            }
        }
        
        if (result.success) {
            alert('题目保存成功！');
            // 保留筛选器当前选中值
            const savedDifficulty = document.getElementById('difficultyFilter').value;
            // 重新加载题目列表
            await loadQuestions();
            await loadChapters();
            // 恢复难度筛选选中值
            document.getElementById('difficultyFilter').value = savedDifficulty;
            filterQuestions();
        } else {
            throw new Error(result.message || '保存失败');
        }
    } catch (error) {
        console.error('保存题目失败:', error);
        alert('保存题目失败: ' + error.message);
    }
}

function collectQuestionData() {
    // 收集选中的知识点ID
    const selectedKpIds = [];
    document.querySelectorAll('#knowledgePointsSelector input[type="checkbox"]:checked').forEach(checkbox => {
        selectedKpIds.push(parseInt(checkbox.value));
    });
    
    // 收集新知识点
    const newKpInput = document.getElementById('newKnowledgePoint').value.trim();
    let knowledgePointStr = '';
    if (newKpInput) {
        knowledgePointStr = newKpInput;
    }
    
    const questionType = document.getElementById('questionType').value;
    const questionData = {
        title: document.getElementById('questionTitle').value.trim(),
        description: document.getElementById('questionDescription').value.trim(),
        difficulty: parseInt(document.getElementById('questionDifficulty').value),
        chapter: document.getElementById('questionChapter').value.trim(),
        knowledge_point: knowledgePointStr,
        knowledge_points: selectedKpIds,
        question_type: questionType
    };
    
    // 根据题目类型收集不同的字段
    if (questionType === 'multiple_choice') {
        questionData.options = document.getElementById('optionsJson').value.trim();
        questionData.correct_answer = document.getElementById('correctAnswer').value;
        questionData.explanation = document.getElementById('explanation').value.trim();
        // 选择题不需要表结构和预期结果
        questionData.table_schema = '';
        questionData.reference_data = '';
        questionData.expected_result = '[]';
    } else {
        questionData.table_schema = document.getElementById('tableSchema').value.trim();
        questionData.reference_data = document.getElementById('referenceData').value.trim();
        questionData.expected_result = document.getElementById('expectedResult').value.trim();
        // 代码题不需要选择题字段
        questionData.options = null;
        questionData.correct_answer = null;
        questionData.explanation = null;
    }
    
    return questionData;
}

function validateQuestionData(data) {
    const requiredFields = ['title', 'description', 'difficulty'];
    
    // 通用字段验证
    for (const field of requiredFields) {
        if (!data[field] && data[field] !== 0) {
            alert(`请填写${getFieldName(field)}`);
            return false;
        }
    }
    
    // 根据题目类型验证
    if (data.question_type === 'multiple_choice') {
        // 选择题验证
        if (!data.options) {
            alert('请填写选项');
            return false;
        }
        try {
            const options = JSON.parse(data.options);
            if (!Array.isArray(options) || options.length !== 4) {
                alert('选项必须是包含4个选项的JSON数组');
                return false;
            }
            for (const option of options) {
                if (!option.label || !option.text) {
                    alert('每个选项必须包含label和text字段');
                    return false;
                }
            }
        } catch (e) {
            alert('选项必须是有效的JSON格式');
            return false;
        }
        
        if (!data.correct_answer) {
            alert('请选择正确答案');
            return false;
        }
    } else {
        // 代码题验证
        const codeRequiredFields = ['table_schema', 'reference_data', 'expected_result'];
        for (const field of codeRequiredFields) {
            if (!data[field]) {
                alert(`请填写${getFieldName(field)}`);
                return false;
            }
        }
        
        // 验证预期结果为有效JSON
        try {
            JSON.parse(data.expected_result);
        } catch (e) {
            alert('预期结果必须是有效的JSON格式');
            return false;
        }
    }
    
    return true;
}

function getFieldName(field) {
    const fieldNames = {
        'title': '题目标题',
        'description': '题目描述',
        'table_schema': '表结构',
        'reference_data': '参考数据',
        'expected_result': '预期结果',
        'difficulty': '难度',
        'options': '选项',
        'correct_answer': '正确答案'
    };
    
    return fieldNames[field] || field;
}

function handleQuestionTypeChange() {
    const questionType = document.getElementById('questionType').value;
    const multipleChoiceOptions = document.getElementById('multipleChoiceOptions');
    const codeRequiredFields = document.querySelectorAll('.editor-section:has(#tableSchema), .editor-section:has(#expectedResult)');
    
    if (questionType === 'multiple_choice') {
        // 显示选择题选项，隐藏代码题相关字段
        multipleChoiceOptions.style.display = 'block';
        codeRequiredFields.forEach(section => {
            section.style.display = 'none';
        });
    } else {
        // 隐藏选择题选项，显示代码题相关字段
        multipleChoiceOptions.style.display = 'none';
        codeRequiredFields.forEach(section => {
            section.style.display = 'block';
        });
    }
}

function cancelEdit() {
    if (currentQuestion) {
        // 重新加载当前题目
        selectQuestion(currentQuestion.id);
    } else {
        showWelcomeMessage(true);
    }
}

async function deleteQuestion() {
    if (!currentQuestion) {
        alert('请先选择一道题目');
        return;
    }

    const title = currentQuestion.title || `题目 #${currentQuestion.id}`;
    if (!confirm(`确定要删除「${title}」吗？\n\n此操作不可撤销，该题目的所有关联数据（知识点关联）将一并删除。`)) {
        return;
    }

    const btn = document.getElementById('deleteBtn');
    btn.disabled = true;
    btn.textContent = '删除中…';

    try {
        const result = await API.deleteTeacherQuestion(currentQuestion.id);
        if (result.success) {
            // 从本地列表移除
            allQuestions = allQuestions.filter(q => q.id !== currentQuestion.id);
            currentQuestion = null;
            // 刷新列表并回到欢迎页
            filterQuestions();
            await loadChapters();
            showWelcomeMessage(true);
            alert('题目已成功删除');
        } else {
            throw new Error(result.message || '删除失败');
        }
    } catch (error) {
        console.error('删除题目失败:', error);
        alert('删除题目失败: ' + error.message);
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-trash"></i> 删除题目';
    }
}

function showTestSection() {
    const testSection = document.querySelector('.test-section');
    const testSqlEditor = document.getElementById('testSqlEditor');
    
    testSection.scrollIntoView({ behavior: 'smooth' });
    testSqlEditor.focus();
}

async function runTest() {
    const sqlStatement = document.getElementById('testSqlEditor').value.trim();
    
    if (!sqlStatement) {
        alert('请输入SQL语句进行测试');
        return;
    }
    
    if (!currentQuestion) {
        alert('请先选择或创建一道题目');
        return;
    }
    
    const runTestBtn = document.getElementById('runTestBtn');
    const originalText = runTestBtn.textContent;
    
    runTestBtn.disabled = true;
    runTestBtn.textContent = '测试中...';
    
    try {
        const result = await API.testTeacherQuestion(currentQuestion.id, sqlStatement);
        
        const testResult = document.getElementById('testResult');
        testResult.style.display = 'block';
        
        if (result.success) {
            if (result.data.is_correct) {
                testResult.className = 'test-result success';
                testResult.innerHTML = `
                    <h4>✓ 测试通过！</h4>
                    <p><strong>执行结果：</strong></p>
                    <pre>${JSON.stringify(result.data.execution_result, null, 2)}</pre>
                    ${result.data.performance ? `<p><strong>执行时间：</strong>${result.data.performance.execution_time}ms</p>` : ''}
                `;
            } else {
                testResult.className = 'test-result error';
                const errorAnalysis = result.data.error_analysis || '';
                const executionResult = result.data.execution_result;
                
                testResult.innerHTML = `
                    <h4>✗ 测试失败</h4>
                    ${errorAnalysis ? `<p><strong>错误分析：</strong><span>${escapeHtml(errorAnalysis)}</span></p>` : ''}
                    ${executionResult ? `
                        <p><strong>执行结果：</strong></p>
                        <pre>${JSON.stringify(executionResult, null, 2)}</pre>
                    ` : ''}
                `;
            }
        } else {
            testResult.className = 'test-result error';
            testResult.innerHTML = `<h4>✗ 测试失败</h4><p>${result.message || '未知错误'}</p>`;
        }
        
        testResult.scrollIntoView({ behavior: 'smooth' });
        
    } catch (error) {
        console.error('测试失败:', error);
        alert('测试失败: ' + error.message);
    } finally {
        runTestBtn.disabled = false;
        runTestBtn.textContent = originalText;
    }
}

function clearTest() {
    document.getElementById('testSqlEditor').value = '';
    const testResult = document.getElementById('testResult');
    testResult.style.display = 'none';
    testResult.innerHTML = '';
}

function addNewKnowledgePoint() {
    const newKpInput = document.getElementById('newKnowledgePoint');
    const newKpValue = newKpInput.value.trim();
    
    if (!newKpValue) {
        return;
    }
    
    // 简单的提示，实际添加需要调用API
    alert('新知识点将在保存题目时自动创建并关联');
    newKpInput.value = '';
}

function getDifficultyText(difficulty) {
    const difficultyMap = {
        1: '基础',
        2: '中等', 
        3: '困难'
    };
    return difficultyMap[difficulty] || '未知';
}

function getDifficultyColor(difficulty) {
    const colorMap = {
        1: '#27ae60', // 绿色
        2: '#f39c12', // 橙色
        3: '#e74c3c'  // 红色
    };
    return colorMap[difficulty] || '#666';
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function logout() {
    if (confirm('确定要退出吗？')) {
        Storage.clearUser();
        window.location.href = 'login.html';
    }
}
