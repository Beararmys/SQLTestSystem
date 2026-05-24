const express = require('express');
const router = express.Router();
const sqlite3 = require('sqlite3').verbose();

// 为每个会话创建独立的内存数据库
const sessions = new Map();

// 会话过期时间（120分钟）
const SESSION_TIMEOUT = 120 * 60 * 1000;

/**
 * Oracle 语法转 SQLite 适配器
 */
function adaptOracleToSQLite(sql) {
    let adapted = sql;
    
    // 检查不支持的语法
    if (/ALTER\s+TABLE\s+\w+\s+ADD\s+CONSTRAINT\s+\w+\s+FOREIGN\s+KEY/i.test(sql)) {
        throw new Error(
            '❌ SQLite 不支持 ALTER TABLE ... ADD CONSTRAINT FOREIGN KEY 语法。\n' +
            '💡 解决方案：\n' +
            '1. 在 CREATE TABLE 时定义外键：\n' +
            '   CREATE TABLE table_name (\n' +
            '       ...,\n' +
            '       FOREIGN KEY (column) REFERENCES other_table(column)\n' +
            '   );\n' +
            '2. 或重建表结构（先创建新表，复制数据，删除旧表，重命名）'
        );
    }
    
    // 1. VARCHAR2 → TEXT
    adapted = adapted.replace(/VARCHAR2\s*\(\s*\d+\s*\)/gi, 'TEXT');
    
    // 2. NUMBER → INTEGER 或 REAL
    adapted = adapted.replace(/\bNUMBER\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, 'REAL');
    adapted = adapted.replace(/\bNUMBER\s*\(\s*\d+\s*\)/gi, 'INTEGER');
    adapted = adapted.replace(/\bNUMBER\b/gi, 'INTEGER');
    
    // 3. CHAR(n) → TEXT
    adapted = adapted.replace(/\bCHAR\s*\(\s*\d+\s*\)/gi, 'TEXT');
    
    // 4. DATE → TEXT
    adapted = adapted.replace(/\bDATE\b/gi, 'TEXT');
    
    // 5. TIMESTAMP → TEXT
    adapted = adapted.replace(/\bTIMESTAMP\b/gi, 'TEXT');
    
    // 6. SYSDATE → CURRENT_TIMESTAMP
    adapted = adapted.replace(/\bSYSDATE\b/gi, 'CURRENT_TIMESTAMP');
    
    // 7. SYSTIMESTAMP → CURRENT_TIMESTAMP
    adapted = adapted.replace(/\bSYSTIMESTAMP\b/gi, 'CURRENT_TIMESTAMP');
    
    // 8. 删除 FROM DUAL
    adapted = adapted.replace(/\s+FROM\s+DUAL\b/gi, '');
    
    // 9. SEQUENCE.NEXTVAL（简单移除，依赖 AUTOINCREMENT）
    adapted = adapted.replace(/\w+\.NEXTVAL/gi, 'NULL');
    
    // 10. NVL → IFNULL
    adapted = adapted.replace(/\bNVL\s*\(/gi, 'IFNULL(');
    
    // 11. TO_DATE → date 函数
    adapted = adapted.replace(/TO_DATE\s*\(\s*'([^']+)'\s*,\s*'[^']+'\s*\)/gi, "date('$1')");
    
    // 12. TO_CHAR → strftime
    adapted = adapted.replace(/TO_CHAR\s*\(\s*([^,]+)\s*,\s*'YYYY-MM-DD'\s*\)/gi, "strftime('%Y-%m-%d', $1)");
    
    // 13. ROWNUM → LIMIT (简单处理)
    // 注意：这是简化处理，复杂的 ROWNUM 查询可能需要手动调整
    
    return adapted;
}

/**
 * 获取或创建会话数据库
 */
function getSessionDb(sessionId) {
    const now = Date.now();
    
    // 清理过期会话
    for (const [id, session] of sessions.entries()) {
        if (now - session.lastAccess > SESSION_TIMEOUT) {
            session.db.close();
            sessions.delete(id);
            console.log(`Session expired and removed: ${id}`);
        }
    }
    
    if (!sessions.has(sessionId)) {
        // 创建内存数据库
        const db = new sqlite3.Database(':memory:');
        
        // 启用外键约束（同步执行）
        db.run('PRAGMA foreign_keys = ON');
        
        sessions.set(sessionId, {
            db: db,
            lastAccess: now
        });
        console.log(`Created new session database: ${sessionId}`);
    } else {
        // 更新最后访问时间
        sessions.get(sessionId).lastAccess = now;
    }
    
    return sessions.get(sessionId).db;
}

/**
 * 执行 SQL 的辅助函数（Promise 包装）
 */
