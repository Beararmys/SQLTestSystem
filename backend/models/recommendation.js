const db = require('./database');
const dktModel = require('./dktModel');

/**
 * DKT更新函数 - 根据单次作答结果，调用DKT LSTM模型更新学生知识点掌握概率
 * 与 updateBKT 保持完全相同的函数签名，exam.js 只需修改 import 名即可
 * @param {number} studentId - 学生ID
 * @param {number} questionId - 题目ID
 * @param {boolean} result - 答题结果：true为正确，false为错误
 * @param {number} submitCount - 提交次数（默认≥1）
 * @param {number} timeSpent - 作答耗时（秒）
 * @returns {Promise<Object>} 返回更新后的知识点掌握概率字典
 */
async function updateDKT(studentId, questionId, result, submitCount = 1, timeSpent = 0) {
    // 触发增量训练计数
    dktModel.triggerIncrementalTrain(db);

    try {
        // 调用 DKT LSTM 前向推理，获取当前学生所有知识点的掌握概率
        const masteryMap = await dktModel.predictMastery(studentId, db);

        if (!masteryMap || masteryMap.size === 0) {
            console.warn(`[DKT] 学生 ${studentId} 推理结果为空，跳过掌握度更新`);
            return {};
        }

        // 将 DKT 预测的掌握概率写入 student_knowledge_mastery 表（与 BKT 接口完全兼容）
        const updates = {};
        const updatePromises = [];

        for (const [kpId, mastery] of masteryMap) {
            const clampedMastery = Math.max(0.01, Math.min(0.99, mastery));
            updates[kpId] = clampedMastery;

            updatePromises.push(new Promise((resolve) => {
                db.run(
                    `INSERT OR REPLACE INTO student_knowledge_mastery 
                     (student_id, knowledge_point_id, p_mastery, last_updated) 
                     VALUES (?, ?, ?, datetime('now'))`,
                    [studentId, kpId, clampedMastery],
                    (err) => {
                        if (err) {
                            console.error(`[DKT] 更新知识点 ${kpId} 掌握度失败:`, err.message);
                        }
                        resolve();
                    }
                );
            }));
        }

        await Promise.all(updatePromises);
        console.log(`[DKT] 学生 ${studentId} 掌握度更新完成，涉及 ${masteryMap.size} 个知识点`);
        return updates;

    } catch (e) {
        console.error('[DKT] updateDKT 失败:', e.message);
        // 失败时不抛出异常，保证答题流程不中断
        return {};
    }
}

/**
 * Elo更新函数 - 根据作答结果，动态调整学生整体能力和题目难度分值
 * @param {number} studentId - 学生ID
 * @param {number} questionId - 题目ID
 * @param {boolean} result - 答题结果：true为正确，false为错误
 * @param {number} submitCount - 提交次数（默认≥1）
 * @param {number} timeSpent - 作答耗时（秒）
 * @returns {Promise<Object>} 返回更新前后的Elo分数
 */
