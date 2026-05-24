const express = require('express');
const router = express.Router();
const db = require('../models/database');
const { exec } = require('child_process');
const path = require('path');

// 获取所有题目（教师专用，返回完整信息）
router.get('/questions', (req, res) => {
  db.all('SELECT * FROM questions ORDER BY id', (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: '服务器错误' });
    }

    res.json({
      success: true,
      data: rows
    });
  });
});

// 获取题目完整信息（包括关联的知识点）
router.get('/question/:id', (req, res) => {
  const questionId = req.params.id;

  db.get(
    'SELECT * FROM questions WHERE id = ?',
    [questionId],
    (err, question) => {
      if (err) {
        return res.status(500).json({ success: false, message: '服务器错误' });
      }

      if (!question) {
        return res.status(404).json({ success: false, message: '题目不存在' });
      }

      // 获取题目关联的知识点
      db.all(
        `SELECT kp.id, kp.name 
         FROM knowledge_points kp
         JOIN question_knowledge_points qkp ON qkp.knowledge_point_id = kp.id
         WHERE qkp.question_id = ?`,
        [questionId],
        (err, knowledgePoints) => {
          if (err) {
            console.error('获取知识点关联失败:', err);
          }

          // 获取题目统计信息（答题次数、正确率）
          db.get(
            `SELECT 
               COUNT(*) as total_attempts,
               SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END) as correct_attempts
             FROM answers 
             WHERE question_id = ?`,
            [questionId],
            (err, stats) => {
              if (err) {
                console.error('获取题目统计失败:', err);
                stats = { total_attempts: 0, correct_attempts: 0 };
              }

              const response = {
                ...question,
                knowledge_points: knowledgePoints || [],
                stats: {
                  total_attempts: stats.total_attempts || 0,
                  correct_attempts: stats.correct_attempts || 0,
                  correct_rate: stats.total_attempts > 0 
                    ? ((stats.correct_attempts || 0) / stats.total_attempts * 100).toFixed(1) 
                    : 0
                }
              };

              res.json({
                success: true,
                data: response
              });
            }
          );
        }
      );
    }
  );
});

  // 更新题目信息
router.put('/question/:id', (req, res) => {
  const questionId = req.params.id;
  const {
    title,
    description,
    table_schema,
    reference_data,
    expected_result,
    difficulty,
    premarked_difficulty,
    elo,
    chapter,
    knowledge_point,
    knowledge_points, // 知识点ID数组
    question_type,
    options,
    correct_answer,
    explanation
  } = req.body;

  // 验证必填字段
  if (!title || !description || !difficulty) {
    return res.status(400).json({ success: false, message: '缺少必要字段' });
  }

  // 根据题目类型验证不同字段
  const qtype = question_type || 'code';
  if (qtype === 'multiple_choice') {
    if (!options || !correct_answer) {
      return res.status(400).json({ success: false, message: '选择题必须提供选项和正确答案' });
    }
    try {
      const optionsArray = JSON.parse(options);
      if (!Array.isArray(optionsArray) || optionsArray.length !== 4) {
        return res.status(400).json({ success: false, message: '选项必须是包含4个选项的JSON数组' });
      }
      for (const opt of optionsArray) {
        if (!opt.label || !opt.text) {
          return res.status(400).json({ success: false, message: '每个选项必须包含label和text字段' });
        }
      }
    } catch (e) {
      return res.status(400).json({ success: false, message: '选项必须是有效的JSON格式' });
    }
  } else {
    if (!table_schema || !reference_data || !expected_result) {
      return res.status(400).json({ success: false, message: '代码题必须提供表结构、参考数据和预期结果' });
    }
  }

  // 开始事务
  db.run('BEGIN TRANSACTION', (err) => {
    if (err) {
      return res.status(500).json({ success: false, message: '事务开始失败' });
    }

    // 更新题目基本信息
    db.run(
      `UPDATE questions SET 
        title = ?,
        description = ?,
        table_schema = ?,
        reference_data = ?,
        expected_result = ?,
        difficulty = ?,
        premarked_difficulty = ?,
        elo = ?,
        chapter = ?,
        knowledge_point = ?,
        question_type = ?,
        options = ?,
        correct_answer = ?,
        explanation = ?
       WHERE id = ?`,
      [
        title,
        description,
        table_schema || '',
        reference_data || '',
        typeof expected_result === 'string' ? expected_result : (expected_result ? JSON.stringify(expected_result) : '[]'),
        difficulty || 1,
        premarked_difficulty || difficulty || 1,
        elo || 1200.0,
        chapter || '',
        knowledge_point || '',
        qtype,
        options || null,
        correct_answer || null,
        explanation || null,
        questionId
      ],
      function(err) {
        if (err) {
          db.run('ROLLBACK');
          return res.status(500).json({ success: false, message: '更新题目失败: ' + err.message });
        }

        // 如果提供了知识点数组，更新题目-知识点关联
        if (knowledge_points && Array.isArray(knowledge_points)) {
          // 删除旧的关联
          db.run('DELETE FROM question_knowledge_points WHERE question_id = ?', [questionId], (err) => {
            if (err) {
              db.run('ROLLBACK');
              return res.status(500).json({ success: false, message: '删除旧知识点关联失败' });
            }

            // 插入新的关联
            const insertPromises = knowledge_points.map(kpId => {
              return new Promise((resolve, reject) => {
                db.run(
                  'INSERT INTO question_knowledge_points (question_id, knowledge_point_id) VALUES (?, ?)',
                  [questionId, kpId],
                  (err) => {
                    if (err) reject(err);
                    else resolve();
                  }
                );
              });
            });

            Promise.all(insertPromises)
              .then(() => {
                db.run('COMMIT', (err) => {
                  if (err) {
                    db.run('ROLLBACK');
                    return res.status(500).json({ success: false, message: '提交事务失败' });
                  }
                  res.json({ success: true, message: '题目更新成功' });
                });
              })
              .catch(error => {
                db.run('ROLLBACK');
                res.status(500).json({ success: false, message: '插入知识点关联失败: ' + error.message });
              });
          });
        } else {
          // 没有知识点数组，直接提交
          db.run('COMMIT', (err) => {
            if (err) {
              db.run('ROLLBACK');
              return res.status(500).json({ success: false, message: '提交事务失败' });
            }
            res.json({ success: true, message: '题目更新成功' });
          });
        }
      }
    );
  });
});

