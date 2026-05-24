const express = require('express');
const router = express.Router();
const db = require('../models/database');
const analysisRoutes = require('./analysis');

// ── 工具 ─────────────────────────────────────────────────
function dbGet(sql, params = []) {
  return new Promise((resolve, reject) =>
    db.get(sql, params, (err, row) => err ? reject(err) : resolve(row))
  );
}
function dbAll(sql, params = []) {
  return new Promise((resolve, reject) =>
    db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows))
  );
}
function dbRun(sql, params = []) {
  return new Promise((resolve, reject) =>
    db.run(sql, params, function(err) { err ? reject(err) : resolve(this); })
  );
}

// ── 全局推理链开关 ─────────────────────────────────────────
// GET /api/students/settings/dox-chain-enabled
router.get('/settings/dox-chain-enabled', async (req, res) => {
  try {
    const row = await dbGet(`SELECT value FROM system_settings WHERE key='dox_chain_enabled'`);
    const enabled = row ? row.value !== '0' && row.value !== 'false' : true; // 默认开启
    res.json({ success: true, enabled });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/students/settings/dox-chain-enabled
router.put('/settings/dox-chain-enabled', async (req, res) => {
  const { enabled } = req.body;
  if (typeof enabled === 'undefined') {
    return res.status(400).json({ success: false, message: '缺少 enabled 参数' });
  }
  try {
    const val = enabled ? '1' : '0';
    await dbRun(
      `INSERT INTO system_settings(key, value) VALUES('dox_chain_enabled', ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [val]
    );
    res.json({ success: true, enabled: !!enabled });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── 批量获取所有学生的DoX设置（教师端用）─────────────────────
// GET /api/students/dox-settings/all
router.get('/dox-settings/all', async (req, res) => {
  try {
    const rows = await dbAll(
      `SELECT student_id, name, class_name, dox_q1, dox_q2, dox_q3, checkin_count
       FROM students ORDER BY class_name, student_id`
    );
    res.json({ success: true, students: rows });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── 批量设置签到次数 ────────────────────────────────────────
// PUT /api/students/checkin/batch
router.put('/checkin/batch', async (req, res) => {
  const { class_name, checkin_count } = req.body;
  if (typeof checkin_count === 'undefined' || isNaN(parseInt(checkin_count))) {
    return res.status(400).json({ success: false, message: '缺少或无效的 checkin_count 参数' });
  }
  const cnt = Math.max(0, parseInt(checkin_count));
  try {
    let sql = 'UPDATE students SET checkin_count=?';
    const params = [cnt];
    if (class_name) { sql += ' WHERE class_name=?'; params.push(class_name); }
    const result = await dbRun(sql, params);
    res.json({ success: true, affected: result.changes });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── 批量设置某个班级或全部学生的DoX ────────────────────────
// PUT /api/students/dox-settings/batch
router.put('/dox-settings/batch', async (req, res) => {
  const { class_name, dox_q1, dox_q2, dox_q3 } = req.body;
  const validLevels = ['low', 'medium', 'high'];
  if (
    (dox_q1 && !validLevels.includes(dox_q1)) ||
    (dox_q2 && !validLevels.includes(dox_q2)) ||
    (dox_q3 && !validLevels.includes(dox_q3))
  ) {
    return res.status(400).json({ success: false, message: 'DoX值必须是 low/medium/high' });
  }
  const updates = [];
  const params = [];
  if (dox_q1) { updates.push('dox_q1=?'); params.push(dox_q1); }
  if (dox_q2) { updates.push('dox_q2=?'); params.push(dox_q2); }
  if (dox_q3) { updates.push('dox_q3=?'); params.push(dox_q3); }
  if (updates.length === 0) {
    return res.status(400).json({ success: false, message: '至少需要一个DoX参数' });
  }
  try {
    let sql = `UPDATE students SET ${updates.join(', ')}`;
    if (class_name) { sql += ' WHERE class_name=?'; params.push(class_name); }
    await dbRun(sql, params);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// 获取学生信息(包含三个独立的DoX参数)
router.get('/:student_id', (req, res) => {
  const student_id = req.params.student_id;
  
  db.get(
    'SELECT id, student_id, name, class_name, dox_q1, dox_q2, dox_q3, elo, checkin_count FROM students WHERE student_id = ?',
    [student_id],
    (err, row) => {
      if (err) {
        console.error('获取学生信息失败:', err);
        return res.status(500).json({ success: false, message: '获取学生信息失败' });
      }
      
      if (!row) {
        return res.status(404).json({ success: false, message: '学生不存在' });
      }
      
      res.json({
        success: true,
        data: row
      });
    }
  );
});

// 更新学生的DoX参数设置(用于研究实验控制)
router.put('/:student_id/dox-settings', (req, res) => {
  const student_id = req.params.student_id;
  const { dox_q1, dox_q2, dox_q3 } = req.body;
  
  // 验证DoX参数值
  const validLevels = ['low', 'medium', 'high'];
  
  if (dox_q1 && !validLevels.includes(dox_q1)) {
    return res.status(400).json({ 
      success: false, 
      message: 'dox_q1值无效，必须是 low, medium 或 high' 
    });
  }
  
  if (dox_q2 && !validLevels.includes(dox_q2)) {
    return res.status(400).json({ 
      success: false, 
      message: 'dox_q2值无效，必须是 low, medium 或 high' 
    });
  }
  
  if (dox_q3 && !validLevels.includes(dox_q3)) {
    return res.status(400).json({ 
      success: false, 
      message: 'dox_q3值无效，必须是 low, medium 或 high' 
    });
  }
  
  // 构建动态更新语句
  const updates = [];
  const params = [];
  
  if (dox_q1) {
    updates.push('dox_q1 = ?');
    params.push(dox_q1);
  }
  if (dox_q2) {
    updates.push('dox_q2 = ?');
    params.push(dox_q2);
  }
  if (dox_q3) {
    updates.push('dox_q3 = ?');
    params.push(dox_q3);
  }
  
  if (updates.length === 0) {
    return res.status(400).json({ 
      success: false, 
      message: '至少需要提供一个DoX参数(dox_q1, dox_q2, dox_q3)' 
    });
  }
  
  params.push(student_id);
  const sql = `UPDATE students SET ${updates.join(', ')} WHERE student_id = ?`;
  
  db.run(sql, params, function(err) {
    if (err) {
      console.error('更新DoX参数失败:', err);
      return res.status(500).json({ success: false, message: '更新DoX参数失败' });
    }
    
    if (this.changes === 0) {
      return res.status(404).json({ success: false, message: '学生不存在' });
    }
    
    res.json({
      success: true,
      message: 'DoX参数设置已更新',
      data: { dox_q1, dox_q2, dox_q3 }
    });
  });
});

// ── 修改单个学生签到次数 ────────────────────────────────────
// PUT /api/students/:student_id/checkin
router.put('/:student_id/checkin', async (req, res) => {
  const { student_id } = req.params;
  const { checkin_count } = req.body;
  if (typeof checkin_count === 'undefined' || isNaN(parseInt(checkin_count))) {
    return res.status(400).json({ success: false, message: '无效的 checkin_count 参数' });
  }
  const cnt = Math.max(0, parseInt(checkin_count));
  try {
    const result = await dbRun('UPDATE students SET checkin_count=? WHERE student_id=?', [cnt, student_id]);
    if (result.changes === 0) return res.status(404).json({ success: false, message: '学生不存在' });
    res.json({ success: true, checkin_count: cnt });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── 排行榜统计起始时间 ─────────────────────────────────────────
// GET /api/students/settings/leaderboard-start-time
router.get('/settings/leaderboard-start-time', async (req, res) => {
  try {
    const row = await dbGet(`SELECT value FROM system_settings WHERE key='leaderboard_start_time'`);
    const value = row ? row.value : '2000-01-01 00:00:00';
    res.json({ success: true, leaderboard_start_time: value });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT /api/students/settings/leaderboard-start-time
router.put('/settings/leaderboard-start-time', async (req, res) => {
  const { leaderboard_start_time } = req.body;
  if (!leaderboard_start_time) {
    return res.status(400).json({ success: false, message: '缺少 leaderboard_start_time 参数' });
  }
  // 校验格式：YYYY-MM-DD HH:mm:ss 或 YYYY-MM-DD hh:mm:ss
  const timeRegex = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
  if (!timeRegex.test(leaderboard_start_time)) {
    return res.status(400).json({ success: false, message: '时间格式应为 YYYY-MM-DD HH:mm:ss' });
  }
  try {
    await dbRun(
      `INSERT INTO system_settings(key, value) VALUES('leaderboard_start_time', ?)
       ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      [leaderboard_start_time]
    );
    // 清除排行榜缓存，使新时间立即生效
    if (typeof analysisRoutes.clearLeaderboardCache === 'function') {
      analysisRoutes.clearLeaderboardCache();
    }
    res.json({ success: true, leaderboard_start_time });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