async function updateElo(studentId, questionId, result, submitCount = 1, timeSpent = 0) {
    return new Promise((resolve, reject) => {
        // 开始事务
        db.run('BEGIN TRANSACTION', (err) => {
            if (err) {
                return reject(new Error(`开始事务失败: ${err.message}`));
            }

            // 获取K因子（系统参数）
            db.get(
                "SELECT value FROM system_settings WHERE key = 'elo_k_factor'",
                (err, kFactorRow) => {
                    if (err) {
                        db.run('ROLLBACK');
                        return reject(new Error(`获取K因子失败: ${err.message}`));
                    }

                    const baseK = kFactorRow ? parseFloat(kFactorRow.value) : 32;

                    // 获取学生和题目的当前Elo，同时查询学生历史答题数（用于动态K因子）
                    db.get(
                        `SELECT s.elo, COUNT(a.id) as answer_count
                         FROM students s
                         LEFT JOIN answers a ON a.student_id = s.student_id
                         WHERE s.id = ?`,
                        [studentId],
                        (err, studentRow) => {
                            if (err || !studentRow) {
                                db.run('ROLLBACK');
                                return reject(new Error(`获取学生Elo失败: ${err ? err.message : '学生不存在'}`));
                            }

                            const studentElo = studentRow.elo;
                            const studentAnswerCount = studentRow.answer_count || 0;

                            // 动态K因子：新生用大K快速定位，老生用小K稳定微调
                            let dynamicK;
                            if (studentAnswerCount < 20) {
                                dynamicK = 40;   // 新生：快速定位阶段
                            } else if (studentAnswerCount < 60) {
                                dynamicK = 24;   // 中期：适度调整
                            } else {
                                dynamicK = 12;   // 稳定期：精细微调
                            }
                            // 若管理员修改了系统K值，按比例缩放动态K（保留可调性）
                            dynamicK = dynamicK * (baseK / 32);

                            db.get(
                                'SELECT elo FROM questions WHERE id = ?',
                                [questionId],
                                (err, questionRow) => {
                                    if (err || !questionRow) {
                                        db.run('ROLLBACK');
                                        return reject(new Error(`获取题目Elo失败: ${err.message}`));
                                    }

                                    const questionElo = questionRow.elo;

                                    // 计算预期正确率
                                    const expected = 1 / (1 + Math.pow(10, (questionElo - studentElo) / 400));

                                    // 计算实际得分（考虑提交次数和耗时调整）
                                    let score = result ? 1.0 : 0.0;
                                    
                                    // 提交次数调整
                                    if (submitCount > 1) {
                                        score *= (1.0 / submitCount);
                                    }
                                    
                                    // 时间调整（假设平均耗时30秒，超过2倍则打折）
                                    const timeAvg = 30;
                                    if (timeSpent > 2 * timeAvg) {
                                        score *= 0.8;
                                    }
                                    
                                    score = Math.max(0.0, Math.min(1.0, score));

                                    // 计算学生Elo变化（使用动态K因子）
                                    const delta = dynamicK * (score - expected);
                                    const newStudentElo = studentElo + delta;
                                    
                                    // 题目难度修正机制：样本充足时分级微调
                                    db.get(
                                        'SELECT COUNT(*) as answer_count FROM answers WHERE question_id = ?',
                                        [questionId],
                                        (err, countRow) => {
                                            const answerCount = countRow ? countRow.answer_count : 0;
                                            let newQuestionElo = questionElo;
                                            
                                            // 分级题目K因子：10次即开始调整，30次后加快收敛
                                            // 65名学生的样本量足以支撑可靠收敛，放宽单次幅度至±20
                                            let questionKFactor = 0;
                                            if (answerCount >= 10 && answerCount < 30) {
                                                questionKFactor = 4;
                                            } else if (answerCount >= 30) {
                                                questionKFactor = 6;
                                            }
                                            
                                            if (questionKFactor > 0) {
                                                const questionDelta = questionKFactor * (score - expected);
                                                newQuestionElo = questionElo - questionDelta;
                                                // 单次幅度限制放宽到±20（相比原来的±10）
                                                newQuestionElo = Math.max(questionElo - 20, Math.min(questionElo + 20, newQuestionElo));
                                            }

                                            // 更新学生Elo
                                            db.run(
                                                'UPDATE students SET elo = ? WHERE id = ?',
                                                [newStudentElo, studentId],
                                                (err) => {
                                                    if (err) {
                                                        db.run('ROLLBACK');
                                                        return reject(new Error(`更新学生Elo失败: ${err.message}`));
                                                    }

                                                    // 仅在需要时更新题目Elo
                                                    if (newQuestionElo !== questionElo) {
                                                        db.run(
                                                            'UPDATE questions SET elo = ? WHERE id = ?',
                                                            [newQuestionElo, questionId],
                                                            (err) => {
                                                                if (err) {
                                                                    console.warn(`更新题目Elo失败: ${err.message}`);
                                                                }
                                                                commitTransaction();
                                                            }
                                                        );
                                                    } else {
                                                        commitTransaction();
                                                    }

                                                    function commitTransaction() {
                                                        db.run('COMMIT', (err) => {
                                                            if (err) {
                                                                db.run('ROLLBACK');
                                                                reject(new Error(`提交事务失败: ${err.message}`));
                                                            } else {
                                                                resolve({
                                                                    oldStudentElo: studentElo,
                                                                    newStudentElo: newStudentElo,
                                                                    oldQuestionElo: questionElo,
                                                                    newQuestionElo: newQuestionElo,
                                                                    expected: expected,
                                                                    actualScore: score,
                                                                    delta: delta,
                                                                    questionAdjusted: newQuestionElo !== questionElo
                                                                });
                                                            }
                                                        });
                                                    }
                                                }
                                            );
                                        }
                                    );
                                }
                            );
                        }
                    );
                }
            );
        });
    });
}

