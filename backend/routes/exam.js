const express = require('express');
const router = express.Router();
const db = require('../models/database');
const { exec } = require('child_process');
const path = require('path');
const { updateDKT, updateElo } = require('../models/recommendation');

// 获取题目详情
router.get('/question/:id', (req, res) => {
  const questionId = req.params.id;

  db.get(
    'SELECT * FROM questions WHERE id = ?',
    [questionId],
    (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, message: '服务器错误' });
      }

      if (row) {
        res.json({
          success: true,
          data: row
        });
      } else {
        res.status(404).json({ success: false, message: '题目不存在' });
      }
    }
  );
});

// 获取题目列表（带服务端内存缓存，60秒刷新）
let _questionsCache = null;
let _questionsCacheTime = 0;
const QUESTIONS_CACHE_TTL = 60 * 1000; // 60秒

router.get('/questions', (req, res) => {
  const now = Date.now();
  if (_questionsCache && (now - _questionsCacheTime) < QUESTIONS_CACHE_TTL) {
    // 命中缓存
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.setHeader('X-Cache', 'HIT');
    return res.json({ success: true, data: _questionsCache });
  }

  db.all('SELECT id, title, difficulty, chapter, knowledge_point, question_type FROM questions ORDER BY id', (err, rows) => {
    if (err) {
      return res.status(500).json({ success: false, message: '服务器错误' });
    }
    _questionsCache = rows;
    _questionsCacheTime = Date.now();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.setHeader('X-Cache', 'MISS');
    res.json({ success: true, data: rows });
  });
});