function runSQL(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) {
            if (err) reject(err);
            else resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}

function allSQL(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

function execSQL(db, sql) {
    return new Promise((resolve, reject) => {
        db.exec(sql, (err) => {
            if (err) reject(err);
            else resolve();
        });
    });
}

/**
 * 执行 SQL（支持 Oracle 语法）
 */
router.post('/execute', async (req, res) => {
    const { sql, sessionId = 'default' } = req.body;
    
    if (!sql || !sql.trim()) {
        return res.status(400).json({
            success: false,
            error: 'SQL语句不能为空'
        });
    }
    
    try {
        const db = getSessionDb(sessionId);
        const startTime = Date.now();
        
        // 转换 Oracle 语法
        const adaptedSql = adaptOracleToSQLite(sql);
        console.log('Original SQL:', sql);
        console.log('Adapted SQL:', adaptedSql);
        
        // 分割多条语句
        const statements = adaptedSql.split(';').filter(s => s.trim());
        let lastResult = null;
        let affectedRows = 0;
        
        for (const statement of statements) {
            const trimmed = statement.trim();
            if (!trimmed) continue;
            
            const upperStatement = trimmed.toUpperCase();
            
            if (upperStatement.startsWith('SELECT') || upperStatement.startsWith('PRAGMA')) {
                // 查询语句
                const rows = await allSQL(db, statement);
                lastResult = {
                    columns: rows.length > 0 ? Object.keys(rows[0]) : [],
                    values: rows.map(row => Object.values(row)),
                    rowCount: rows.length
                };
            } else {
                // DDL/DML 语句
                const info = await runSQL(db, statement);
                affectedRows += info.changes || 0;
            }
        }
        
        const executionTime = Date.now() - startTime;
        
        res.json({
            success: true,
            result: lastResult,
            affectedRows,
            executionTime,
            message: lastResult ? 
                `查询成功，返回 ${lastResult.rowCount} 行数据` : 
                `执行成功，影响 ${affectedRows} 行`,
            syntaxConverted: sql !== adaptedSql
        });
        
    } catch (error) {
        console.error('SQL execution error:', error);
        res.json({
            success: false,
            error: error.message
        });
    }
});

/**
 * 获取表结构
 */
router.get('/tables', async (req, res) => {
    const { sessionId = 'default' } = req.query;
    
    try {
        const db = getSessionDb(sessionId);
        
        // 获取所有表
        const tables = await allSQL(db, `
            SELECT name FROM sqlite_master 
            WHERE type='table' AND name NOT LIKE 'sqlite_%'
            ORDER BY name
        `);
        
        const result = [];
        
        for (const table of tables) {
            const tableName = table.name;
            
            // 获取列信息
            const columns = await allSQL(db, `PRAGMA table_info(${tableName})`);
            
            // 获取行数
            const count = await allSQL(db, `SELECT COUNT(*) as count FROM ${tableName}`);
            
            result.push({
                name: tableName,
                rowCount: count[0].count,
                columns: columns.map(col => ({
                    name: col.name,
                    type: col.type,
                    notNull: col.notnull === 1,
                    primaryKey: col.pk === 1,
                    defaultValue: col.dflt_value
                }))
            });
        }
        
        res.json({
            success: true,
            tables: result
        });
        
    } catch (error) {
        console.error('Failed to get tables:', error);
        res.json({
            success: false,
            error: error.message
        });
    }
});

/**
 * 查看表数据
 */
router.post('/table-data', async (req, res) => {
    const { tableName, sessionId = 'default', limit = 100, offset = 0 } = req.body;
    
    if (!tableName) {
        return res.status(400).json({
            success: false,
            error: '表名不能为空'
        });
    }
    
    try {
        const db = getSessionDb(sessionId);
        
        // 获取总行数
        const countResult = await allSQL(db, `SELECT COUNT(*) as total FROM ${tableName}`);
        const total = countResult[0].total;
        
        // 获取数据
        const rows = await allSQL(db, `SELECT * FROM ${tableName} LIMIT ? OFFSET ?`, [limit, offset]);
        
        res.json({
            success: true,
            data: {
                columns: rows.length > 0 ? Object.keys(rows[0]) : [],
                rows: rows,
                total: total,
                limit: limit,
                offset: offset
            }
        });
        
    } catch (error) {
        console.error('Failed to get table data:', error);
        res.json({
            success: false,
            error: error.message
        });
    }
});

/**
 * 重置会话数据库
 */
router.post('/reset', (req, res) => {
    const { sessionId = 'default' } = req.body;
    
    try {
        if (sessions.has(sessionId)) {
            const session = sessions.get(sessionId);
            session.db.close();
            sessions.delete(sessionId);
        }
        
        res.json({
            success: true,
            message: '数据库已重置'
        });
        
    } catch (error) {
        console.error('Failed to reset database:', error);
        res.json({
            success: false,
            error: error.message
        });
    }
});

/**
 * 导入示例数据（Oracle 风格）
 */
router.post('/sample-data', async (req, res) => {
    const { sessionId = 'default' } = req.body;
    
    try {
        const db = getSessionDb(sessionId);
        
        // EMP 经典四表示例数据（SQLite 语法）
        const sampleSql = `
-- 创建 BONUS 奖金表
CREATE TABLE IF NOT EXISTS BONUS (
    ENAME TEXT,
    JOB   TEXT,
    SAL   NUMERIC,
    COMM  NUMERIC
);

-- 创建 DEPT 部门表
CREATE TABLE IF NOT EXISTS DEPT (
    DEPTNO INTEGER NOT NULL PRIMARY KEY,
    DNAME  TEXT,
    LOC    TEXT
);

-- 创建 EMP 雇员表
CREATE TABLE IF NOT EXISTS EMP (
    EMPNO    INTEGER NOT NULL PRIMARY KEY,
    ENAME    TEXT,
    JOB      TEXT,
    MGR      INTEGER,
    HIREDATE TEXT,
    SAL      NUMERIC,
    COMM     NUMERIC,
    DEPTNO   INTEGER,
    FOREIGN KEY (DEPTNO) REFERENCES DEPT(DEPTNO)
);

-- 创建 SALGRADE 工资等级表
CREATE TABLE IF NOT EXISTS SALGRADE (
    GRADE INTEGER,
    LOSAL NUMERIC,
    HISAL NUMERIC
);

-- 插入 DEPT 数据
INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (10, 'ACCOUNTING', 'NEW YORK');
INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (20, 'RESEARCH', 'DALLAS');
INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (30, 'SALES', 'CHICAGO');
INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (40, 'OPERATIONS', 'BOSTON');

-- 插入 EMP 数据（先插 KING 避免外键自引用问题）
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7839, 'KING', 'PRESIDENT', NULL, '1981-11-17', 5000, NULL, 10);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7566, 'JONES', 'MANAGER', 7839, '1981-04-02', 2975, NULL, 20);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7698, 'BLAKE', 'MANAGER', 7839, '1981-05-01', 2850, NULL, 30);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7782, 'CLARK', 'MANAGER', 7839, '1981-06-09', 2450, NULL, 10);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7788, 'SCOTT', 'ANALYST', 7566, '1987-04-19', 3000, NULL, 20);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7902, 'FORD', 'ANALYST', 7566, '1981-12-03', 3000, NULL, 20);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7369, 'SMITH', 'CLERK', 7902, '1980-12-17', 800, NULL, 20);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7499, 'ALLEN', 'SALESMAN', 7698, '1981-02-20', 1600, 300, 30);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7521, 'WARD', 'SALESMAN', 7698, '1981-02-22', 1250, 500, 30);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7654, 'MARTIN', 'SALESMAN', 7698, '1981-09-28', 1250, 1400, 30);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7844, 'TURNER', 'SALESMAN', 7698, '1981-09-08', 1500, 0, 30);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7876, 'ADAMS', 'CLERK', 7788, '1987-05-23', 1100, NULL, 20);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7900, 'JAMES', 'CLERK', 7698, '1981-12-03', 950, NULL, 30);
INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
VALUES (7934, 'MILLER', 'CLERK', 7782, '1982-01-23', 1300, NULL, 10);

-- 插入 SALGRADE 数据
INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (1, 700, 1200);
INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (2, 1201, 1400);
INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (3, 1401, 2000);
INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (4, 2001, 3000);
INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (5, 3001, 9999);
`;
        
        // 执行示例 SQL
        await execSQL(db, sampleSql);
        
        res.json({
            success: true,
            message: '示例数据导入成功！包含：DEPT部门表(4条)、EMP雇员表(14条)、SALGRADE工资等级表(5条)、BONUS奖金表(空)'
        });
        
    } catch (error) {
        console.error('Failed to load sample data:', error);
        res.json({
            success: false,
            error: error.message
        });
    }
});

// 清理过期会话的定时任务
setInterval(() => {
    const now = Date.now();
    let cleaned = 0;
    
    for (const [id, session] of sessions.entries()) {
        if (now - session.lastAccess > SESSION_TIMEOUT) {
            session.db.close();
            sessions.delete(id);
            cleaned++;
        }
    }
    
    if (cleaned > 0) {
        console.log(`Cleaned ${cleaned} expired sessions`);
    }
}, 5 * 60 * 1000); // 每5分钟检查一次

module.exports = router;