/**
 * 下一题推荐函数 - 综合DKT（深度知识追踪）和Elo，为学生推荐最适合的下一题
 * DKT通过LSTM序列模型预测各知识点掌握概率，识别薄弱点；Elo用于难度匹配
 * @param {number} studentId - 学生ID
 * @param {Object} options - 可选参数
 * @param {string} options.chapter - 章节筛选参数（可选）
 * @param {number} options.masteryThreshold - 薄弱知识点阈值（默认0.8）
 * @param {number} options.targetWinRate - 目标正确率（默认0.7）
 * @param {number} options.excludeRecent - 排除最近N次题目（默认10）
 * @returns {Promise<Object>} 返回推荐的题目和解释
 */
async function recommendNext(studentId, options = {}) {
    return new Promise((resolve, reject) => {
        const {
            chapter = null,
            masteryThreshold = 0.8,
            targetWinRate = 0.7,
            excludeRecent = 10,
            excludeIds = []
        } = options;

        // 优化：合并前3个系统参数查询（mastery_threshold 同时兼容 dkt/bkt 配置键）
        const systemParamsQuery = `
            SELECT key, value FROM system_settings 
            WHERE key IN ('dkt_mastery_threshold', 'bkt_mastery_threshold', 'recommend_expected_win_rate_min', 'recommend_expected_win_rate_max')
        `;
        
        db.all(systemParamsQuery, [], (err, params) => {
            const paramsMap = {};
            if (!err && params) {
                params.forEach(p => {
                    paramsMap[p.key] = parseFloat(p.value);
                });
            }
            
            // dkt_mastery_threshold 优先；兼容旧 bkt_mastery_threshold 键
            const finalThreshold = paramsMap['dkt_mastery_threshold'] || paramsMap['bkt_mastery_threshold'] || masteryThreshold;
            const minRate = paramsMap['recommend_expected_win_rate_min'] || 0.5;
            const maxRate = paramsMap['recommend_expected_win_rate_max'] || 0.9;
                    
            // 1. 获取学生Elo、文本学号和知识点掌握情况
            db.get(
                'SELECT elo, student_id as student_id_text FROM students WHERE id = ?',
                [studentId],
                (err, studentRow) => {
                    if (err || !studentRow) {
                        return reject(new Error(`获取学生信息失败: ${err ? err.message : '学生不存在'}`));
                    }

                    const studentElo = studentRow.elo;
                    // answers 表 student_id 字段存的是文本学号，必须用此值查询
                    const studentIdText = studentRow.student_id_text;

                    // 获取学生知识点掌握情况（应用时间衰减）
                    db.all(
                        `SELECT skm.knowledge_point_id, skm.p_mastery, kp.name,
                                skm.last_updated,
                                julianday('now') - julianday(skm.last_updated) as days_since_update
                         FROM student_knowledge_mastery skm
                         JOIN knowledge_points kp ON skm.knowledge_point_id = kp.id
                         WHERE skm.student_id = ?`,
                        [studentId],
                        (err, masteryRows) => {
                            if (err) {
                                return reject(new Error(`获取知识点掌握情况失败: ${err.message}`));
                            }
                            
                            // 应用遗忘曲线：掌握度 = 原掌握度 × exp(-λ × days)
                            // λ = 0.02 表示约35天衰减到原来的50%
                            const forgettingRate = 0.02;
                            masteryRows = masteryRows.map(row => {
                                const daysSince = row.days_since_update || 0;
                                const decayFactor = Math.exp(-forgettingRate * daysSince);
                                const adjustedMastery = row.p_mastery * decayFactor;
                                return {
                                    ...row,
                                    p_mastery: adjustedMastery,
                                    original_mastery: row.p_mastery,
                                    decay_applied: daysSince > 0
                                };
                            });

                            // 2. 识别薄弱知识点
                            const weakKnowledgePoints = masteryRows
                                .filter(row => row.p_mastery < finalThreshold)
                                .map(row => row.knowledge_point_id);

                            let targetKnowledgePoints = weakKnowledgePoints;
                            let explorationMode = false;
                            
                            // ε-greedy探索机制：10%概率进行探索
                            const epsilon = 0.1;
                            const shouldExplore = Math.random() < epsilon;
                            
                            if (shouldExplore && masteryRows.length > 0) {
                                // 探索模式：随机选择1-2个知识点（包括已掌握的）
                                explorationMode = true;
                                const shuffled = [...masteryRows].sort(() => Math.random() - 0.5);
                                targetKnowledgePoints = shuffled
                                    .slice(0, Math.min(2, shuffled.length))
                                    .map(row => row.knowledge_point_id);
                            } else if (targetKnowledgePoints.length === 0 && masteryRows.length > 0) {
                                // 利用模式：如果没有薄弱知识点，取掌握度最低的1-2个
                                const sortedByMastery = [...masteryRows]
                                    .sort((a, b) => a.p_mastery - b.p_mastery);
                                targetKnowledgePoints = sortedByMastery
                                    .slice(0, Math.min(2, sortedByMastery.length))
                                    .map(row => row.knowledge_point_id);
                            }

                            // 3. 构建候选题列表
                            // 排除策略：严格排除所有答对过的题目 + 排除最近做过的题目
                            // 仅当候选池耗尽时，终极兜底才允许答对过的题目出现
                            let queryAll = `
                                SELECT DISTINCT q.id, q.title, q.elo, q.difficulty, q.chapter, q.is_required
                                FROM questions q
                                JOIN question_knowledge_points qkp ON q.id = qkp.question_id
                                WHERE qkp.knowledge_point_id IN (${targetKnowledgePoints.map(() => '?').join(',')})
                            `;
                            
                            const paramsAll = [...targetKnowledgePoints];

                            // 添加章节筛选条件
                            if (chapter) {
                                queryAll += ` AND q.chapter = ?`;
                                paramsAll.push(chapter);
                            }

                            // 严格排除所有答对过的题目
                            queryAll += `
                                AND q.id NOT IN (
                                    SELECT DISTINCT question_id FROM answers 
                                    WHERE student_id = ? AND is_correct = 1
                                )
                            `;
                            paramsAll.push(studentIdText);

                            // 排除最近 excludeRecent 次做过的题目（无论对错）
                            queryAll += `
                                AND q.id NOT IN (
                                    SELECT question_id FROM answers
                                    WHERE student_id = ?
                                    ORDER BY created_at DESC
                                    LIMIT ?
                                )
                            `;
                            paramsAll.push(studentIdText, excludeRecent);

                            // 如果目标知识点为空，回退到所有题目
                            if (targetKnowledgePoints.length === 0) {
                                queryAll = `
                                    SELECT q.id, q.title, q.elo, q.difficulty, q.chapter, q.is_required
                                    FROM questions q
                                    WHERE 1=1
                                `;
                                paramsAll.length = 0;
                                
                                if (chapter) {
                                    queryAll += ` AND q.chapter = ?`;
                                    paramsAll.push(chapter);
                                }
                                
                                // 严格排除所有答对过的题目
                                queryAll += `
                                    AND q.id NOT IN (
                                        SELECT DISTINCT question_id FROM answers 
                                        WHERE student_id = ? AND is_correct = 1
                                    )
                                `;
                                paramsAll.push(studentIdText);

                                // 排除最近 excludeRecent 次做过的题目（无论对错）
                                queryAll += `
                                    AND q.id NOT IN (
                                        SELECT question_id FROM answers
                                        WHERE student_id = ?
                                        ORDER BY created_at DESC
                                        LIMIT ?
                                    )
                                `;
                                paramsAll.push(studentIdText, excludeRecent);
                            }

                            // 排除本轮已展示的题目（刷新时避免重复出现）
                            if (excludeIds && excludeIds.length > 0) {
                                queryAll += ` AND q.id NOT IN (${excludeIds.map(() => '?').join(',')})`;
                                paramsAll.push(...excludeIds);
                            }

                            // 4. 执行查询并智能排序
                            db.all(queryAll, paramsAll, (err, allQuestions) => {
                                if (err) {
                                    return reject(new Error(`查询题目失败: ${err.message}`));
                                }

                                // 如果没有候选题目，尝试终极兜底：不排除答对记录，直接随机推荐
                                if (!allQuestions || allQuestions.length === 0) {
                                    const ultimateQuery = `
                                        SELECT q.id, q.title, q.elo, q.difficulty, q.chapter, q.is_required
                                        FROM questions q
                                        WHERE 1=1
                                        ${chapter ? 'AND q.chapter = ?' : ''}
                                        AND q.id NOT IN (
                                            SELECT question_id FROM answers
                                            WHERE student_id = ?
                                            ORDER BY created_at DESC
                                            LIMIT ?
                                        )
                                        ORDER BY RANDOM()
                                        LIMIT 3
                                    `;
                                    const ultimateParams = [];
                                    if (chapter) ultimateParams.push(chapter);
                                    ultimateParams.push(studentIdText, excludeRecent);
                                    
                                    db.all(ultimateQuery, ultimateParams, (err2, ultimateQuestions) => {
                                        if (err2 || !ultimateQuestions || ultimateQuestions.length === 0) {
                                            return resolve({
                                                question_ids: [],
                                                reason: '暂无合适的推荐题目（当前章节题目已全部做过）',
                                                candidates: []
                                            });
                                        }
                                        const scored = ultimateQuestions.map(q => {
                                            const expected = 1 / (1 + Math.pow(10, (q.elo - studentElo) / 400));
                                            const distanceToTarget = Math.abs(expected - targetWinRate);
                                            const difficultyScore = 1 - Math.min(1, distanceToTarget / 0.5);
                                            const requiredBonus = q.is_required === 1 ? 0.3 : 0;
                                            return { ...q, expected_rate: expected, distance_to_target: distanceToTarget, difficulty_score: difficultyScore, total_score: difficultyScore * 0.7 + requiredBonus };
                                        });
                                        completeRecommendation(scored, { candidatesCount: scored.length, filteredCount: scored.length });
                                    });
                                    return;
                                }

                                // 5. 计算每个题目的推荐分数（综合考虑难度匹配和是否必做）
                                const scoredQuestions = allQuestions.map(q => {
                                    const expected = 1 / (1 + Math.pow(10, (q.elo - studentElo) / 400));
                                    const distanceToTarget = Math.abs(expected - targetWinRate);
                                    
                                    // 综合评分：难度匹配(70%) + 必做优先(30%)
                                    // 距离越小越好(归一化到0-1)，必做题加分
                                    const difficultyScore = 1 - Math.min(1, distanceToTarget / 0.5);
                                    const requiredBonus = q.is_required === 1 ? 0.3 : 0;
                                    const totalScore = difficultyScore * 0.7 + requiredBonus;
                                    
                                    return {
                                        ...q,
                                        expected_rate: expected,
                                        distance_to_target: distanceToTarget,
                                        difficulty_score: difficultyScore,
                                        total_score: totalScore
                                    };
                                });

                                // 过滤到合理正确率范围内，同时限制Elo绝对距离（±500）
                                // 防止题目Elo在收敛过程中偏差过大时干扰推荐
                                // 注意：窗口设为500（原300），避免候选池过小导致无题可推荐
                                const ELO_WINDOW = 500;
                                let filteredQuestions = scoredQuestions.filter(q =>
                                    q.expected_rate >= minRate &&
                                    q.expected_rate <= maxRate &&
                                    Math.abs(q.elo - studentElo) <= ELO_WINDOW
                                );

                                // 选择得分最高的题目
                                let questionsToSelect = filteredQuestions.length > 0 
                                    ? filteredQuestions 
                                    : scoredQuestions;
                                
                                questionsToSelect.sort((a, b) => b.total_score - a.total_score);
                                
                                // 确保推荐3道题：如果不足，逐步放宽筛选条件
                                let recommendedQuestions = questionsToSelect.slice(0, 3);
                                
                                // 如果推荐数量不足3道，尝试放宽条件
                                if (recommendedQuestions.length < 3) {
                                    // 第一步：包含所有候选题（不限制正确率范围）
                                    if (scoredQuestions.length >= 3) {
                                        scoredQuestions.sort((a, b) => b.total_score - a.total_score);
                                        recommendedQuestions = scoredQuestions.slice(0, 3);
                                    } 
                                    // 第二步：如果还是不足，放宽知识点限制
                                    else if (targetKnowledgePoints.length > 0) {
                                        // 查询所有未被最近答对的题目（不限知识点），同时排除最近做过的题目
                                        const fallbackQuery = `
                                            SELECT q.id, q.title, q.elo, q.difficulty, q.chapter, q.is_required
                                            FROM questions q
                                            WHERE q.id NOT IN (
                                                SELECT DISTINCT question_id FROM answers 
                                                WHERE student_id = ? AND is_correct = 1
                                            )
                                            AND q.id NOT IN (
                                                SELECT question_id FROM answers
                                                WHERE student_id = ?
                                                ORDER BY created_at DESC
                                                LIMIT ?
                                            )
                                            ${chapter ? 'AND q.chapter = ?' : ''}
                                            ORDER BY RANDOM()
                                            LIMIT ?
                                        `;
                                        const fallbackParams = [studentIdText, studentIdText, excludeRecent];
                                        if (chapter) fallbackParams.push(chapter);
                                        fallbackParams.push(3 - recommendedQuestions.length);
                                        
                                        // 这里需要同步查询来补充题目
                                        db.all(fallbackQuery, fallbackParams, (err, fallbackQuestions) => {
                                            if (!err && fallbackQuestions && fallbackQuestions.length > 0) {
                                                // 合并推荐题目
                                                const existingIds = new Set(recommendedQuestions.map(q => q.id));
                                                const additionalQuestions = fallbackQuestions
                                                    .filter(q => !existingIds.has(q.id))
                                                    .map(q => {
                                                        const expected = 1 / (1 + Math.pow(10, (q.elo - studentElo) / 400));
                                                        const distanceToTarget = Math.abs(expected - targetWinRate);
                                                        const difficultyScore = 1 - Math.min(1, distanceToTarget / 0.5);
                                                        const requiredBonus = q.is_required === 1 ? 0.3 : 0;
                                                        const totalScore = difficultyScore * 0.7 + requiredBonus;
                                                        return {
                                                            ...q,
                                                            expected_rate: expected,
                                                            distance_to_target: distanceToTarget,
                                                            difficulty_score: difficultyScore,
                                                            total_score: totalScore
                                                        };
                                                    });
                                                
                                                recommendedQuestions = [...recommendedQuestions, ...additionalQuestions];
                                            }
                                            
                                            // 返回最终结果（确保至少有题目或返回空）
                                            completeRecommendation(recommendedQuestions, { candidatesCount: allQuestions.length, filteredCount: filteredQuestions.length });
                                        });
                                        return; // 等待异步查询完成
                                    }
                                }

                                // 如果没有使用异步补充，直接返回结果
                                completeRecommendation(recommendedQuestions, { candidatesCount: allQuestions.length, filteredCount: filteredQuestions.length });
                                
                                // 完成推荐的函数
                                function completeRecommendation(finalRecommendedQuestions, counts) {
                                    const _candidatesCount = (counts && counts.candidatesCount != null) ? counts.candidatesCount : finalRecommendedQuestions.length;
                                    const _filteredCount = (counts && counts.filteredCount != null) ? counts.filteredCount : finalRecommendedQuestions.length;
                                    // 如果没有题目，返回空
                                    if (finalRecommendedQuestions.length === 0) {
                                        return resolve({
                                            question_ids: [],
                                            reason: '暂无合适的推荐题目（所有题目已答对或无符合条件的题目）',
                                            candidates: []
                                        });
                                    }

                                    const hasRequired = finalRecommendedQuestions.some(q => q.is_required === 1);

                                    // 6. 生成解释文本
                                    const weakKpNames = masteryRows
                                        .filter(row => targetKnowledgePoints.includes(row.knowledge_point_id))
                                        .map(row => `${row.name} (掌握${Math.round(row.p_mastery * 100)}%)`);
                                    
                                    let reason;
                                    if (explorationMode) {
                                        // 探索模式说明
                                        reason = `[探索模式] DKT随机探测知识点：${weakKpNames.join('、')}（预期正确率${Math.round(finalRecommendedQuestions[0].expected_rate * 100)}%）`;
                                    } else if (weakKpNames.length > 0) {
                                        if (hasRequired) {
                                            reason = `DKT序列模型预测${weakKpNames.join('、')}掌握度待提升，推荐难度匹配题目（含必做题，预期正确率${Math.round(finalRecommendedQuestions[0].expected_rate * 100)}%）`;
                                        } else {
                                            reason = `DKT序列模型预测${weakKpNames.join('、')}掌握度待提升，难度匹配（预期正确率${Math.round(finalRecommendedQuestions[0].expected_rate * 100)}%）`;
                                        }
                                    } else {
                                        if (hasRequired) {
                                            reason = `基于DKT整体掌握评估，推荐难度匹配题目（含必做题，预期正确率${Math.round(finalRecommendedQuestions[0].expected_rate * 100)}%）`;
                                        } else {
                                            reason = `基于DKT整体掌握评估，难度匹配（预期正确率${Math.round(finalRecommendedQuestions[0].expected_rate * 100)}%）`;
                                        }
                                    }

                                    // 添加章节筛选信息
                                    if (chapter) {
                                        reason += `，章节：${chapter}`;
                                    }

                                    resolve({
                                        question_ids: finalRecommendedQuestions.map(q => q.id),
                                        question_titles: finalRecommendedQuestions.map(q => q.title),
                                        expected_rates: finalRecommendedQuestions.map(q => q.expected_rate),
                                        reason: reason,
                                        student_elo: studentElo,
                                        question_elos: finalRecommendedQuestions.map(q => q.elo),
                                        candidates_count: _candidatesCount,
                                        filtered_count: _filteredCount,
                                        recommended_questions: finalRecommendedQuestions,
                                        has_required: hasRequired,
                                        exploration_mode: explorationMode,
                                        chapter: chapter
                                    });
                                }
                            });
                        }
                    );
                }
            );
        });
    });
}