// 提交答案（支持选择题和代码题）
router.post('/submit', (req, res) => {
  const { student_id, question_id, sql_statement, selected_option, start_time } = req.body;

  if (!student_id || !question_id) {
    return res.status(400).json({ success: false, message: '参数不完整' });
  }

  // 获取题目信息（包括题目类型）
  db.get('SELECT * FROM questions WHERE id = ?', [question_id], (err, question) => {
    if (err || !question) {
      return res.status(500).json({ success: false, message: '题目不存在' });
    }

    const questionType = question.question_type || 'code';

    // 检查学生是否已经正确回答了这个问题
    db.get(
      `SELECT id, is_correct FROM answers 
       WHERE student_id = ? AND question_id = ? AND is_correct = 1
       ORDER BY end_time DESC LIMIT 1`,
      [student_id, question_id],
      (err, correctAnswer) => {
        if (err) {
          return res.status(500).json({ success: false, message: '服务器错误' });
        }

        // 如果已经正确回答
        if (correctAnswer) {
          // 选择题：允许再次做对，直接返回成功并允许跳转
          if (questionType === 'multiple_choice') {
            const isCorrectAgain = (selected_option === question.correct_answer);
            if (isCorrectAgain) {
              // 直接返回成功，不记录重复的正确答案
              return res.json({
                success: true,
                data: {
                  is_correct: true,
                  execution_result: { selected: selected_option, correct: true },
                  error_analysis: '',
                  performance: { execution_time: 0 },
                  submit_count: 1,
                  question_type: questionType,
                  already_correct: true // 标记为已经做对过
                }
              });
            }
            // 如果再次做错，则继续正常流程（记录错误答案）
          } else {
            // 代码题：不允许再次提交
            return res.status(400).json({ 
              success: false, 
              message: '您已经正确回答了这个问题，无需再次提交' 
            });
          }
        }

        const end_time = new Date().toISOString();
        let sqlStatementToSave = '';
        let isCorrect = false;
        let errorAnalysis = '';
        let executionResult = null;
        let performance = null;

        // 根据题目类型处理不同的提交逻辑
        if (questionType === 'multiple_choice') {
          // 选择题处理逻辑
          if (!selected_option) {
            return res.status(400).json({ success: false, message: '请选择答案' });
          }

          sqlStatementToSave = selected_option;
          
          // 检查是否有最近一次错误提交的选项与当前相同
          db.get(
            `SELECT id, sql_statement FROM answers 
             WHERE student_id = ? AND question_id = ? AND is_correct = 0
             ORDER BY end_time DESC LIMIT 1`,
            [student_id, question_id],
            (err, lastWrongAnswer) => {
              if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
              }

              // 如果有最近一次错误提交且选项相同，不允许重复提交
              if (lastWrongAnswer && lastWrongAnswer.sql_statement === selected_option) {
                return res.status(400).json({ 
                  success: false, 
                  message: '请修改答案后再提交' 
                });
              }

              // 验证答案正确性
              isCorrect = (selected_option === question.correct_answer);
              errorAnalysis = isCorrect ? '' : (question.explanation || '答案错误');
              executionResult = { selected: selected_option, correct: isCorrect };
              performance = { execution_time: 0 }; // 选择题无执行时间

              continueSubmission();
            }
          );
        } else {
          // 代码题处理逻辑（默认）
          if (!sql_statement) {
            return res.status(400).json({ success: false, message: '请输入SQL语句' });
          }

          sqlStatementToSave = sql_statement;
          
          // 检查是否有最近一次错误提交的SQL与当前相同
          db.get(
            `SELECT id, sql_statement FROM answers 
             WHERE student_id = ? AND question_id = ? AND is_correct = 0
             ORDER BY end_time DESC LIMIT 1`,
            [student_id, question_id],
            (err, lastWrongAnswer) => {
              if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
              }

              // 如果有最近一次错误提交且SQL语句相同，不允许重复提交
              if (lastWrongAnswer && lastWrongAnswer.sql_statement === sql_statement) {
                return res.status(400).json({ 
                  success: false, 
                  message: '请修改SQL语句后再提交' 
                });
              }

              // 调用Python评判服务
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
                try {
                  const result = JSON.parse(stdout);
                  isCorrect = result.is_correct === true;
                  errorAnalysis = result.error_analysis || '';
                  executionResult = result.execution_result;
                  performance = result.performance || null;
                } catch (e) {
                  isCorrect = false;
                  errorAnalysis = '评判服务执行失败: ' + (stderr || error?.message || '未知错误');
                  executionResult = null;
                  performance = null;
                }

                continueSubmission();
              });
            }
          );
        }

        // 继续提交处理（保存记录和更新算法）
        function continueSubmission() {
          // 计算耗时（秒）
          const startTime = start_time ? new Date(start_time) : new Date();
          const endTime = new Date(end_time);
          const timeSpent = Math.round((endTime - startTime) / 1000); // 转换为秒
          
          // 计算提交次数（基于之前的错误提交次数）
          db.get(
            `SELECT COUNT(*) as count FROM answers 
             WHERE student_id = ? AND question_id = ? AND is_correct = 0`,
            [student_id, question_id],
            (err, row) => {
              const submitCount = (row ? row.count : 0) + 1;

              // 保存答题记录
              db.run(
                `INSERT INTO answers (student_id, question_id, sql_statement, start_time, end_time, execution_result, is_correct, error_analysis)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  student_id,
                  question_id,
                  sqlStatementToSave,
                  start_time || new Date().toISOString(),
                  end_time,
                  JSON.stringify(executionResult),
                  isCorrect ? 1 : 0,
                  errorAnalysis || ''
                ],
                async function(err) {
                  if (err) {
                    console.error('保存答题记录失败:', err);
                  }

                  // 异步更新BKT和Elo（不阻塞响应）
                  try {
                    // 首先根据student_id（文本）获取学生在students表中的id（数字主键）
                    db.get(
                      'SELECT id FROM students WHERE student_id = ?',
                      [student_id],
                      (err, studentRow) => {
                        if (err || !studentRow) {
                          console.error('找不到对应的学生ID:', student_id, err);
                          return;
                        }
                        
                        const studentIdNum = studentRow.id;
                        
                        // 顺序更新DKT和Elo，DKT完成后再更新Elo
                        updateDKT(studentIdNum, question_id, isCorrect, submitCount, timeSpent)
                          .then(dktResult => {
                            console.log(`DKT更新成功: 学生${studentIdNum}, 题目${question_id}, 结果${isCorrect}`);
                            // DKT更新成功后更新Elo
                            return updateElo(studentIdNum, question_id, isCorrect, submitCount, timeSpent);
                          })
                          .then(eloResult => {
                            console.log(`Elo更新成功: 学生${studentIdNum}, 题目${question_id}, 学生Elo ${eloResult.oldStudentElo} -> ${eloResult.newStudentElo}`);
                          })
                          .catch(err => {
                            console.error('更新算法模块时出错:', err);
                          });
                      }
                    );
                  } catch (updateErr) {
                    console.error('更新算法模块时出错:', updateErr);
                  }

                  res.json({
                    success: true,
                    data: {
                      is_correct: isCorrect,
                      execution_result: executionResult,
                      error_analysis: errorAnalysis,
                      performance: performance,
                      submit_count: submitCount,
                      question_type: questionType
                    }
                  });
                }
              );
            }
          );
        }
      }
    );
  });
});

module.exports = router;
