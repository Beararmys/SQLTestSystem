const express = require('express');
const router = express.Router();
const db = require('../models/database');
const { recommendNext, getStudentLearningOverview, quickDiagnostic, getDiagnosticQuestion } = require('../models/recommendation');
const { generateDecisionChain } = require('../services/decisionChainGenerator');
const { generateDoxPrompt, getDoxLevelsForQuestions, getDoxLevelName } = require('../services/doxPromptGenerator');
// const { calculateDoxScore } = require('../services/doxCalculator'); // 已移除DOX分数计算

// 获取所有不重复的章节列表（从questions表）
router.get('/chapters', (req, res) => {
  db.all(
    `SELECT DISTINCT chapter FROM questions 
     WHERE chapter IS NOT NULL AND chapter != '' 
     ORDER BY chapter`,
    (err, rows) => {
      if (err) {
        console.error('获取章节列表失败:', err);
        return res.status(500).json({ success: false, message: '获取章节列表失败' });
      }

      const chapters = rows.map(row => row.chapter);
      
      // 中文章节自然排序（提取数字进行排序）
      const sortedChapters = chapters.sort((a, b) => {
        // 提取章节中的数字
        const numA = extractChapterNumber(a);
        const numB = extractChapterNumber(b);
        
        if (numA !== null && numB !== null) {
          return numA - numB;
        }
        
        // 如果无法提取数字，使用字符串排序
        return a.localeCompare(b, 'zh-CN');
      });
      
      res.json({
        success: true,
        data: sortedChapters
      });
    }
  );
});

// 辅助函数：从章节名称中提取数字
function extractChapterNumber(chapterName) {
  // 匹配各种格式：第一章、第1章、Chapter 1、1、01等
  const patterns = [
    /第([一二三四五六七八九十百千万]+)章/,  // 第一章
    /第(\d+)章/,                              // 第1章
    /[Cc]hapter\s*(\d+)/,                     // Chapter 1
    /^(\d+)/,                                 // 1、01
  ];
  
  for (const pattern of patterns) {
    const match = chapterName.match(pattern);
    if (match) {
      const numStr = match[1];
      // 如果是中文数字，转换为阿拉伯数字
      if (/[一二三四五六七八九十百千万]/.test(numStr)) {
        return chineseToNumber(numStr);
      }
      return parseInt(numStr, 10);
    }
  }
  return null;
}

// 中文数字转阿拉伯数字
function chineseToNumber(chinese) {
  const chineseNums = {
    '零': 0, '一': 1, '二': 2, '三': 3, '四': 4,
    '五': 5, '六': 6, '七': 7, '八': 8, '九': 9,
    '十': 10, '百': 100, '千': 1000, '万': 10000
  };
  
  if (chineseNums[chinese] !== undefined) {
    return chineseNums[chinese];
  }
  
  let result = 0;
  let temp = 0;
  let unit = 1;
  
  for (let i = chinese.length - 1; i >= 0; i--) {
    const char = chinese[i];
    const num = chineseNums[char];
    
    if (num >= 10) {
      unit = num;
      if (temp === 0) temp = 1;
      result += temp * unit;
      temp = 0;
    } else {
      temp = num;
    }
  }
  
  result += temp;
  return result;
}

