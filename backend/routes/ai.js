const express = require('express');
const router = express.Router();
const db = require('../models/database');
const TimeUtils = require('../models/timeUtils');
const axios = require('axios');
const { v4: uuidv4 } = require('uuid');

// 获取AI配置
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

// 保存对话记录
function saveConversationRecord(student_id, conversation_id, role, content, tokens) {
    return new Promise((resolve, reject) => {
        const localTime = TimeUtils.getLocalDateTime();
        db.run(
            'INSERT INTO ai_conversations (student_id, conversation_id, role, content, tokens, created_at) VALUES (?, ?, ?, ?, ?, ?)',
            [student_id, conversation_id, role, content, tokens || 0, localTime],
            function(err) {
                if (err) {
                    reject(err);
                } else {
                    resolve(this.lastID);
                }
            }
        );
    });
}

// 获取对话历史
function getConversationHistory(student_id, conversation_id, limit = 20) {
    return new Promise((resolve, reject) => {
        db.all(
            'SELECT id, role, content, tokens, created_at FROM ai_conversations WHERE student_id = ? AND conversation_id = ? ORDER BY created_at ASC LIMIT ?',
            [student_id, conversation_id, limit],
            (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    // 转换时间为本地时间（处理旧数据中的UTC时间）
                    const convertedRows = rows.map(row => ({
                        ...row,
                        local_created_at: TimeUtils.utcToLocal(row.created_at)
                    }));
                    resolve(convertedRows);
                }
            }
        );
    });
}

// 获取用户的对话列表
function getUserConversations(student_id, limit = 10) {
    return new Promise((resolve, reject) => {
        db.all(
            `SELECT DISTINCT conversation_id, 
                    (SELECT content FROM ai_conversations WHERE conversation_id = ac.conversation_id AND role = 'user' ORDER BY created_at ASC LIMIT 1) as first_message,
                    MAX(created_at) as last_activity,
                    COUNT(*) as message_count
             FROM ai_conversations ac
             WHERE student_id = ?
             GROUP BY conversation_id
             ORDER BY last_activity DESC
             LIMIT ?`,
            [student_id, limit],
            (err, rows) => {
                if (err) {
                    reject(err);
                } else {
                    resolve(rows);
                }
            }
        );
    });
}

// AI对话接口（流式传输）
router.post('/chat', async (req, res) => {
    try {
        const { student_id, message, conversation_id: clientConversationId, question_context } = req.body;
        
        if (!student_id || !message) {
            return res.status(400).json({ 
                success: false, 
                message: '缺少必要参数：student_id 和 message' 
            });
        }

        // 获取AI配置
        const config = await getAIConfig();
        
        // 生成或使用现有的对话ID
        const conversation_id = clientConversationId || uuidv4();
        
        // 保存用户消息
        await saveConversationRecord(student_id, conversation_id, 'user', message);
        
        // 获取对话历史（最多最近10轮对话）
        const history = await getConversationHistory(student_id, conversation_id, 20);
        
        // 构建消息历史，用于DeepSeek API
        const messages = [];
        
        // 添加系统提示
        let systemPrompt = config.ai_system_prompt || '你是一个专业的SQL学习助手，帮助学生解答SQL相关问题。';
        
        // 如果有题目上下文，添加到系统提示中
        if (question_context) {
            systemPrompt += '\n\n【当前题目信息】\n';
            systemPrompt += `题目：${question_context.question_title}\n`;
            
            if (question_context.question_description) {
                systemPrompt += `描述：${question_context.question_description}\n`;
            }
            
            if (question_context.question_type === 'code') {
                systemPrompt += `\n学生提交的SQL语句：\n${question_context.student_answer}\n`;
                
                if (question_context.table_schema) {
                    systemPrompt += `\n表结构：\n${question_context.table_schema}\n`;
                }
                
                if (question_context.reference_data) {
                    systemPrompt += `\n参考数据：\n${question_context.reference_data}\n`;
                }
            } else {
                systemPrompt += `学生选择的答案：${question_context.student_answer}\n`;
            }
            
            if (question_context.error_analysis) {
                systemPrompt += `\n系统分析：${question_context.error_analysis}\n`;
            }
            
            systemPrompt += '\n请根据以上信息，针对性地回答学生的问题，帮助学生理解错误原因和正确的解题思路。';
        }
        
        messages.push({
            role: 'system',
            content: systemPrompt
        });
        
        // 添加历史消息（限制总token数，这里简单限制条数）
        history.forEach(record => {
            messages.push({
                role: record.role,
                content: record.content
            });
        });
        
        // 设置SSE响应头
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no'); // 禁用nginx缓冲
        
        // 发送对话ID
        res.write(`data: ${JSON.stringify({ type: 'conversation_id', conversation_id })}\n\n`);
        
        let fullReply = '';
        let tokensUsed = 0;
        
        // 调用DeepSeek API（流式）
        const deepseekResponse = await axios.post(
            'https://api.deepseek.com/chat/completions',
            {
                model: config.deepseek_model || 'deepseek-chat',
                messages: messages,
                temperature: parseFloat(config.ai_temperature) || 0.7,
                max_tokens: parseInt(config.ai_max_tokens) || 1000,
                stream: true
            },
            {
                headers: {
                    'Authorization': `Bearer ${config.deepseek_api_key}`,
                    'Content-Type': 'application/json'
                },
                responseType: 'stream',
                timeout: 60000 // 60秒超时
            }
        );
        
        // 处理流式响应
        deepseekResponse.data.on('data', (chunk) => {
            const lines = chunk.toString().split('\n').filter(line => line.trim() !== '');
            
            for (const line of lines) {
                if (line.startsWith('data: ')) {
                    const data = line.slice(6);
                    
                    if (data === '[DONE]') {
                        // 流结束
                        res.write(`data: ${JSON.stringify({ type: 'done' })}\n\n`);
                        return;
                    }
                    
                    try {
                        const parsed = JSON.parse(data);
                        const delta = parsed.choices?.[0]?.delta;
                        
                        if (delta?.content) {
                            const content = delta.content;
                            fullReply += content;
                            
                            // 发送内容块
                            res.write(`data: ${JSON.stringify({ type: 'content', content })}\n\n`);
                        }
                        
                        // 获取token使用情况
                        if (parsed.usage) {
                            tokensUsed = parsed.usage.total_tokens || 0;
                        }
                    } catch (e) {
                        console.error('解析流数据错误:', e);
                    }
                }
            }
        });
        
        deepseekResponse.data.on('end', async () => {
            try {
                // 保存完整的AI回复
                await saveConversationRecord(student_id, conversation_id, 'assistant', fullReply, tokensUsed);
                
                // 发送完成信息
                res.write(`data: ${JSON.stringify({ 
                    type: 'complete', 
                    tokens_used: tokensUsed,
                    model: config.deepseek_model || 'deepseek-chat'
                })}\n\n`);
                
                res.end();
            } catch (error) {
                console.error('保存AI回复失败:', error);
                res.write(`data: ${JSON.stringify({ 
                    type: 'error', 
                    message: '保存回复失败' 
                })}\n\n`);
                res.end();
            }
        });
        
        deepseekResponse.data.on('error', (error) => {
            console.error('流式响应错误:', error);
            res.write(`data: ${JSON.stringify({ 
                type: 'error', 
                message: error.message 
            })}\n\n`);
            res.end();
        });
        
    } catch (error) {
        console.error('AI对话错误:', error);
        
        // 如果已经开始SSE传输，发送错误事件
        if (res.headersSent) {
            res.write(`data: ${JSON.stringify({ 
                type: 'error', 
                message: error.message 
            })}\n\n`);
            res.end();
            return;
        }
        
        // 根据错误类型返回相应的错误信息
        if (error.response) {
            // DeepSeek API返回的错误
            const status = error.response.status;
            const data = error.response.data;
            
            if (status === 401) {
                return res.status(401).json({ 
                    success: false, 
                    message: 'API密钥无效或已过期' 
                });
            } else if (status === 429) {
                return res.status(429).json({ 
                    success: false, 
                    message: 'API调用频率超限，请稍后再试' 
                });
            } else {
                return res.status(500).json({ 
                    success: false, 
                    message: `DeepSeek API错误: ${data.error?.message || '未知错误'}` 
                });
            }
        } else if (error.request) {
            // 请求发出但没有收到响应
            return res.status(503).json({ 
                success: false, 
                message: '无法连接到AI服务，请检查网络连接' 
            });
        } else {
            // 其他错误
            return res.status(500).json({ 
                success: false, 
                message: `服务器内部错误: ${error.message}` 
            });
        }
    }
});

