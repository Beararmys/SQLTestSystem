const axios = require('axios');
const db = require('../models/database');

/**
 * 生成推荐决策链的AI解释
 * @param {Object} decisionData - 决策数据
 * @param {string} customPrompt - 自定义提示词(可选,用于DoX控制)
 * @returns {Promise<string>} AI生成的决策链解释
 */
async function generateDecisionChain(decisionData, customPrompt = null) {
    try {
        // 获取DeepSeek API配置
        const config = await getAIConfig();
        
        if (!config.deepseek_api_key) {
            throw new Error('未配置DeepSeek API密钥');
        }

        // 使用自定义提示词或默认构建提示词
        const prompt = customPrompt || buildDecisionPrompt(decisionData);

        // 调用DeepSeek API
        const response = await axios.post(
            'https://api.deepseek.com/chat/completions',
            {
                model: config.deepseek_model || 'deepseek-chat',
                messages: [
                    {
                        role: 'user',
                        content: prompt
                    }
                ],
                temperature: 0.3,
                max_tokens: 1000
            },
            {
                headers: {
                    'Authorization': `Bearer ${config.deepseek_api_key}`,
                    'Content-Type': 'application/json'
                },
                timeout: 15000
            }
        );

        const explanation = response.data.choices[0].message.content.trim();
        return explanation;

    } catch (error) {
        console.error('生成决策链失败:', error.message);
        // 返回降级解释
        return generateFallbackExplanation(decisionData);
    }
}

/**
 * 构建决策数据提示词
 */
function buildDecisionPrompt(data) {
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

    let prompt = `请为学生生成推荐决策链解释。当前决策过程如下（使用DKT深度知识追踪算法）：

**学生能力评估（DKT序列建模）：**
- 当前Elo能力值：${student_elo}
- DKT预测最薄弱知识点：${weak_knowledge_points || '无特定薄弱点'}

**题目筛选过程：**
`;

    if (exploration_mode) {
        prompt += `- 模式：探索模式（DKT ε-greedy机制，随机探测未充分练习的知识点）\n`;
    } else {
        prompt += `- 模式：利用模式（DKT LSTM预测识别薄弱知识点，针对性强化）\n`;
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
function generateFallbackExplanation(data) {
    const {
        student_elo,
        question_elo,
        expected_accuracy,
        weak_knowledge_points,
        candidates_count,
        filtered_count,
        exploration_mode,
        is_required,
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
 * 获取AI配置
 */
async function getAIConfig() {
    return new Promise((resolve, reject) => {
        const config = {};
        db.all('SELECT key, value FROM system_settings WHERE key LIKE "deepseek_%" OR key LIKE "ai_%"', (err, rows) => {
            if (err) {
                reject(err);
                return;
            }
            rows.forEach(row => {
                config[row.key] = row.value;
            });
            resolve(config);
        });
    });
}

module.exports = {
    generateDecisionChain
};