/**
 * 快速诊断测试 - 通过5题二分法定位学生初始Elo
 * @param {number} studentId - 学生ID
 * @param {Array} diagnosticResults - 诊断测试结果数组 [{questionId, isCorrect, questionElo}]
 * @returns {Promise<Object>} 返回估计的Elo分数
 */
async function quickDiagnostic(studentId, diagnosticResults) {
    return new Promise((resolve, reject) => {
        if (!diagnosticResults || diagnosticResults.length === 0) {
            return reject(new Error('诊断结果不能为空'));
        }

        // 基于二分法估算Elo
        let eloEstimate = 1200; // 初始中值
        let lowerBound = 800;
        let upperBound = 1600;

        diagnosticResults.forEach(result => {
            const { questionElo, isCorrect } = result;
            
            if (isCorrect) {
                // 做对了，能力至少达到题目难度
                lowerBound = Math.max(lowerBound, questionElo - 100);
            } else {
                // 做错了，能力低于题目难度
                upperBound = Math.min(upperBound, questionElo + 100);
            }
        });

        // 最终估计值取中值
        eloEstimate = Math.round((lowerBound + upperBound) / 2);

        // 更新学生Elo
        db.run(
            'UPDATE students SET elo = ? WHERE id = ?',
            [eloEstimate, studentId],
            function(err) {
                if (err) {
                    return reject(new Error(`更新学生Elo失败: ${err.message}`));
                }

                resolve({
                    success: true,
                    studentId: studentId,
                    estimatedElo: eloEstimate,
                    confidenceInterval: [lowerBound, upperBound],
                    diagnosticCount: diagnosticResults.length,
                    message: `快速诊断完成，初始Elo设定为${eloEstimate}`
                });
            }
        );
    });
}

