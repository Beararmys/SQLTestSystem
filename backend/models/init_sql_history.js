/**
 * 初始化 SQL 查询历史表
 */
const db = require('./database');

// 创建 SQL 查询历史表
db.run(`CREATE TABLE IF NOT EXISTS sql_query_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    sql_statement TEXT NOT NULL,
    execution_time INTEGER,
    success INTEGER DEFAULT 1,
    error_message TEXT,
    result_rows INTEGER DEFAULT 0,
    affected_rows INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (student_id) REFERENCES students(student_id)
)`, (err) => {
    if (err) {
        console.error('创建 sql_query_history 表失败:', err);
    } else {
        console.log('✅ sql_query_history 表创建成功或已存在');
    }
});

// 添加索引以提高查询性能
db.run(`CREATE INDEX IF NOT EXISTS idx_sql_history_student ON sql_query_history(student_id, created_at DESC)`, (err) => {
    if (err) {
        console.error('创建索引失败:', err);
    } else {
        console.log('✅ 索引创建成功');
    }
});

db.run(`CREATE INDEX IF NOT EXISTS idx_sql_history_session ON sql_query_history(session_id)`, (err) => {
    if (err) {
        console.error('创建索引失败:', err);
    }
});

module.exports = db;
