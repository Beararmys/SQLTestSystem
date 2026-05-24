/**
 * 前端决策链生成器
 * 调用代理端点生成AI解释
 */

class DecisionChainGenerator {
    /**
     * 生成决策链解释
     * @param {Object} decisionData - 决策数据s
     * @param {string} doxLevel - DoX等级: 'low', 'medium', 'high'
     * @param {string} studentId - 学生ID
     * @returns {Promise<string>} AI生成的决策链解释
     */
    static async generateDecisionChain(decisionData, doxLevel, studentId) {
        try {
            console.log(`生成决策链，学生ID: ${studentId}, DoX等级: ${doxLevel}`);

            // 根据DoX等级生成提示词
            const prompt = this.generateDoxPrompt(doxLevel, decisionData);
            console.log(`生成的提示词长度: ${prompt.length}`);

            // 优先从本地缓存读取 AI 配置（登录时已写入）
            const aiConfig = Storage.getAIConfig();

            if (aiConfig && aiConfig.api_key) {
                // 本地直接调用 DeepSeek API，无需经过后端代理
                console.log('使用本地缓存 API key，直接调用 DeepSeek');
                const response = await fetch('https://api.deepseek.com/chat/completions', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${aiConfig.api_key}`
                    },
                    body: JSON.stringify({
                        model: aiConfig.model || 'deepseek-chat',
                        messages: [{ role: 'user', content: prompt }],
                        temperature: 0.3,
                        max_tokens: 1000
                    })
                });

                if (!response.ok) {
                    throw new Error(`DeepSeek API 响应异常: ${response.status}`);
                }

                const result = await response.json();
                const text = result.choices?.[0]?.message?.content?.trim();
                if (!text) throw new Error('DeepSeek 返回内容为空');

                console.log(`决策链生成成功（本地），长度: ${text.length}`);
                return text;
            }

            // 本地无缓存时回退到后端代理
            console.log('本地无 API key 缓存，回退到后端代理');
            const response = await fetch('/api/ai/generate-decision-chain', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    student_id: studentId,
                    prompt: prompt
                })
            });

            console.log(`API响应状态: ${response.status}`);
            const result = await response.json();
            console.log(`API响应结果:`, result);

            if (result.success) {
                console.log(`决策链生成成功（代理），长度: ${result.data ? result.data.length : 0}`);
                return result.data;
            } else {
                console.error(`决策链生成失败: ${result.message}`);
                throw new Error(result.message || '生成决策链失败');
            }

        } catch (error) {
            console.error('生成决策链失败:', error.message);
            // 返回降级解释
            return this.generateFallbackExplanation(decisionData);
        }
    }

    /**
     * 根据DoX等级生成对应的提示词模板
     * @param {string} doxLevel - DoX等级: 'low', 'medium', 'high'
     * @param {object} decisionData - 决策数据对象
     * @returns {string} 生成的提示词
     */
    static generateDoxPrompt(doxLevel, decisionData) {
        const {
            student_elo,
            question_elo,
            expected_accuracy,
            weak_knowledge_points = '整体知识掌握良好',
            knowledge_dependencies,
            candidates_count = 100,
            filtered_count = 3,
            exploration_mode = false,
            is_required = false,
            chapter,
            mastery_improvement,
            difficulty_match = 0,
            target_win_rate = 0.7,
            question_knowledge_points = []
        } = decisionData;

        // 基础数据格式化
        const eloGap = Math.abs(student_elo - question_elo);
        const accuracyPercent = Math.round(expected_accuracy * 100);
        const targetPercent = Math.round(target_win_rate * 100);

        // 格式化题目知识点列表（含掌握度）
        const kpText = question_knowledge_points.length > 0
            ? question_knowledge_points.map(kp =>
                kp.mastery !== null ? `${kp.name}（当前掌握${kp.mastery}%）` : `${kp.name}（未练习）`
              ).join('、')
            : weak_knowledge_points;

        switch (doxLevel) {
            case 'low':
                // 低DoX: 只解释为什么推荐这道题（推荐原因）
                return `你是一个SQL学习系统的推荐助手。请用1-2句话(总共不超过50字)说明为什么推荐这道题目。

学生能力: Elo ${student_elo}
题目难度: Elo ${question_elo}
该题涉及知识点（DKT预测掌握概率）: ${kpText}

要求:
- 只说明推荐原因（这道题有什么价值、为何值得做）
- 不要介绍筛选过程,不要预测做完后的效果
- 总字数50-100字,语言平实易懂
- 对输出中的关键词使用**粗体**标注，包括：知识点名称、DKT预测掌握程度描述（如"未练习"、"掌握XX%"）、以及最核心的推荐理由词语`;

            case 'medium':
                // 中DoX: 解释为什么推荐 + 系统如何筛选出这道题
                return `你是一个SQL学习系统的推荐助手。请用3-5句话(总共80-130字)解释为什么推荐这道题，以及系统是如何筛选出它的。

学生能力: Elo ${student_elo}
题目难度: Elo ${question_elo} (差距: ${eloGap})
该题涉及知识点（DKT预测掌握概率）: ${kpText}
${chapter ? `章节: ${chapter}` : ''}
筛选过程: DKT LSTM序列模型识别薄弱知识点后，从${candidates_count}道候选题中经Elo难度匹配筛选出${filtered_count}道，最终选定此题

要求:
- 【推荐原因】结合DKT预测的知识点掌握概率，说明为何这道题对学生有价值
- 【筛选过程】说明DKT+Elo系统如何从题库候选题中，依据难度匹配最终确定此题
- 不要预测做完后的效果，不要描述完成此题后的变化
- 总字数80-130字，语言平实易懂
- 对输出中的关键词使用**粗体**标注，包括：知识点名称、DKT预测掌握度、筛选数量（如"X道"）、难度差距数值等重要数据`;

            case 'high':
                // 高DoX: 解释为什么推荐 + 如何筛选 + 做完后的多维度预期效果
                return `你是一个SQL学习系统的推荐助手。请用5-7句话(总共150-200字)全面解释为什么推荐这道题、系统如何筛选出它，以及完成后学生在多个维度上可以期待什么变化。

学生能力: Elo ${student_elo}
题目难度: Elo ${question_elo} (差距: ${eloGap}，${question_elo > student_elo ? '略高于' : question_elo < student_elo ? '略低于' : '匹配'}学生水平)
该题涉及知识点（DKT预测掌握概率）: ${kpText}
${chapter ? `章节: ${chapter}` : ''}
筛选过程: DKT LSTM序列模型识别薄弱点后，从${candidates_count}道候选题中经Elo难度匹配(目标正确率${targetPercent}%)筛选出${filtered_count}道，最终选定此题
预期正确率: ${accuracyPercent}%
${mastery_improvement ? `DKT预测掌握度提升: ${mastery_improvement}` : ''}

要求（必须覆盖以下四个部分，每部分至少一句，不能呈现方括号的文字）:
- 【推荐原因】结合DKT预测知识点掌握概率，说明为何这道题对学生有针对性价值
- 【筛选过程】DKT+Elo系统如何从候选题库中，依据难度匹配和目标正确率最终确定此题
- 【完成效果】完成此题后，该知识点的DKT预测掌握度预计从当前水平提升到什么程度，预期正确率是多少
- 【后续影响】掌握度提升后对后续章节学习、技能进阶或知识体系完善有何具体帮助
- 逻辑清晰，有因有果，四个部分均需使用具体数据或描述支撑
- 总字数150-200字
- 对输出中的关键词使用**粗体**标注，包括：知识点名称、DKT预测掌握度数据、筛选数量、预期正确率、预期提升幅度、后续影响描述等核心信息`;

            default:
                // 默认使用中等DoX
                return this.generateDoxPrompt('medium', decisionData);
        }
    }

    /**
     * 构建决策数据提示词（完整版，用于服务器端）
     */
    static buildDecisionPrompt(data) {
        const {
            student_elo,
            question_elo,
            expected_accuracy,
            weak_knowledge_points,
            knowledge_dependencies,
            candidates_count,
            filtered_count,
            exploration_mode,
            is_required,
            chapter,
            mastery_improvement,
            difficulty_match,
            target_win_rate
        } = data;

        let prompt = `请为学生生成推荐决策链解释。当前决策过程如下：

**学生能力评估：**
- 当前Elo能力值：${student_elo}
- 最薄弱知识点：${weak_knowledge_points || '无特定薄弱点'}

**题目筛选过程：**
`;

        if (exploration_mode) {
            prompt += `- 模式：探索模式（DKT ε-greedy机制，随机探测未充分练习的知识点）\n`;
        } else {
            prompt += `- 模式：利用模式（DKT LSTM序列模型预测识别薄弱知识点强化）\n`;
        }

        if (chapter) {
            prompt += `- 章节筛选：限定在「${chapter}」章节\n`;
        }

        prompt += `- 初始候选题目：${candidates_count}道
- 经难度预估模型筛选（目标正确率${target_win_rate || 0.7}，允许范围0.5-0.9）：保留${filtered_count}道
`;

        if (is_required) {
            prompt += `- 必做题优先策略：该题为课程必做题，加权30%\n`;
        }

        prompt += `
**最终推荐题目：**
- 题目难度Elo：${question_elo}
- 预期正确率：${Math.round(expected_accuracy * 100)}%
- 难度适配度：${Math.round(difficulty_match * 100)}%
`;

        if (mastery_improvement) {
            prompt += `- 预期掌握度提升：${mastery_improvement}\n`;
        }

        if (knowledge_dependencies) {
            prompt += `
**知识点依赖关系：**
${knowledge_dependencies}
`;
        }

        prompt += `
请将以上技术数据转化为一段流畅的决策链解释，让学生理解系统的选题逻辑。解释应该包括：
1. 当前学习状态诊断（DKT序列模型预测的知识点掌握概率）
2. 筛选规则和数量变化
3. 难度匹配原理（Elo难度匹配）
4. 预期学习效果

示例格式参考："系统当前选题决策过程如下：1）DKT深度知识追踪模型基于你的历史答题序列，预测你最薄弱知识点为'多表连接（JOIN）'（LSTM预测掌握概率0.38），其前置知识'单表查询与过滤'已达0.92，满足强化条件。2）次弱知识点为'子查询（EXISTS/NOT EXISTS）'（DKT预测0.51），同样具备强化价值。3）系统在试题库中筛选同时覆盖'多表连接（权重≥0.7）'且次要覆盖'子查询'的题目，共筛选出41道。4）进一步按Elo难度过滤：目标正确率0.45-0.60区间，最终锁定此题（预估正确率0.49）。因此系统为你推送此题，目标是让你在最近发展区内重点强化多表连接，同时顺带巩固子查询。DKT预测做对后掌握概率从0.38提升至0.48-0.55，属于最高性价比强化路径。"`;

        return prompt;
    }

    /**
     * 生成降级解释（当AI调用失败时）
     */
    static generateFallbackExplanation(data) {
        const {
            student_elo,
            question_elo,
            expected_accuracy,
            weak_knowledge_points = '整体知识掌握良好',
            candidates_count = 100,
            filtered_count = 3,
            exploration_mode = false,
            is_required = false,
            chapter
        } = data;

        let explanation = `系统推荐决策：`;

        if (exploration_mode) {
            explanation += `当前采用DKT探索模式，LSTM随机推荐知识点进行广度探测学习。`;
        } else if (weak_knowledge_points) {
            explanation += `1）DKT序列模型诊断显示你的薄弱知识点为${weak_knowledge_points}，需要重点强化。`;
        } else {
            explanation += `1）DKT模型预测你的整体掌握情况良好，系统为你选择综合题目进行巩固。`;
        }

        if (chapter) {
            explanation += `2）在「${chapter}」章节中筛选题目，`;
        } else {
            explanation += `2）在全部题库中筛选，`;
        }

        explanation += `初始候选${candidates_count}道，经难度匹配后保留${filtered_count}道。`;

        if (is_required) {
            explanation += `3）该题为课程必做题，优先推荐。`;
        }

        explanation += `4）最终选定此题（难度${question_elo}，你的能力${student_elo}），预期正确率${Math.round(expected_accuracy * 100)}%，处于最近发展区，DKT预测此题可有效提升知识点掌握度。`;

        return explanation;
    }

    /**
     * 从推荐理由对象构建决策数据
     * @param {Object} reason - 推荐理由对象
     * @param {Object} question - 题目对象
     * @returns {Object} 决策数据
     */
    static buildDecisionDataFromReason(reason, question) {
        console.log('构建决策数据，reason字段:', Object.keys(reason));
        console.log('question字段:', Object.keys(question));

        const decisionData = {
            student_elo: reason.student_elo || 1000,
            question_elo: reason.question_elo || 1000,
            expected_accuracy: (reason.expected_accuracy || 50) / 100,
            weak_knowledge_points: reason.weak_knowledge_points || '整体知识掌握良好',
            knowledge_dependencies: reason.knowledge_dependencies || null,
            candidates_count: reason.candidates_count || 100,
            filtered_count: reason.filtered_count || 3,
            exploration_mode: reason.exploration_mode || false,
            is_required: reason.is_required || false,
            chapter: question.chapter || null,
            mastery_improvement: reason.mastery_improvement || null,
            difficulty_match: (reason.difficulty_match || 0) / 100,
            target_win_rate: 0.7,
            question_knowledge_points: reason.question_knowledge_points || []
        };

        console.log('构建的决策数据:', decisionData);
        return decisionData;
    }

    /**
     * 获取DoX等级的中文显示名称
     */
    static getDoxLevelName(doxLevel) {
        const names = {
            'low': '简洁版',
            'medium': '标准版',
            'high': '详细版'
        };
        return names[doxLevel] || '标准版';
    }
}