// 测试题目（教师专用，不记录答题历史）
router.post('/test-question', (req, res) => {
  const { question_id, sql_statement } = req.body;

  if (!question_id || !sql_statement) {
    return res.status(400).json({ success: false, message: '缺少题目ID或SQL语句' });
  }

  // 获取题目信息
  db.get('SELECT * FROM questions WHERE id = ?', [question_id], (err, question) => {
    if (err || !question) {
      return res.status(500).json({ success: false, message: '题目不存在' });
    }

    // 调用Python评判服务（复用现有逻辑）
    const pythonScript = path.join(__dirname, '../python/sql_judge.py');
    const pythonDir = path.join(__dirname, '../python');
    
    // 转义参数中的特殊字符
    const escapeArg = (arg) => {
      return arg.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
    };
    
    const schema = escapeArg(question.table_schema || '');
    const refData = escapeArg(question.reference_data || '');
    const expected = escapeArg(question.expected_result || '[]');
    const sql = escapeArg(sql_statement);
    
    // Windows下使用chcp 65001设置UTF-8编码，Linux/Mac下使用PYTHONIOENCODING
    const isWindows = process.platform === 'win32';
    const pythonCmd = isWindows ? 'python' : 'python3';
    let command;
    
    if (isWindows) {
      // Windows下先设置代码页为UTF-8
      command = `chcp 65001 >nul && ${pythonCmd} sql_judge.py "${schema}" "${refData}" "${expected}" "${sql}"`;
    } else {
      // Linux/Mac下使用环境变量
      command = `PYTHONIOENCODING=utf-8 ${pythonCmd} sql_judge.py "${schema}" "${refData}" "${expected}" "${sql}"`;
    }

    exec(command, { 
      encoding: 'utf8', 
      cwd: pythonDir,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', LANG: 'zh_CN.UTF-8' }
    }, (error, stdout, stderr) => {
      let result;
      try {
        result = JSON.parse(stdout);
      } catch (e) {
        result = {
          success: false,
          is_correct: false,
          execution_result: null,
          error_analysis: '评判服务执行失败: ' + (stderr || error?.message || '未知错误')
        };
      }

      res.json({
        success: true,
        data: {
          is_correct: result.is_correct,
          execution_result: result.execution_result,
          error_analysis: result.error_analysis,
          performance: result.performance || null
        }
      });
    });
  });
});

// 获取所有知识点
router.get('/knowledge-points', (req, res) => {
  db.all('SELECT id, name, description FROM knowledge_points ORDER BY name', (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: '服务器错误' });
    }

    res.json({
      success: true,
      data: rows || []
    });
  });
});

  // 创建新题目