/**
 * 获取诊断测试题目 - 通过二分法选择不同难度题目
 * @param {number} currentRound - 当前轮次（1-5）
 * @param {Array} previousResults - 之前的测试结果
 * @returns {Promise<Object>} 返回下一题
 */
async function getDiagnosticQuestion(currentRound, previousResults = []) {
    return new Promise((resolve, reject) => {
        // 二分法确定下一题难度
        let targetElo = 1200;
        
        if (previousResults.length > 0) {
            let lowerBound = 800;
            let upperBound = 1600;
            
            previousResults.forEach(result => {
                if (result.isCorrect) {
                    lowerBound = Math.max(lowerBound, result.questionElo - 100);
                } else {
                    upperBound = Math.min(upperBound, result.questionElo + 100);
                }
            });
            
            targetElo = Math.round((lowerBound + upperBound) / 2);
        }

        // 查询接近目标难度的题目
        db.get(
            `SELECT id, title, elo, difficulty, chapter 
             FROM questions 
             WHERE id NOT IN (${previousResults.map(() => '?').join(',') || 'NULL'})
             ORDER BY ABS(elo - ?) 
             LIMIT 1`,
            [...previousResults.map(r => r.questionId), targetElo],
            (err, question) => {
                if (err || !question) {
                    return reject(new Error('获取诊断题目失败'));
                }

                resolve({
                    round: currentRound,
                    totalRounds: 5,
                    question: question,
                    targetElo: targetElo,
                    message: `第${currentRound}/5题 - 难度探测中`
                });
            }
        );
    });
}