// 获取推荐题目（使用DKT+Elo混合算法）
router.get('/recommendations/:student_id', async (req, res) => {
  const student_id = req.params.student_id;
  const chapter = req.query.chapter; // 获取章节参数，可选
  // 本轮需排除的题目ID（逗号分隔字符串转数字数组）
  const excludeIds = req.query.exclude_ids
    ? req.query.exclude_ids.split(',').map(Number).filter(n => !isNaN(n) && n > 0)
    : [];

  try {
    // 首先检查题目表是否存在且有数据
    db.get('SELECT COUNT(*) as count FROM questions', async (err, row) => {
      if (err) {
        console.error('检查题目表错误:', err);
        return res.status(500).json({ success: false, message: '数据库错误: ' + err.message });
      }
      
      if (!row || row.count === 0) {
        console.warn('题目表中没有数据');
        return res.json({ success: true, data: [] });
      }

      // 根据student_id（文本学号）获取学生在students表中的数字主键id和DoX设置
      db.get('SELECT id, dox_q1, dox_q2, dox_q3 FROM students WHERE student_id = ?', [student_id], async (err, studentRow) => {
        if (err || !studentRow) {
          console.error('找不到对应的学生:', student_id, err);
          return res.status(404).json({ success: false, message: '学生不存在' });
        }

        const studentIdNum = studentRow.id;
        const studentDoxSettings = {
          dox_q1: studentRow.dox_q1 || 'medium',
          dox_q2: studentRow.dox_q2 || 'medium',
          dox_q3: studentRow.dox_q3 || 'medium'
        };
        
        // 获取学生设置的三个DoX等级(用于研究实验控制)
        const doxLevels = getDoxLevelsForQuestions(studentDoxSettings);
        console.log(`学生${student_id}的DoX设置: Q1=${studentDoxSettings.dox_q1}, Q2=${studentDoxSettings.dox_q2}, Q3=${studentDoxSettings.dox_q3}`);

        try {
          // 使用新的推荐算法获取下一题，传递章节参数
          const recommendation = await recommendNext(studentIdNum, {
            chapter: chapter, // 传递章节参数
            masteryThreshold: 0.8,
            targetWinRate: 0.7,
            excludeRecent: 10,
            excludeIds: excludeIds  // 本轮排除当前已展示题目
          });

          // 如果没有推荐题目，返回空数组
          if (!recommendation.question_ids || recommendation.question_ids.length === 0) {
            return res.json({
              success: true,
              data: [],
              message: recommendation.reason || '暂无推荐题目'
            });
          }

          // 获取多个推荐题目的详细信息
          const placeholders = recommendation.question_ids.map(() => '?').join(',');
          db.all(`SELECT * FROM questions WHERE id IN (${placeholders})`, recommendation.question_ids, (err, questions) => {
            if (err || !questions || questions.length === 0) {
              console.error('获取推荐题目详情失败:', err);
              // 如果获取失败，尝试返回随机题目作为备用
              db.all(
                `SELECT * FROM questions 
                 WHERE id NOT IN (
                   SELECT question_id FROM answers 
                   WHERE student_id = ? 
                   ORDER BY created_at DESC 
                   LIMIT 10
                 )
                 ORDER BY RANDOM() LIMIT 3`,
                [student_id],
                (err2, backupQuestions) => {
                  if (err2 || !backupQuestions) {
                    // 如果备用也失败，返回空
                    return res.json({ success: true, data: [] });
                  }
                  res.json({
                    success: true,
                    data: backupQuestions,
                    recommendation_info: {
                      reason: '备用推荐（原推荐题目获取失败）',
                      algorithm: 'random_fallback'
                    }
                  });
                }
              );
            } else {
              // 同步查询所有推荐题目的知识点掌握度，再构建推荐信息
              const kpQueryPromises = questions.map(q =>
                new Promise(resolve => {
                  db.all(
                    `SELECT kp.name, skm.p_mastery
                     FROM question_knowledge_points qkp
                     JOIN knowledge_points kp ON qkp.knowledge_point_id = kp.id
                     LEFT JOIN student_knowledge_mastery skm ON skm.knowledge_point_id = kp.id AND skm.student_id = ?
                     WHERE qkp.question_id = ?
                     ORDER BY skm.p_mastery ASC NULLS FIRST`,
                    [studentIdNum, q.id],
                    (err, rows) => resolve(err || !rows ? [] : rows)
                  );
                })
              );

              Promise.all(kpQueryPromises).then(kpResults => {
              // 为每个题目构建基础推荐信息（同步，立即响应）
              const questionsWithReason = questions.map((q, index) => {
                const recommended = recommendation.recommended_questions.find(rq => rq.id === q.id) || {};
                const currentDoxLevel = doxLevels[index] || 'medium';
                const knowledgePoints = kpResults[index] || [];
                // 占位文本，AI 异步生成后通过轮询接口获取
                const placeholderChain = `DKT序列模型基于你的历史答题轨迹（Elo ${Math.round(recommendation.student_elo || 1000)}），通过LSTM预测知识点掌握概率，预期正确率约 ${Math.round((recommended.expected_rate || 0.5) * 100)}%，AI推荐解释加载中...`;
                return {
                  ...q,
                  _recIndex: index,
                  _doxLevel: currentDoxLevel,
                  _recommended: recommended,
                  recommendation_reason: {
                    match_score: recommended.total_score ? Math.round(recommended.total_score * 100) : 0,
                    expected_accuracy: recommended.expected_rate ? Math.round(recommended.expected_rate * 100) : 0,
                    difficulty_match: recommended.difficulty_score ? Math.round(recommended.difficulty_score * 100) : 0,
                    is_required: q.is_required === 1,
                    student_elo: recommendation.student_elo,
                    question_elo: q.elo,
                    exploration_mode: recommendation.exploration_mode || false,
                    decision_chain: placeholderChain,
                    decision_chain_ready: false,  // 标记 AI 尚未生成
                    dox_level: currentDoxLevel,
                    dox_level_name: getDoxLevelName(currentDoxLevel),
                    // 题目知识点及学生掌握度
                    question_knowledge_points: knowledgePoints.map(kp => ({
                      name: kp.name,
                      mastery: kp.p_mastery !== null ? Math.round(kp.p_mastery * 100) : null
                    })),
                    weak_knowledge_points: knowledgePoints
                      .filter(kp => kp.p_mastery !== null && kp.p_mastery < 0.8)
                      .map(kp => `${kp.name}（掌握${Math.round(kp.p_mastery * 100)}%）`)
                      .join('、') || '整体知识掌握良好',
                    knowledge_dependencies: knowledgePoints.length > 0
                      ? knowledgePoints.map(kp => `${kp.name}${kp.p_mastery !== null ? `：当前掌握${Math.round(kp.p_mastery * 100)}%` : '：未练习'}`).join('、')
                      : null,
                    mastery_improvement: knowledgePoints.length > 0 && knowledgePoints[0].p_mastery !== null
                      ? `DKT预测可从${Math.round(knowledgePoints[0].p_mastery * 100)}%提升至${Math.round((knowledgePoints[0].p_mastery + 0.1) * 100)}-${Math.round((knowledgePoints[0].p_mastery + 0.17) * 100)}%`
                      : null,
                    candidates_count: recommendation.candidates_count || 0,
                    filtered_count: recommendation.filtered_count || 0
                  }
                };
              });

              // 插入推荐记录，获取各记录 ID，供后续更新
              const recIds = [];
              let insertDone = 0;
              const tryFireAI = () => {
                if (insertDone < questionsWithReason.length) return;
                // 检查全局推理链开关（默认关闭，由前端生成）
                db.get(`SELECT value FROM system_settings WHERE key='dox_chain_enabled'`, (_, cfgRow) => {
                  const chainEnabled = cfgRow ? (cfgRow.value !== '0' && cfgRow.value !== 'false') : false;
                  if (!chainEnabled) return; // 全局关闭，跳过AI生成（由前端处理）
                // 所有记录插入完毕后，后台异步生成 AI 决策链
                questionsWithReason.forEach((qItem, idx) => {
                  const recId = recIds[idx];
                  const recommended = qItem._recommended;
                  const currentDoxLevel = qItem._doxLevel;

                  // 后台异步：不影响已返回的响应
                  (async () => {
                    try {
                      // 直接复用 recommendation_reason 中已查询好的知识点数据
                      const reason = qItem.recommendation_reason;
                      const decisionData = {
                        student_elo: recommendation.student_elo,
                        question_elo: qItem.elo,
                        expected_accuracy: recommended.expected_rate || 0,
                        weak_knowledge_points: reason.weak_knowledge_points,
                        knowledge_dependencies: reason.knowledge_dependencies,
                        candidates_count: reason.candidates_count || 0,
                        filtered_count: reason.filtered_count || 0,
                        exploration_mode: recommendation.exploration_mode || false,
                        is_required: qItem.is_required === 1,
                        chapter: recommendation.chapter || null,
                        mastery_improvement: reason.mastery_improvement,
                        difficulty_match: recommended.difficulty_score || 0,
                        target_win_rate: 0.7,
                        question_knowledge_points: reason.question_knowledge_points || []
                      };

                      const doxPrompt = generateDoxPrompt(currentDoxLevel, decisionData);
                      const decisionChain = await generateDecisionChain(decisionData, doxPrompt);

                      // 更新数据库中的 recommendation_text
                      if (recId) {
                        db.run(
                          'UPDATE recommendations SET recommendation_text = ? WHERE id = ?',
                          [decisionChain, recId],
                          (err) => { if (err) console.error('更新决策链失败:', err); }
                        );
                      }
                    } catch (aiErr) {
                      console.error(`后台生成题目${qItem.id}决策链失败:`, aiErr.message);
                    }
                  })();
                });
                }); // end db.get dox_chain_enabled
              };

              // 插入推荐记录（占位文本），获取自增 ID
              questionsWithReason.forEach((qItem, idx) => {
                db.run(
                  `INSERT INTO recommendations (student_id, recommended_questions, recommendation_text, dox_score)
                   VALUES (?, ?, ?, ?)`,
                  [student_id, JSON.stringify([qItem.id]), qItem.recommendation_reason.decision_chain, null],
                  function(err) {
                    if (err) console.error('存储推荐记录失败:', err);
                    recIds[idx] = this && this.lastID ? this.lastID : null;
                    insertDone++;
                    tryFireAI();
                  }
                );
              });

              // 清理临时字段后立即返回
              const responseData = questionsWithReason.map(({ _recIndex, _doxLevel, _recommended, ...rest }) => rest);
              res.json({
                success: true,
                data: responseData,
                    recommendation_info: {
                      reason: recommendation.reason,
                      expected_rates: recommendation.expected_rates,
                      student_elo: recommendation.student_elo,
                      question_elos: recommendation.question_elos,
                      algorithm: 'dkt_elo',
                      exploration_mode: recommendation.exploration_mode
                    }
              });
              }); // end Promise.all kpQueryPromises
            }
          });
        } catch (recommendErr) {
          console.error('推荐算法执行失败:', recommendErr);
          // 算法失败时回退到简单随机推荐
          db.all(
            `SELECT * FROM questions 
             WHERE id NOT IN (
               SELECT question_id FROM answers 
               WHERE student_id = ? 
               ORDER BY created_at DESC 
               LIMIT 10
             )
             ORDER BY RANDOM() LIMIT 3`,
            [student_id],
            (err, randomQuestions) => {
              if (err) {
                console.error('随机推荐也失败:', err);
                return res.status(500).json({ success: false, message: '推荐系统暂时不可用' });
              }
              
              res.json({
                success: true,
                data: randomQuestions || [],
                recommendation_info: {
                  reason: '算法故障，使用随机推荐',
                  algorithm: 'random_fallback'
                }
              });
            }
          );
        }
      });
    });
  } catch (error) {
    console.error('推荐接口全局错误:', error);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

// 获取学生学习情况概览
router.get('/learning-overview/:student_id', async (req, res) => {
  const student_id = req.params.student_id;

  try {
    // 根据student_id获取数字主键id
    db.get('SELECT id FROM students WHERE student_id = ?', [student_id], async (err, studentRow) => {
      if (err || !studentRow) {
        return res.status(404).json({ success: false, message: '学生不存在' });
      }

      const studentIdNum = studentRow.id;

      try {
        const overview = await getStudentLearningOverview(studentIdNum);
        res.json({
          success: true,
          data: overview
        });
      } catch (overviewErr) {
        console.error('获取学习概览失败:', overviewErr);
        res.status(500).json({ success: false, message: '获取学习概览失败' });
      }
    });
  } catch (error) {
    console.error('学习概览接口错误:', error);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

// 获取推荐题目的最新 AI 决策链（供前端轮询，AI 后台生成完毕后调用）
// GET /api/recommend/decision-chain/:student_id?question_ids=1,2,3
router.get('/decision-chain/:student_id', (req, res) => {
  const student_id = req.params.student_id;
  const questionIdsStr = req.query.question_ids || '';
  const questionIds = questionIdsStr.split(',').map(Number).filter(Boolean);

  if (questionIds.length === 0) {
    return res.json({ success: true, data: {} });
  }

  // 取该学生针对这些题目最新一条推荐记录的 recommendation_text
  db.all(
    `SELECT r.id, r.recommended_questions, r.recommendation_text
     FROM recommendations r
     WHERE r.student_id = ?
       AND r.recommendation_text IS NOT NULL
       AND r.recommendation_text NOT LIKE '%AI推荐解释加载中%'
     ORDER BY r.id DESC
     LIMIT 50`,
    [student_id],
    (err, rows) => {
      if (err) return res.status(500).json({ success: false, message: err.message });

      // 从最新记录中找到每个 question_id 对应的文本
      const result = {};
      for (const row of rows) {
        try {
          const qIds = JSON.parse(row.recommended_questions || '[]');
          for (const qid of qIds) {
            if (questionIds.includes(qid) && !result[qid]) {
              result[qid] = row.recommendation_text;
            }
          }
        } catch (_) {}
      }
      res.json({ success: true, data: result });
    }
  );
});

// 获取当前章节的题库数量和已答题数量
// GET /api/recommend/chapter-stats/:student_id?chapter=xxx
router.get('/chapter-stats/:student_id', (req, res) => {
  const student_id = req.params.student_id;
  const chapter = req.query.chapter || null;

  // 题库数量：当前章节（或全部）的题目数
  const totalSql = chapter
    ? `SELECT COUNT(*) as total FROM questions WHERE chapter = ?`
    : `SELECT COUNT(*) as total FROM questions`;
  const totalParams = chapter ? [chapter] : [];

  // 已答题数量：该学生在当前章节的题目中已作答过的不重复题目数（多次作答同一题算1次）
  const answeredSql = chapter
    ? `SELECT COUNT(DISTINCT a.question_id) as answered
       FROM answers a
       JOIN questions q ON a.question_id = q.id
       WHERE a.student_id = ? AND q.chapter = ?`
    : `SELECT COUNT(DISTINCT question_id) as answered
       FROM answers
       WHERE student_id = ?`;
  const answeredParams = chapter ? [student_id, chapter] : [student_id];

  db.get(totalSql, totalParams, (err1, totalRow) => {
    if (err1) {
      console.error('获取题库数量失败:', err1);
      return res.status(500).json({ success: false, message: '获取题库数量失败' });
    }
    db.get(answeredSql, answeredParams, (err2, answeredRow) => {
      if (err2) {
        console.error('获取已答题数量失败:', err2);
        return res.status(500).json({ success: false, message: '获取已答题数量失败' });
      }
      res.json({
        success: true,
        data: {
          total: totalRow ? totalRow.total : 0,
          answered: answeredRow ? answeredRow.answered : 0
        }
      });
    });
  });
});

// 记录推荐行为
router.post('/recommendations/record', (req, res) => {
  const { student_id, recommended_questions, selected_question_id, enter_timestamp, leave_timestamp, question_appear_timestamp } = req.body;

  db.run(
    `INSERT INTO recommendations (student_id, recommended_questions, selected_question_id, enter_timestamp, leave_timestamp, question_appear_timestamp)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      student_id,
      JSON.stringify(recommended_questions),
      selected_question_id || null,
      enter_timestamp || null,
      leave_timestamp || null,
      question_appear_timestamp || null
    ],
    function(err) {
      if (err) {
        console.error('记录推荐行为失败:', err);
        return res.status(500).json({ success: false, message: '记录失败: ' + err.message });
      }

      res.json({
        success: true,
        message: '记录成功'
      });
    }
  );
});

// ========== 快速诊断测试API ==========

// 获取诊断测试题目
router.get('/diagnostic/question/:student_id', async (req, res) => {
  const student_id = req.params.student_id;
  const currentRound = parseInt(req.query.round) || 1;
  const previousResults = req.query.results ? JSON.parse(req.query.results) : [];

  try {
    const diagnosticQuestion = await getDiagnosticQuestion(currentRound, previousResults);
    res.json({
      success: true,
      data: diagnosticQuestion
    });
  } catch (error) {
    console.error('获取诊断题目失败:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// 提交诊断测试结果并估算Elo
router.post('/diagnostic/complete', async (req, res) => {
  const { student_id, diagnosticResults } = req.body;

  try {
    // 根据student_id获取数字主键id
    db.get('SELECT id FROM students WHERE student_id = ?', [student_id], async (err, studentRow) => {
      if (err || !studentRow) {
        return res.status(404).json({ success: false, message: '学生不存在' });
      }

      const studentIdNum = studentRow.id;

      try {
        const result = await quickDiagnostic(studentIdNum, diagnosticResults);
        res.json({
          success: true,
          data: result
        });
      } catch (diagnosticErr) {
        console.error('快速诊断失败:', diagnosticErr);
        res.status(500).json({ success: false, message: diagnosticErr.message });
      }
    });
  } catch (error) {
    console.error('诊断接口错误:', error);
    res.status(500).json({ success: false, message: '服务器内部错误' });
  }
});

module.exports = router;
