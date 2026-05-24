/**
 * SQL 查询历史记录 API
 * 用于教师端查看学生的 SQL 查询历史
 */

const express = require('express');
const router = express.Router();
const db = require('../models/init_sql_history');

/**
 * 获取所有学生列表
 */
router.get('/students', (req, res) => {
    const sql = `
        SELECT DISTINCT 
            s.student_id, 
            s.name, 
            s.class_name,
            COUNT(h.id) as query_count,
            MAX(h.created_at) as last_query_time
        FROM students s
        LEFT JOIN sql_query_history h ON s.student_id = h.student_id
        GROUP BY s.student_id, s.name, s.class_name
        ORDER BY s.class_name, s.student_id
    `;
    
    db.all(sql, [], (err, rows) => {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            students: rows
        });
    });
});

/**
 * 获取指定学生的查询历史
 */
router.get('/history/:studentId', (req, res) => {
    const { studentId } = req.params;
    const { limit = 100, offset = 0 } = req.query;
    
    const sql = `
        SELECT 
            id,
            session_id,
            sql_statement,
            execution_time,
            success,
            error_message,
            result_rows,
            affected_rows,
            created_at
        FROM sql_query_history
        WHERE student_id = ?
        ORDER BY created_at DESC
        LIMIT ? OFFSET ?
    `;
    
    const countSql = `SELECT COUNT(*) as total FROM sql_query_history WHERE student_id = ?`;
    
    db.get(countSql, [studentId], (err, countRow) => {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        db.all(sql, [studentId, parseInt(limit), parseInt(offset)], (err, rows) => {
            if (err) {
                return res.json({
                    success: false,
                    error: err.message
                });
            }
            
            res.json({
                success: true,
                history: rows,
                total: countRow.total,
                limit: parseInt(limit),
                offset: parseInt(offset)
            });
        });
    });
});

/**
 * 获取学生查询统计信息
 */
router.get('/stats/:studentId', (req, res) => {
    const { studentId } = req.params;
    
    const sql = `
        SELECT 
            COUNT(*) as total_queries,
            SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as success_queries,
            SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as error_queries,
            AVG(execution_time) as avg_execution_time,
            MAX(execution_time) as max_execution_time,
            MIN(execution_time) as min_execution_time,
            SUM(result_rows) as total_result_rows,
            MIN(created_at) as first_query_time,
            MAX(created_at) as last_query_time
        FROM sql_query_history
        WHERE student_id = ?
    `;
    
    db.get(sql, [studentId], (err, row) => {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            stats: row
        });
    });
});

/**
 * 获取学生常用 SQL 语句（按频率）
 */
router.get('/frequent/:studentId', (req, res) => {
    const { studentId } = req.params;
    const { limit = 10 } = req.query;
    
    const sql = `
        SELECT 
            sql_statement,
            COUNT(*) as frequency,
            AVG(execution_time) as avg_time,
            SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as success_count,
            MAX(created_at) as last_used
        FROM sql_query_history
        WHERE student_id = ?
        GROUP BY sql_statement
        ORDER BY frequency DESC
        LIMIT ?
    `;
    
    db.all(sql, [studentId, parseInt(limit)], (err, rows) => {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            frequent_queries: rows
        });
    });
});

/**
 * 按日期统计查询数量
 */
router.get('/daily/:studentId', (req, res) => {
    const { studentId } = req.params;
    const { days = 30 } = req.query;
    
    const sql = `
        SELECT 
            DATE(created_at) as query_date,
            COUNT(*) as query_count,
            SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END) as success_count,
            SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) as error_count
        FROM sql_query_history
        WHERE student_id = ? 
            AND created_at >= datetime('now', '-' || ? || ' days', 'localtime')
        GROUP BY DATE(created_at)
        ORDER BY query_date DESC
    `;
    
    db.all(sql, [studentId, parseInt(days)], (err, rows) => {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            daily_stats: rows
        });
    });
});

/**
 * 搜索查询历史
 */
router.post('/search', (req, res) => {
    const { studentId, keyword, startDate, endDate, success, limit = 100, offset = 0 } = req.body;
    
    let sql = `SELECT * FROM sql_query_history WHERE 1=1`;
    const params = [];
    
    if (studentId) {
        sql += ` AND student_id = ?`;
        params.push(studentId);
    }
    
    if (keyword) {
        sql += ` AND sql_statement LIKE ?`;
        params.push(`%${keyword}%`);
    }
    
    if (startDate) {
        sql += ` AND created_at >= ?`;
        params.push(startDate);
    }
    
    if (endDate) {
        sql += ` AND created_at <= ?`;
        params.push(endDate);
    }
    
    if (success !== undefined) {
        sql += ` AND success = ?`;
        params.push(success ? 1 : 0);
    }
    
    sql += ` ORDER BY created_at DESC LIMIT ? OFFSET ?`;
    params.push(parseInt(limit), parseInt(offset));
    
    db.all(sql, params, (err, rows) => {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            results: rows
        });
    });
});

/**
 * 删除指定学生的所有查询历史
 */
router.delete('/history/:studentId', (req, res) => {
    const { studentId } = req.params;
    
    const sql = `DELETE FROM sql_query_history WHERE student_id = ?`;
    
    db.run(sql, [studentId], function(err) {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            message: `已删除 ${this.changes} 条查询记录`
        });
    });
});

/**
 * 清空所有查询历史
 */
router.delete('/history', (req, res) => {
    const sql = `DELETE FROM sql_query_history`;
    
    db.run(sql, [], function(err) {
        if (err) {
            return res.json({
                success: false,
                error: err.message
            });
        }
        
        res.json({
            success: true,
            message: `已清空所有查询记录，共 ${this.changes} 条`
        });
    });
});

module.exports = router;
