const express = require('express');
const router = express.Router();
const db = require('../models/database');

// 从 system_settings 读取 AI 配置
function getAIConfig() {
  return new Promise((resolve) => {
    db.all(
      'SELECT key, value FROM system_settings WHERE key IN ("deepseek_api_key", "deepseek_model")',
      (err, rows) => {
        if (err || !rows) return resolve({});
        const cfg = {};
        rows.forEach(r => { cfg[r.key] = r.value; });
        resolve(cfg);
      }
    );
  });
}

// 登录接口
router.post('/login', async (req, res) => {
  const { student_id, password } = req.body;

  if (!student_id || !password) {
    return res.status(400).json({ success: false, message: '学号和密码不能为空' });
  }

  db.get(
    'SELECT * FROM students WHERE student_id = ? AND password = ?',
    [student_id, password],
    async (err, row) => {
      if (err) {
        return res.status(500).json({ success: false, message: '服务器错误' });
      }

      if (row) {
        // 一并返回 AI 配置，供前端本地直接调用 DeepSeek
        const aiCfg = await getAIConfig();
        res.json({
          success: true,
          message: '登录成功',
          data: {
            student_id: row.student_id,
            name: row.name,
            class_name: row.class_name
          },
          ai_config: {
            api_key: aiCfg.deepseek_api_key || '',
            model: aiCfg.deepseek_model || 'deepseek-chat'
          }
        });
      } else {
        res.status(401).json({ success: false, message: '学号或密码错误' });
      }
    }
  );
});

// 注册接口（可选）
router.post('/register', (req, res) => {
  const { student_id, password, name, class_name } = req.body;

  if (!student_id || !password) {
    return res.status(400).json({ success: false, message: '学号和密码不能为空' });
  }

  db.run(
    'INSERT INTO students (student_id, password, name, class_name) VALUES (?, ?, ?, ?)',
    [student_id, password, name || '', class_name || ''],
    function(err) {
      if (err) {
        if (err.message.includes('UNIQUE constraint')) {
          return res.status(400).json({ success: false, message: '学号已存在' });
        }
        return res.status(500).json({ success: false, message: '注册失败' });
      }

      res.json({
        success: true,
        message: '注册成功',
        data: { student_id, name, class_name }
      });
    }
  );
});

module.exports = router;

