const express = require('express');
const router = express.Router();
const db = require('../models/database');

// 获取知识点热力地图数据（基于BKT掌握度）
router.get('/heatmap/:student_id', (req, res) => {
  const student_id = req.params.student_id;

  // 先获取学生的内部ID
  db.get('SELECT id FROM students WHERE student_id = ?', [student_id], (err, student) => {
    if (err) {
      console.error('查询学生信息错误:', err);
      return res.status(500).json({ success: false, message: '服务器错误: ' + err.message });
    }

    if (!student) {
      return res.json({ success: true, data: [] });
    }

    // 使用学生的内部ID查询掌握度数据（按掌握度降序排序）
    db.all(
      `SELECT 
        kp.name as knowledge_point,
        skm.p_mastery,
        ROUND(skm.p_mastery * 100, 2) as mastery_percentage,
        skm.last_updated,
        (SELECT COUNT(*) FROM answers a 
         JOIN question_knowledge_points qkp ON a.question_id = qkp.question_id
         WHERE a.student_id = ? AND qkp.knowledge_point_id = skm.knowledge_point_id) as practice_count
       FROM student_knowledge_mastery skm
       JOIN knowledge_points kp ON skm.knowledge_point_id = kp.id
       WHERE skm.student_id = ?
       ORDER BY skm.p_mastery DESC`,
      [student_id, student.id],
      (err, rows) => {
        if (err) {
          console.error('获取知识点热力地图错误:', err);
          return res.status(500).json({ success: false, message: '服务器错误: ' + err.message });
        }

        // 如果没有数据，返回空数组（而不是报错）
        res.json({
          success: true,
          data: rows.map(row => ({
            knowledge_point: row.knowledge_point || '未知',
            p_mastery: row.p_mastery,
            mastery_percentage: row.mastery_percentage,
            last_updated: row.last_updated,
            practice_count: row.practice_count || 0
          }))
        });
      }
    );
  });
});

// 获取作答历史记录
router.get('/history/:student_id', (req, res) => {
  const student_id = req.params.student_id;
  const limit = parseInt(req.query.limit) || 50;

  db.all(
    `SELECT a.*, q.title, q.chapter, q.knowledge_point
     FROM answers a
     LEFT JOIN questions q ON a.question_id = q.id
     WHERE a.student_id = ?
     ORDER BY a.created_at DESC
     LIMIT ?`,
    [student_id, limit],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ success: false, message: '服务器错误' });
      }

      res.json({
        success: true,
        data: rows.map(row => ({
          id: row.id,
          question_id: row.question_id,
          title: row.title,
          chapter: row.chapter,
          knowledge_point: row.knowledge_point,
          sql_statement: row.sql_statement,
          start_time: row.start_time,
          end_time: row.end_time,
          is_correct: row.is_correct === 1,
          error_analysis: row.error_analysis
        }))
      });
    }
  );
});

// 获取章节正确率统计
router.get('/chapter-stats/:student_id', (req, res) => {
  const student_id = req.params.student_id;

  db.all(
    `SELECT q.chapter,
            COUNT(*) as total,
            SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) as correct,
            ROUND(SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) * 100.0 / COUNT(*), 2) as accuracy
     FROM answers a
     LEFT JOIN questions q ON a.question_id = q.id
     WHERE a.student_id = ?
     GROUP BY q.chapter`,
    [student_id],
    (err, rows) => {
      if (err) {
        return res.status(500).json({ success: false, message: '服务器错误' });
      }

      res.json({
        success: true,
        data: rows.map(row => ({
          chapter: row.chapter || '未知',
          total: row.total,
          correct: row.correct,
          accuracy: row.accuracy
        }))
      });
    }
  );
});

// 排行榜缓存
let leaderboardCache = {
  data: null,
  lastUpdate: null,
  updateInterval: 3 * 60 * 1000 // 3分钟
};