/**
 * 批量初始化学生知识点掌握状态（DKT冷启动，初始掌握概率为0.2）
 * @param {number} studentId - 学生ID
 * @returns {Promise<Object>} 返回初始化结果
 */
async function initializeStudentKnowledgeMastery(studentId) {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT OR IGNORE INTO student_knowledge_mastery (student_id, knowledge_point_id, p_mastery)
             SELECT ?, kp.id, 0.2
             FROM knowledge_points kp
             WHERE NOT EXISTS (
                 SELECT 1 FROM student_knowledge_mastery skm 
                 WHERE skm.student_id = ? AND skm.knowledge_point_id = kp.id
             )`,
            [studentId, studentId],
            function(err) {
                if (err) {
                    reject(new Error(`初始化学生知识点掌握状态失败: ${err.message}`));
                } else {
                    resolve({
                        success: true,
                        insertedRows: this.changes,
                        message: `学生 ${studentId} 的知识点掌握状态已初始化（DKT冷启动概率0.2）`
                    });
                }
            }
        );
    });
}

/**
 * 获取学生学习情况概览
 * @param {number} studentId - 学生ID
 * @returns {Promise<Object>} 返回学生学习情况
 */
async function getStudentLearningOverview(studentId) {
    return new Promise((resolve, reject) => {
        db.get(
            'SELECT elo FROM students WHERE id = ?',
            [studentId],
            (err, studentRow) => {
                if (err || !studentRow) {
                    return reject(new Error(`获取学生信息失败: ${err.message}`));
                }

                db.all(
                    `SELECT skm.knowledge_point_id, skm.p_mastery, kp.name,
                            CASE 
                                WHEN skm.p_mastery < 0.3 THEN '薄弱'
                                WHEN skm.p_mastery < 0.7 THEN '一般'
                                ELSE '掌握'
                            END as mastery_level
                     FROM student_knowledge_mastery skm
                     JOIN knowledge_points kp ON skm.knowledge_point_id = kp.id
                     WHERE skm.student_id = ?
                     ORDER BY skm.p_mastery ASC`,
                    [studentId],
                    (err, masteryRows) => {
                        if (err) {
                            return reject(new Error(`获取知识点掌握情况失败: ${err.message}`));
                        }

                        resolve({
                            student_id: studentId,
                            elo: studentRow.elo,
                            knowledge_mastery: masteryRows,
                            weak_points_count: masteryRows.filter(r => r.p_mastery < 0.3).length,
                            average_mastery: masteryRows.length > 0 
                                ? masteryRows.reduce((sum, r) => sum + r.p_mastery, 0) / masteryRows.length 
                                : 0
                        });
                    }
                );
            }
        );
    });
}

module.exports = {
    updateDKT,
    updateElo,
    recommendNext,
    initializeStudentKnowledgeMastery,
    getStudentLearningOverview,
    quickDiagnostic,
    getDiagnosticQuestion
};
