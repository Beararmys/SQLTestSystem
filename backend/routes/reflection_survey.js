const express = require('express');
const router = express.Router();
const db = require('../models/database');

/**
 * @api {get} /api/templates/active 获取活跃模板
 * @apiDescription 获取所有活跃的反思报告和问卷模板
 * @apiName GetActiveTemplates
 * @apiGroup ReflectionSurvey
 */
router.get('/templates/active', (req, res) => {
  db.all(
    `SELECT id, title, description, template_type, version, created_at, allow_answer 
     FROM question_templates 
     WHERE is_active = 1 
     ORDER BY template_type, title`,
    (err, rows) => {
      if (err) {
        console.error('获取模板失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ success: true, data: rows });
    }
  );
});

/**
 * @api {get} /api/templates/:id/questions 获取模板问题
 * @apiDescription 获取指定模板的所有问题
 * @apiName GetTemplateQuestions
 * @apiGroup ReflectionSurvey
 */
router.get('/templates/:id/questions', (req, res) => {
  const templateId = req.params.id;
  db.all(
    `SELECT id, question_text, question_type, options, min_words, max_words, required, sort_order, image_url
     FROM template_questions 
     WHERE template_id = ? 
     ORDER BY sort_order`,
    [templateId],
    (err, rows) => {
      if (err) {
        console.error('获取模板问题失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      // 解析JSON格式的options
      const questions = rows.map(q => ({
        ...q,
        options: q.options ? JSON.parse(q.options) : null,
        image_url: q.image_url || null
      }));
      res.json({ success: true, data: questions });
    }
  );
});

/**
 * @api {get} /api/submissions/status/:templateId 获取提交状态
 * @apiDescription 获取当前学生对指定模板的提交状态
 * @apiName GetSubmissionStatus
 * @apiGroup ReflectionSurvey
 */
router.get('/submissions/status/:templateId', (req, res) => {
  const { templateId } = req.params;
  const studentId = req.query.student_id; // 从查询参数获取学生ID

  if (!studentId) {
    return res.status(400).json({ success: false, message: '缺少学生ID参数' });
  }

  // 获取提交记录
  db.get(
    `SELECT completed, submitted_at 
     FROM student_submissions 
     WHERE student_id = ? AND template_id = ? 
     ORDER BY template_version DESC LIMIT 1`,
    [studentId, templateId],
    (err, submission) => {
      if (err) {
        console.error('获取提交状态失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }

      // 获取已回答的问题
      db.all(
        `SELECT question_id, answer, word_count 
         FROM student_responses 
         WHERE student_id = ? AND template_id = ? 
         ORDER BY question_id`,
        [studentId, templateId],
        (err, responses) => {
          if (err) {
            console.error('获取回答记录失败:', err);
            return res.status(500).json({ success: false, message: '服务器内部错误' });
          }

          res.json({
            success: true,
            data: {
              submitted: !!submission,
              completed: submission ? submission.completed === 1 : false,
              submitted_at: submission ? submission.submitted_at : null,
              answered_questions: responses.map(r => r.question_id),
              responses: responses
            }
          });
        }
      );
    }
  );
});

/**
 * @api {post} /api/responses/submit 提交单个问题答案
 * @apiDescription 提交单个问题的答案（保存草稿）
 * @apiName SubmitResponse
 * @apiGroup ReflectionSurvey
 */
router.post('/responses/submit', (req, res) => {
  const { student_id, template_id, template_version, question_id, answer, word_count } = req.body;

  if (!student_id || !template_id || !question_id) {
    return res.status(400).json({ success: false, message: '缺少必要参数' });
  }

  // 验证字数限制（如果提供）
  if (word_count !== undefined && word_count < 0) {
    return res.status(400).json({ success: false, message: '字数不能为负数' });
  }

  const now = new Date().toISOString();

  // 使用INSERT OR REPLACE来更新已有记录
  db.run(
    `INSERT OR REPLACE INTO student_responses 
     (student_id, template_id, template_version, question_id, answer, word_count, submitted_at) 
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [student_id, template_id, template_version || 1, question_id, answer, word_count || 0, now],
    function(err) {
      if (err) {
        console.error('保存答案失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ 
        success: true, 
        message: '答案已保存',
        response_id: this.lastID 
      });
    }
  );
});

/**
 * @api {post} /api/submissions/complete 完成模板提交
 * @apiDescription 标记整个模板为已完成
 * @apiName CompleteSubmission
 * @apiGroup ReflectionSurvey
 */
router.post('/submissions/complete', (req, res) => {
  const { student_id, template_id, template_version } = req.body;

  if (!student_id || !template_id) {
    return res.status(400).json({ success: false, message: '缺少必要参数' });
  }

  const now = new Date().toISOString();

  // 首先检查是否所有必答题都已回答
  db.all(
    `SELECT tq.id, tq.required, sr.answer
     FROM template_questions tq
     LEFT JOIN student_responses sr ON tq.id = sr.question_id 
       AND sr.student_id = ? AND sr.template_id = ?
     WHERE tq.template_id = ? AND tq.version = ?`,
    [student_id, template_id, template_id, template_version || 1],
    (err, rows) => {
      if (err) {
        console.error('检查必答题失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }

      // 检查是否有未回答的必答题
      const unansweredRequired = rows.filter(row => row.required === 1 && (!row.answer || row.answer.trim() === ''));
      if (unansweredRequired.length > 0) {
        return res.status(400).json({ 
          success: false, 
          message: `还有${unansweredRequired.length}个必答题未回答` 
        });
      }

      // 创建或更新提交记录
      db.run(
        `INSERT OR REPLACE INTO student_submissions 
         (student_id, template_id, template_version, completed, submitted_at) 
         VALUES (?, ?, ?, ?, ?)`,
        [student_id, template_id, template_version || 1, 1, now],
        function(err) {
          if (err) {
            console.error('完成提交失败:', err);
            return res.status(500).json({ success: false, message: '服务器内部错误' });
          }
          res.json({ 
            success: true, 
            message: '提交完成',
            submission_id: this.lastID,
            submitted_at: now
          });
        }
      );
    }
  );
});

/**
 * @api {get} /api/submissions/history 获取提交历史
 * @apiDescription 获取学生的反思报告和问卷提交历史
 * @apiName GetSubmissionHistory
 * @apiGroup ReflectionSurvey
 */
router.get('/submissions/history', (req, res) => {
  const { student_id, template_type } = req.query;

  if (!student_id) {
    return res.status(400).json({ success: false, message: '缺少学生ID参数' });
  }

  let query = `
    SELECT ss.*, qt.title, qt.description, qt.template_type
    FROM student_submissions ss
    JOIN question_templates qt ON ss.template_id = qt.id
    WHERE ss.student_id = ?
  `;
  const params = [student_id];

  if (template_type) {
    query += ' AND qt.template_type = ?';
    params.push(template_type);
  }

  query += ' ORDER BY ss.submitted_at DESC';

  db.all(query, params, (err, submissions) => {
    if (err) {
      console.error('获取提交历史失败:', err);
      return res.status(500).json({ success: false, message: '服务器内部错误' });
    }

    // 为每个提交获取详细回答
    const submissionsWithDetails = [];
    let processed = 0;

    if (submissions.length === 0) {
      return res.json({ success: true, data: [] });
    }

    submissions.forEach((submission, index) => {
      db.all(
        `SELECT sr.*, tq.question_text, tq.question_type
         FROM student_responses sr
         JOIN template_questions tq ON sr.question_id = tq.id
         WHERE sr.student_id = ? AND sr.template_id = ? AND sr.template_version = ?
         ORDER BY tq.sort_order`,
        [student_id, submission.template_id, submission.template_version],
        (err, responses) => {
          if (err) {
            console.error('获取回答详情失败:', err);
          }

          submissionsWithDetails.push({
            ...submission,
            responses: responses.map(r => ({
              question_id: r.question_id,
              question_text: r.question_text,
              question_type: r.question_type,
              answer: r.answer,
              word_count: r.word_count
            }))
          });

          processed++;
          if (processed === submissions.length) {
            // 按提交时间降序排序
            submissionsWithDetails.sort((a, b) => 
              new Date(b.submitted_at) - new Date(a.submitted_at)
            );
            res.json({ success: true, data: submissionsWithDetails });
          }
        }
      );
    });
  });
});

/**
 * @api {get} /api/teacher/templates 教师获取所有模板
 * @apiDescription 教师端获取所有模板（包括不活跃的）
 * @apiName GetTeacherTemplates
 * @apiGroup ReflectionSurvey
 */
router.get('/teacher/templates', (req, res) => {
  db.all(
    `SELECT id, title, description, template_type, version, is_active, allow_answer, created_by, created_at
     FROM question_templates 
     ORDER BY created_at DESC`,
    (err, rows) => {
      if (err) {
        console.error('获取模板列表失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ success: true, data: rows });
    }
  );
});

/**
 * @api {post} /api/teacher/templates 创建模板
 * @apiDescription 教师创建新模板
 * @apiName CreateTemplate
 * @apiGroup ReflectionSurvey
 */
router.post('/teacher/templates', (req, res) => {
  const { title, description, template_type, created_by } = req.body;

  if (!title || !template_type) {
    return res.status(400).json({ success: false, message: '缺少必要参数' });
  }

  // 检查是否存在相同标题的模板，获取最新版本号
  db.get(
    `SELECT MAX(version) as max_version FROM question_templates WHERE title = ?`,
    [title],
    (err, row) => {
      if (err) {
        console.error('检查模板版本失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }

      const newVersion = (row.max_version || 0) + 1;

      db.run(
        `INSERT INTO question_templates 
         (title, description, template_type, version, is_active, created_by) 
         VALUES (?, ?, ?, ?, 1, ?)`,
        [title, description, template_type, newVersion, created_by],
        function(err) {
          if (err) {
            console.error('创建模板失败:', err);
            return res.status(500).json({ success: false, message: '服务器内部错误' });
          }
          res.json({ 
            success: true, 
            message: '模板创建成功',
            template_id: this.lastID,
            version: newVersion
          });
        }
      );
    }
  );
});

/**
 * @api {put} /api/teacher/templates/:id 更新模板
 * @apiDescription 教师更新模板信息（创建新版本）
 * @apiName UpdateTemplate
 * @apiGroup ReflectionSurvey
 */
router.put('/teacher/templates/:id', (req, res) => {
  const templateId = req.params.id;
  const { title, description, is_active } = req.body;

  db.run(
    `UPDATE question_templates 
     SET title = ?, description = ?, is_active = ? 
     WHERE id = ?`,
    [title, description, is_active, templateId],
    function(err) {
      if (err) {
        console.error('更新模板失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ 
        success: true, 
        message: '模板更新成功',
        changes: this.changes
      });
    }
  );
});

/**
 * @api {post} /api/teacher/templates/:id/questions 添加问题
 * @apiDescription 教师向模板添加问题
 * @apiName AddQuestion
 * @apiGroup ReflectionSurvey
 */
router.post('/teacher/templates/:id/questions', (req, res) => {
  const templateId = req.params.id;
  const { version, question_text, question_type, options, min_words, max_words, required, sort_order, image_url } = req.body;

  if (!question_text || !question_type) {
    return res.status(400).json({ success: false, message: '缺少必要参数' });
  }

  // 如果未提供sort_order，获取当前最大sort_order+1
  let finalSortOrder = sort_order;
  if (sort_order === undefined) {
    db.get(
      `SELECT MAX(sort_order) as max_order FROM template_questions WHERE template_id = ? AND version = ?`,
      [templateId, version || 1],
      (err, row) => {
        if (err) {
          console.error('获取最大排序失败:', err);
          return res.status(500).json({ success: false, message: '服务器内部错误' });
        }
        finalSortOrder = (row.max_order || 0) + 1;
        insertQuestion();
      }
    );
  } else {
    insertQuestion();
  }

  function insertQuestion() {
    db.run(
      `INSERT INTO template_questions 
       (template_id, version, question_text, question_type, options, min_words, max_words, required, sort_order, image_url) 
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        templateId, 
        version || 1, 
        question_text, 
        question_type, 
        options ? JSON.stringify(options) : null, 
        min_words || 0, 
        max_words || null, 
        required === undefined ? 1 : required, 
        finalSortOrder,
        image_url || null
      ],
      function(err) {
        if (err) {
          console.error('添加问题失败:', err);
          return res.status(500).json({ success: false, message: '服务器内部错误' });
        }
        res.json({ 
          success: true, 
          message: '问题添加成功',
          question_id: this.lastID
        });
      }
    );
  }
});

/**
 * @api {put} /api/teacher/questions/:id 更新问题
 * @apiDescription 教师更新问题内容
 * @apiName UpdateQuestion
 * @apiGroup ReflectionSurvey
 */
router.put('/teacher/questions/:id', (req, res) => {
  const questionId = req.params.id;
  const { question_text, question_type, options, min_words, max_words, required, sort_order, image_url } = req.body;

  db.run(
    `UPDATE template_questions 
     SET question_text = ?, question_type = ?, options = ?, min_words = ?, max_words = ?, required = ?, sort_order = ?, image_url = ?
     WHERE id = ?`,
    [
      question_text, 
      question_type, 
      options ? JSON.stringify(options) : null, 
      min_words || 0, 
      max_words || null, 
      required === undefined ? 1 : required, 
      sort_order,
      image_url || null,
      questionId
    ],
    function(err) {
      if (err) {
        console.error('更新问题失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ 
        success: true, 
        message: '问题更新成功',
        changes: this.changes
      });
    }
  );
});

/**
 * @api {delete} /api/teacher/questions/:id 删除问题
 * @apiDescription 教师删除问题
 * @apiName DeleteQuestion
 * @apiGroup ReflectionSurvey
 */
router.delete('/teacher/questions/:id', (req, res) => {
  const questionId = req.params.id;

  db.run(
    `DELETE FROM template_questions WHERE id = ?`,
    [questionId],
    function(err) {
      if (err) {
        console.error('删除问题失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ 
        success: true, 
        message: '问题删除成功',
        changes: this.changes
      });
    }
  );
});

/**
 * @api {put} /api/teacher/templates/:id/allow-answer 切换允许作答开关
 */
router.put('/teacher/templates/:id/allow-answer', (req, res) => {
  const templateId = req.params.id;
  const { allow_answer } = req.body;
  if (allow_answer === undefined) {
    return res.status(400).json({ success: false, message: '缺少 allow_answer 参数' });
  }
  db.run(
    `UPDATE question_templates SET allow_answer = ? WHERE id = ?`,
    [allow_answer ? 1 : 0, templateId],
    function(err) {
      if (err) {
        console.error('更新 allow_answer 失败:', err);
        return res.status(500).json({ success: false, message: '服务器内部错误' });
      }
      res.json({ success: true, allow_answer: allow_answer ? 1 : 0 });
    }
  );
});

/**
 * @api {get} /api/teacher/templates/:id/stats 获取模板填写统计
 * @apiDescription 返回已完成学生列表、未完成学生列表及汇总数字
 */
router.get('/teacher/templates/:id/stats', (req, res) => {
  const templateId = req.params.id;

  // 查所有非教师学生（role=0 或无 role 字段时按 student_id 不为纯数字排除——这里直接取全部非教师）
  // students 表字段: id, student_id, name, class_name
  db.all(
    `SELECT s.student_id, s.name, s.class_name,
            ss.completed, ss.submitted_at
     FROM students s
     LEFT JOIN student_submissions ss
       ON ss.student_id = s.student_id AND ss.template_id = ?
     WHERE s.student_id NOT IN (
       SELECT value FROM (
         SELECT value FROM system_settings WHERE key = 'teacher_ids'
         UNION ALL SELECT '' WHERE NOT EXISTS (SELECT 1 FROM system_settings WHERE key='teacher_ids')
       )
     )
     ORDER BY s.class_name, s.name`,
    [templateId],
    (err, rows) => {
      if (err) {
        // 若上面复杂查询出错，退回简单查询
        db.all(
          `SELECT s.student_id, s.name, s.class_name,
                  ss.completed, ss.submitted_at
           FROM students s
           LEFT JOIN student_submissions ss
             ON ss.student_id = s.student_id AND ss.template_id = ?
           ORDER BY s.class_name, s.name`,
          [templateId],
          (err2, rows2) => {
            if (err2) {
              return res.status(500).json({ success: false, message: '服务器内部错误' });
            }
            return res.json(buildStatsResponse(rows2));
          }
        );
        return;
      }
      res.json(buildStatsResponse(rows));
    }
  );
});

function buildStatsResponse(rows) {
  const completed = rows.filter(r => r.completed === 1);
  const notCompleted = rows.filter(r => r.completed !== 1);
  return {
    success: true,
    data: {
      total: rows.length,
      completed_count: completed.length,
      not_completed_count: notCompleted.length,
      completed_list: completed,
      not_completed_list: notCompleted
    }
  };
}

module.exports = router;