// 获取对话历史接口
router.get('/conversations', (req, res) => {
    const { student_id } = req.query;
    
    if (!student_id) {
        return res.status(400).json({ 
            success: false, 
            message: '缺少必要参数：student_id' 
        });
    }
    
    getUserConversations(student_id)
        .then(conversations => {
            res.json({
                success: true,
                data: conversations
            });
        })
        .catch(error => {
            console.error('获取对话列表错误:', error);
            res.status(500).json({ 
                success: false, 
                message: '获取对话列表失败' 
            });
        });
});

// 获取特定对话的详细消息
router.get('/conversations/:conversation_id', (req, res) => {
    const { student_id } = req.query;
    const { conversation_id } = req.params;
    
    if (!student_id) {
        return res.status(400).json({ 
            success: false, 
            message: '缺少必要参数：student_id' 
        });
    }
    
    getConversationHistory(student_id, conversation_id, 50)
        .then(messages => {
            res.json({
                success: true,
                data: {
                    conversation_id,
                    messages
                }
            });
        })
        .catch(error => {
            console.error('获取对话详情错误:', error);
            res.status(500).json({ 
                success: false, 
                message: '获取对话详情失败' 
            });
        });
});

// 获取AI配置接口（只读，用于前端初始化）
router.get('/settings', (req, res) => {
    getAIConfig()
        .then(config => {
            // 过滤掉敏感信息，只返回必要的配置
            const safeConfig = {
                model: config.deepseek_model,
                temperature: config.ai_temperature,
                max_tokens: config.ai_max_tokens,
                system_prompt_preview: config.ai_system_prompt ? 
                    config.ai_system_prompt.substring(0, 100) + '...' : ''
            };
            
            res.json({
                success: true,
                data: safeConfig
            });
        })
        .catch(error => {
            console.error('获取AI配置错误:', error);
            res.status(500).json({ 
                success: false, 
                message: '获取AI配置失败' 
            });
        });
});

// 生成决策链解释（代理端点，前端直接调用）
router.post('/generate-decision-chain', async (req, res) => {
    try {
        const { student_id, prompt } = req.body;

        if (!student_id || !prompt) {
            return res.status(400).json({
                success: false,
                message: '缺少必要参数：student_id 和 prompt'
            });
        }

        // 获取AI配置
        const config = await getAIConfig();

        if (!config.deepseek_api_key) {
            return res.status(500).json({
                success: false,
                message: 'AI服务未配置'
            });
        }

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

        res.json({
            success: true,
            data: explanation
        });

    } catch (error) {
        console.error('生成决策链失败:', error.message);

        // 返回降级解释
        res.json({
            success: false,
            message: 'AI解释生成失败',
            data: '系统推荐决策：此题难度适中，适合当前水平练习。'
        });
    }
});

module.exports = router;