router.post('/question', (req, res) => {
  const {
    title,
    description,
    table_schema,
    reference_data,
    expected_result,
    difficulty,
    chapter,
    knowledge_point,
    knowledge_points,
    question_type,
    options,
    correct_answer,
    explanation
  } = req.body;

  // 验证必填字段
  if (!title || !description || !difficulty) {
    return res.status(400).json({ success: false, message: '缺少必要字段' });
  }

  // 根据题目类型验证不同字段
  const qtype = question_type || 'code';
  if (qtype === 'multiple_choice') {
    if (!options || !correct_answer) {
      return res.status(400).json({ success: false, message: '选择题必须提供选项和正确答案' });
    }
    try {
      const optionsArray = JSON.parse(options);
      if (!Array.isArray(optionsArray) || optionsArray.length !== 4) {
        return res.status(400).json({ success: false, message: '选项必须是包含4个选项的JSON数组' });
      }
      for (const opt of optionsArray) {
        if (!opt.label || !opt.text) {
          return res.status(400).json({ success: false, message: '每个选项必须包含label和text字段' });
        }
      }
    } catch (e) {
      return res.status(400).json({ success: false, message: '选项必须是有效的JSON格式' });
    }
  } else {
    if (!table_schema || !reference_data || !expected_result) {
      return res.status(400).json({ success: false, message: '代码题必须提供表结构、参考数据和预期结果' });
    }
  }

  // 开始事务
  db.run('BEGIN TRANSACTION', (err) => {
    if (err) {
      return res.status(500).json({ success: false, message: '事务开始失败' });
    }

    // 根据难度设置Elo初始值
    const eloMap = { 1: 1000.0, 2: 1200.0, 3: 1400.0 };
    const initialElo = eloMap[difficulty] || 1200.0;

    // 插入新题目
    db.run(
      `INSERT INTO questions 
       (title, description, table_schema, reference_data, expected_result, 
        difficulty, premarked_difficulty, elo, chapter, knowledge_point, 
        question_type, options, correct_answer, explanation, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title,
        description,
        table_schema || '',
        reference_data || '',
        typeof expected_result === 'string' ? expected_result : (expected_result ? JSON.stringify(expected_result) : '[]'),
        difficulty || 1,
        difficulty || 1, // premarked_difficulty 使用相同的难度值
        initialElo,
        chapter || '',
        knowledge_point || '',
        qtype,
        options || null,
        correct_answer || null,
        explanation || null,
        new Date().toISOString()
      ],
      function(err) {
        if (err) {
          db.run('ROLLBACK');
          return res.status(500).json({ success: false, message: '创建题目失败: ' + err.message });
        }

        const questionId = this.lastID;

        // 如果提供了知识点数组，创建题目-知识点关联
        if (knowledge_points && Array.isArray(knowledge_points)) {
          const insertPromises = knowledge_points.map(kpId => {
            return new Promise((resolve, reject) => {
              db.run(
                'INSERT INTO question_knowledge_points (question_id, knowledge_point_id) VALUES (?, ?)',
                [questionId, kpId],
                (err) => {
                  if (err) reject(err);
                  else resolve();
                }
              );
            });
          });

          Promise.all(insertPromises)
            .then(() => {
              db.run('COMMIT', (err) => {
                if (err) {
                  db.run('ROLLBACK');
                  return res.status(500).json({ success: false, message: '提交事务失败' });
                }
                res.json({ success: true, message: '题目创建成功', data: { id: questionId } });
              });
            })
            .catch(error => {
              db.run('ROLLBACK');
              res.status(500).json({ success: false, message: '创建知识点关联失败: ' + error.message });
            });
        } else {
          // 没有知识点数组，直接提交
          db.run('COMMIT', (err) => {
            if (err) {
              db.run('ROLLBACK');
              return res.status(500).json({ success: false, message: '提交事务失败' });
            }
            res.json({ success: true, message: '题目创建成功', data: { id: questionId } });
          });
        }
      }
    );
  });
});

// 删除题目
router.delete('/question/:id', (req, res) => {
  const questionId = req.params.id;

  db.run('BEGIN TRANSACTION', (err) => {
    if (err) return res.status(500).json({ success: false, message: '事务开始失败' });

    // 先删除知识点关联
    db.run('DELETE FROM question_knowledge_points WHERE question_id = ?', [questionId], (err) => {
      if (err) {
        db.run('ROLLBACK');
        return res.status(500).json({ success: false, message: '删除知识点关联失败: ' + err.message });
      }

      // 再删除题目本身
      db.run('DELETE FROM questions WHERE id = ?', [questionId], function(err) {
        if (err) {
          db.run('ROLLBACK');
          return res.status(500).json({ success: false, message: '删除题目失败: ' + err.message });
        }

        if (this.changes === 0) {
          db.run('ROLLBACK');
          return res.status(404).json({ success: false, message: '题目不存在' });
        }

        db.run('COMMIT', (err) => {
          if (err) {
            db.run('ROLLBACK');
            return res.status(500).json({ success: false, message: '提交事务失败' });
          }
          res.json({ success: true, message: '题目已删除' });
        });
      });
    });
  });
});

module.exports = router;