// 获取排行榜（带缓存）
router.get('/leaderboard', async (req, res) => {
  const class_name = req.query.class_name;
  const now = Date.now();
  
  // 检查缓存是否有效
  if (leaderboardCache.data && leaderboardCache.lastUpdate && 
      (now - leaderboardCache.lastUpdate) < leaderboardCache.updateInterval) {
    // 返回缓存数据，附加下次更新时间
    const nextUpdate = Math.ceil((leaderboardCache.updateInterval - (now - leaderboardCache.lastUpdate)) / 1000);
    return res.json({
      success: true,
      data: leaderboardCache.data,
      cached: true,
      nextUpdateIn: nextUpdate, // 秒
      leaderboard_start_time: leaderboardCache.leaderboard_start_time || null
    });
  }
  
  // 需要重新计算排行榜
  try {
    // 先读取排行榜统计起始时间
    const settingRow = await new Promise((resolve, reject) =>
      db.get(`SELECT value FROM system_settings WHERE key='leaderboard_start_time'`, (err, row) =>
        err ? reject(err) : resolve(row)
      )
    );
    const leaderboardStartTime = (settingRow && settingRow.value) ? settingRow.value : '2000-01-01 00:00:00';

    // 查询所有学生的答题数据（排除耗时超过120秒/2分钟的异常记录，且仅统计起始时间之后的记录）
    let query = `
      SELECT s.student_id, s.name, s.class_name,
             COUNT(DISTINCT a.id) as total_answers,
             SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END) as correct_answers,
             SUM(CASE WHEN a.is_correct = 1 THEN 
               (CAST((julianday(a.end_time) - julianday(a.start_time)) * 86400 AS INTEGER))
               ELSE 0 END) as total_time_spent
      FROM students s
      LEFT JOIN answers a ON s.student_id = a.student_id
      WHERE 1=1
        AND (a.start_time IS NULL OR a.end_time IS NULL OR 
             (julianday(a.end_time) - julianday(a.start_time)) * 86400 <= 120)
        AND (a.end_time IS NULL OR a.end_time >= ?)
    `;
    
    const params = [leaderboardStartTime];
    if (class_name) {
      query += ' AND s.class_name = ?';
      params.push(class_name);
    }
    
    query += `
      GROUP BY s.student_id, s.name, s.class_name
      HAVING total_answers > 0
    `;
    
    db.all(query, params, (err, rows) => {
      if (err) {
        console.error('排行榜查询错误:', err);
        return res.status(500).json({ success: false, message: '服务器错误: ' + err.message });
      }
      
      // 计算综合得分
      const rankedData = rows.map(row => {
        const totalAnswers = row.total_answers || 0;
        const correctAnswers = row.correct_answers || 0;
        const totalTimeSpent = row.total_time_spent || 1; // 避免除以0
        
        // 正确率得分 = (正确题数 / 总答题数) × 100
        const accuracyScore = totalAnswers > 0 ? (correctAnswers / totalAnswers) * 100 : 0;
        
        // 效率得分 = 正确题数 / 总耗时（秒）
        const efficiencyScore = correctAnswers / totalTimeSpent;
        
        // 数量得分 = log₁₀(总答题数 + 1) × 50
        const quantityScore = Math.log10(totalAnswers + 1) * 50;
        
        // 综合得分 = 正确率得分 × 40% + 效率得分 × 30% + 数量得分 × 30%
        const comprehensiveScore = (accuracyScore * 0.4) + (efficiencyScore * 0.3) + (quantityScore * 0.3);
        
        return {
          student_id: row.student_id,
          name: row.name,
          class_name: row.class_name,
          comprehensiveScore: Math.round(comprehensiveScore * 100) / 100, // 保留两位小数
          // 调试信息（可选）
          debug: {
            totalAnswers,
            correctAnswers,
            totalTimeSpent,
            accuracyScore: Math.round(accuracyScore * 100) / 100,
            efficiencyScore: Math.round(efficiencyScore * 100) / 100,
            quantityScore: Math.round(quantityScore * 100) / 100
          }
        };
      });
      
      // 按综合得分降序排序
      rankedData.sort((a, b) => b.comprehensiveScore - a.comprehensiveScore);
      
      // 添加排名
      const finalData = rankedData.map((item, index) => ({
        rank: index + 1,
        student_id: item.student_id,
        name: item.name,
        comprehensiveScore: item.comprehensiveScore
      }));
      
      // 更新缓存
      leaderboardCache.data = finalData;
      leaderboardCache.lastUpdate = now;
      leaderboardCache.leaderboard_start_time = leaderboardStartTime;
      
      res.json({
        success: true,
        data: finalData,
        cached: false,
        nextUpdateIn: Math.ceil(leaderboardCache.updateInterval / 1000), // 秒
        leaderboard_start_time: leaderboardStartTime
      });
    });
  } catch (error) {
    console.error('排行榜计算错误:', error);
    res.status(500).json({ success: false, message: '服务器错误: ' + error.message });
  }
});

module.exports = router;
module.exports.clearLeaderboardCache = function () {
  leaderboardCache.data = null;
  leaderboardCache.lastUpdate = null;
  leaderboardCache.leaderboard_start_time = null;
};

