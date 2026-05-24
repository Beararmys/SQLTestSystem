const express = require('express');
const router = express.Router();
const oracledb = require('oracledb');
const db = require('../models/init_sql_history');

// Oracle 连接配置
const dbConfig = {
    user: process.env.ORACLE_USER || 'system',
    password: process.env.ORACLE_PASSWORD || '123456',
    connectString: process.env.ORACLE_CONNECT_STRING || 'localhost:1521/XE'
};

// 会话管理
const sessions = new Map();
const SESSION_TIMEOUT = 120 * 60 * 1000; // 120分钟

// 初始化 Oracle 连接池
let pool;

async function initializePool() {
    try {
        pool = await oracledb.createPool({
            user: dbConfig.user,
            password: dbConfig.password,
            connectString: dbConfig.connectString,
            poolMin: 5,
            poolMax: 1000,
            poolIncrement: 5
        });
        console.log('✅ Oracle 连接池创建成功 (最大连接数: 1000)');
    } catch (err) {
        console.error('❌ Oracle 连接池创建失败:', err.message);
        throw err;
    }
}

// 启动时初始化连接池
initializePool();

/**
 * 生成会话 Schema 名称
 */
function getSchemaName(sessionId) {
    // 连接到 PDB (XEPDB1)，普通用户名不能以 C## 开头
    // 限制：30字符，字母数字下划线
    const cleaned = sessionId.replace(/[^a-zA-Z0-9_]/g, '').substring(0, 20);
    return `SQL_${cleaned}`.toUpperCase();
}

/**
 * 创建用户 Schema
 */
async function createUserSchema(sessionId) {
    const schemaName = getSchemaName(sessionId);
    const password = `Pwd_${sessionId.substring(0, 10)}`;
    
    let connection;
    try {
        connection = await pool.getConnection();
        
        // 检查用户是否已存在
        const result = await connection.execute(
            `SELECT username FROM all_users WHERE username = :schemaName`,
            { schemaName }
        );
        
        if (result.rows.length === 0) {
            // 创建用户
            await connection.execute(
                `CREATE USER ${schemaName} IDENTIFIED BY "${password}"`,
                [], { autoCommit: true }
            );
            
            // 授予基础权限
            await connection.execute(
                `GRANT CONNECT, RESOURCE TO ${schemaName}`,
                [], { autoCommit: true }
            );
            
            // 授予创建视图权限
            await connection.execute(
                `GRANT CREATE VIEW TO ${schemaName}`,
                [], { autoCommit: true }
            );
            
            // 授予表空间配额
            await connection.execute(
                `ALTER USER ${schemaName} QUOTA UNLIMITED ON USERS`,
                [], { autoCommit: true }
            );
            
            console.log(`✅ 创建 Schema: ${schemaName}`);
        }
        
        return { schemaName, password };
        
    } catch (err) {
        console.error('创建 Schema 失败:', err.message);
        throw err;
    } finally {
        if (connection) {
            try {
                await connection.close();
            } catch (err) {
                console.error('关闭连接失败:', err);
            }
        }
    }
}

/**
 * 获取用户 Schema 连接
 */
async function getUserConnection(sessionId) {
    const now = Date.now();
    
    if (!sessions.has(sessionId)) {
        // 创建新会话
        const { schemaName, password } = await createUserSchema(sessionId);
        sessions.set(sessionId, {
            schemaName,
            password,
            lastAccess: now
        });
    } else {
        // 更新访问时间
        sessions.get(sessionId).lastAccess = now;
    }
    
    const session = sessions.get(sessionId);
    
    // 创建该用户的连接
    const connection = await oracledb.getConnection({
        user: session.schemaName,
        password: session.password,
        connectString: dbConfig.connectString
    });
    
    return connection;
}

/**
 * 删除用户 Schema
 */
async function dropUserSchema(sessionId) {
    const schemaName = getSchemaName(sessionId);
    
    let connection;
    try {
        connection = await pool.getConnection();
        
        await connection.execute(
            `DROP USER ${schemaName} CASCADE`,
            [], { autoCommit: true }
        );
        
        console.log(`🗑️ 删除 Schema: ${schemaName}`);
        
    } catch (err) {
        if (err.errorNum !== 1918) { // ORA-01918: user does not exist
            console.error('删除 Schema 失败:', err.message);
        }
    } finally {
        if (connection) {
            try {
                await connection.close();
            } catch (err) {
                console.error('关闭连接失败:', err);
            }
        }
    }
}

/**
 * 记录查询历史到 SQLite
 */
function recordQueryHistory(studentId, sessionId, sql, executionTime, success, errorMessage, resultRows, affectedRows) {
    console.log('🔍 recordQueryHistory 调用参数:', {
        studentId,
        sessionId,
        sql: sql.substring(0, 50) + '...',
        executionTime,
        success
    });
    
    // 如果 studentId 不是有效的学生 ID（比如 'default' 或临时会话），则不记录
    if (!studentId || studentId === 'default' || studentId.startsWith('session_')) {
        console.log('⚠️  studentId 无效，不记录历史:', studentId);
        return;
    }
    
    const insertSql = `INSERT INTO sql_query_history 
        (student_id, session_id, sql_statement, execution_time, success, error_message, result_rows, affected_rows)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
    
    db.run(insertSql, [
        studentId,
        sessionId,
        sql,
        executionTime,
        success ? 1 : 0,
        errorMessage || null,
        resultRows || 0,
        affectedRows || 0
    ], (err) => {
        if (err) {
            console.error('❌ 记录查询历史失败:', err.message);
        } else {
            console.log('✅ 查询历史记录成功');
        }
    });
}

/**
 * 执行 SQL（支持完整 Oracle 语法）
 */
router.post('/execute', async (req, res) => {
    const { sql, sessionId = 'default', studentId } = req.body;
    
    if (!sql || !sql.trim()) {
        return res.status(400).json({
            success: false,
            error: 'SQL语句不能为空'
        });
    }
    
    let connection;
    let executionSuccess = false;
    let executionError = null;
    let executionTime = 0;
    let resultRows = 0;
    let affectedRows = 0;
    
    try {
        connection = await getUserConnection(sessionId);
        const startTime = Date.now();
        
        console.log('执行 SQL:', sql);
        
        // 分割多条语句（按分号分隔）
        const statements = sql.split(';').filter(s => s.trim());
        let lastResult = null;
        affectedRows = 0;
        
        for (const statement of statements) {
            const trimmed = statement.trim();
            if (!trimmed) continue;
            
            const upperStatement = trimmed.toUpperCase();
            
            // 判断是否为查询语句
            if (upperStatement.startsWith('SELECT') || 
                upperStatement.startsWith('WITH')) {
                
                // 查询语句
                const result = await connection.execute(trimmed, [], {
                    outFormat: oracledb.OUT_FORMAT_OBJECT
                });
                
                lastResult = {
                    columns: result.metaData.map(col => col.name),
                    values: result.rows.map(row => 
                        result.metaData.map(col => row[col.name])
                    ),
                    rowCount: result.rows.length
                };
                
                resultRows = result.rows.length;
                
            } else {
                // DDL/DML 语句
                const result = await connection.execute(trimmed, [], {
                    autoCommit: true
                });
                affectedRows += result.rowsAffected || 0;
            }
        }
        
        executionTime = Date.now() - startTime;
        executionSuccess = true;
        
        // 记录查询历史
        recordQueryHistory(studentId, sessionId, sql, executionTime, true, null, resultRows, affectedRows);
        
        res.json({
            success: true,
            result: lastResult,
            affectedRows,
            executionTime,
            message: lastResult ? 
                `查询成功，返回 ${lastResult.rowCount} 行数据` : 
                `执行成功，影响 ${affectedRows} 行`,
            syntaxConverted: false // Oracle 原生执行，无需转换
        });
        
    } catch (error) {
        console.error('SQL 执行错误:', error);
        executionTime = Date.now() - (connection ? 0 : Date.now());
        executionError = error.message;
        
        // 记录失败的查询
        recordQueryHistory(studentId, sessionId, sql, executionTime, false, executionError, 0, 0);
        
        res.json({
            success: false,
            error: error.message
        });
    } finally {
        if (connection) {
            try {
                await connection.close();
            } catch (err) {
                console.error('关闭连接失败:', err);
            }
        }
    }
});

/**
 * 获取表结构
 */
router.get('/tables', async (req, res) => {
    const { sessionId = 'default' } = req.query;
    
    let connection;
    try {
        connection = await getUserConnection(sessionId);
        
        // 获取当前用户的所有表和视图
        const tablesAndViews = await connection.execute(
            `SELECT table_name, 'TABLE' as object_type FROM user_tables
             UNION ALL
             SELECT view_name as table_name, 'VIEW' as object_type FROM user_views
             ORDER BY table_name`,
            [], { outFormat: oracledb.OUT_FORMAT_OBJECT }
        );
        
        const result = [];
        
        for (const obj of tablesAndViews.rows) {
            const objectName = obj.TABLE_NAME;
            const objectType = obj.OBJECT_TYPE;
            
            // 获取列信息（表和视图都存储在 user_tab_columns 中）
            const columns = await connection.execute(
                `SELECT column_name, data_type, data_length, nullable, 
                        data_default, data_precision, data_scale
                 FROM user_tab_columns 
                 WHERE table_name = :objectName 
                 ORDER BY column_id`,
                { objectName },
                { outFormat: oracledb.OUT_FORMAT_OBJECT }
            );
            
            // 获取主键信息（仅适用于表）
            let pkColumns = new Set();
            if (objectType === 'TABLE') {
                const primaryKeys = await connection.execute(
                    `SELECT cols.column_name
                     FROM user_constraints cons, user_cons_columns cols
                     WHERE cons.constraint_type = 'P'
                       AND cons.constraint_name = cols.constraint_name
                       AND cons.table_name = :objectName`,
                    { objectName },
                    { outFormat: oracledb.OUT_FORMAT_OBJECT }
                );
                pkColumns = new Set(primaryKeys.rows.map(r => r.COLUMN_NAME));
            }
            
            // 获取行数
            let rowCount = 0;
            try {
                const count = await connection.execute(
                    `SELECT COUNT(*) as CNT FROM ${objectName}`,
                    [], { outFormat: oracledb.OUT_FORMAT_OBJECT }
                );
                rowCount = count.rows[0].CNT;
            } catch (err) {
                // 某些视图可能无法计数，忽略错误
                rowCount = 0;
            }
            
            result.push({
                name: objectName,
                type: objectType,  // 添加对象类型标识
                rowCount: rowCount,
                columns: columns.rows.map(col => ({
                    name: col.COLUMN_NAME,
                    type: col.DATA_TYPE,
                    length: col.DATA_LENGTH,
                    precision: col.DATA_PRECISION,
                    scale: col.DATA_SCALE,
                    notNull: col.NULLABLE === 'N',
                    primaryKey: pkColumns.has(col.COLUMN_NAME),
                    defaultValue: col.DATA_DEFAULT
                }))
            });
        }
        
        res.json({
            success: true,
            tables: result
        });
        
    } catch (error) {
        console.error('获取表结构失败:', error);
        res.json({
            success: false,
            error: error.message
        });
    } finally {
        if (connection) {
            try {
                await connection.close();
            } catch (err) {
                console.error('关闭连接失败:', err);
            }
        }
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
    
    let connection;
    try {
        connection = await getUserConnection(sessionId);
        
        // 获取总行数
        const countResult = await connection.execute(
            `SELECT COUNT(*) as CNT FROM ${tableName}`,
            [], { outFormat: oracledb.OUT_FORMAT_OBJECT }
        );
        const total = countResult.rows[0].CNT;
        
        // 使用 OFFSET FETCH 分页（Oracle 12c+）
        const dataResult = await connection.execute(
            `SELECT * FROM ${tableName} 
             ORDER BY 1 
             OFFSET :offset ROWS FETCH NEXT :limit ROWS ONLY`,
            { offset, limit },
            { outFormat: oracledb.OUT_FORMAT_OBJECT }
        );
        
        res.json({
            success: true,
            data: {
                columns: dataResult.metaData.map(col => col.name),
                rows: dataResult.rows,
                total: total,
                limit: limit,
                offset: offset
            }
        });
        
    } catch (error) {
        console.error('获取表数据失败:', error);
        res.json({
            success: false,
            error: error.message
        });
    } finally {
        if (connection) {
            try {
                await connection.close();
            } catch (err) {
                console.error('关闭连接失败:', err);
            }
        }
    }
});

/**
 * 重置会话（删除所有表）
 */
router.post('/reset', async (req, res) => {
    const { sessionId = 'default' } = req.body;
    
    try {
        // 删除并重新创建 Schema
        await dropUserSchema(sessionId);
        sessions.delete(sessionId);
        
        res.json({
            success: true,
            message: '数据库已重置'
        });
        
    } catch (error) {
        console.error('重置失败:', error);
        res.json({
            success: false,
            error: error.message
        });
    }
});

/**
 * 导入示例数据（完整 Oracle 语法）
 */
router.post('/sample-data', async (req, res) => {
    const { sessionId = 'default' } = req.body;
    
    let connection;
    try {
        connection = await getUserConnection(sessionId);
        
        // EMP 经典四表示例数据（Oracle 标准语法）
        // 先清理已有对象（忽略不存在的错误）
        const dropStatements = [
            `DROP TABLE EMP CASCADE CONSTRAINTS`,
            `DROP TABLE DEPT CASCADE CONSTRAINTS`,
            `DROP TABLE SALGRADE CASCADE CONSTRAINTS`,
            `DROP TABLE BONUS CASCADE CONSTRAINTS`
        ];
        for (const stmt of dropStatements) {
            try {
                await connection.execute(stmt, [], { autoCommit: true });
            } catch (e) {
                // 忽略对象不存在的错误 (ORA-00942)
            }
        }

        const statements = [
            // 创建 BONUS 奖金表
            `CREATE TABLE BONUS (
                ENAME VARCHAR2(10),
                JOB   VARCHAR2(9),
                SAL   NUMBER,
                COMM  NUMBER
            )`,

            // 创建 DEPT 部门表
            `CREATE TABLE DEPT (
                DEPTNO NUMBER(2) NOT NULL,
                DNAME  VARCHAR2(14),
                LOC    VARCHAR2(13),
                CONSTRAINT PK_DEPT PRIMARY KEY (DEPTNO)
            )`,

            // 创建 EMP 雇员表
            `CREATE TABLE EMP (
                EMPNO    NUMBER(4) NOT NULL,
                ENAME    VARCHAR2(10),
                JOB      VARCHAR2(9),
                MGR      NUMBER(4),
                HIREDATE DATE,
                SAL      NUMBER(7,2),
                COMM     NUMBER(7,2),
                DEPTNO   NUMBER(2),
                CONSTRAINT PK_EMP PRIMARY KEY (EMPNO),
                CONSTRAINT FK_DEPTNO FOREIGN KEY (DEPTNO) REFERENCES DEPT(DEPTNO)
            )`,

            // 创建 SALGRADE 工资等级表
            `CREATE TABLE SALGRADE (
                GRADE NUMBER,
                LOSAL NUMBER,
                HISAL NUMBER
            )`,

            // 插入 DEPT 数据
            `INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (10, 'ACCOUNTING', 'NEW YORK')`,
            `INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (20, 'RESEARCH', 'DALLAS')`,
            `INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (30, 'SALES', 'CHICAGO')`,
            `INSERT INTO DEPT (DEPTNO, DNAME, LOC) VALUES (40, 'OPERATIONS', 'BOSTON')`,

            // 插入 EMP 数据（先插入无上级的 KING，再插其他人，避免 MGR 自引用顺序问题）
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7839, 'KING', 'PRESIDENT', NULL, TO_DATE('17-11-1981', 'DD-MM-YYYY'), 5000, NULL, 10)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7566, 'JONES', 'MANAGER', 7839, TO_DATE('02-04-1981', 'DD-MM-YYYY'), 2975, NULL, 20)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7698, 'BLAKE', 'MANAGER', 7839, TO_DATE('01-05-1981', 'DD-MM-YYYY'), 2850, NULL, 30)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7782, 'CLARK', 'MANAGER', 7839, TO_DATE('09-06-1981', 'DD-MM-YYYY'), 2450, NULL, 10)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7369, 'SMITH', 'CLERK', 7902, TO_DATE('17-12-1980', 'DD-MM-YYYY'), 800, NULL, 20)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7499, 'ALLEN', 'SALESMAN', 7698, TO_DATE('20-02-1981', 'DD-MM-YYYY'), 1600, 300, 30)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7521, 'WARD', 'SALESMAN', 7698, TO_DATE('22-02-1981', 'DD-MM-YYYY'), 1250, 500, 30)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7654, 'MARTIN', 'SALESMAN', 7698, TO_DATE('28-09-1981', 'DD-MM-YYYY'), 1250, 1400, 30)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7788, 'SCOTT', 'ANALYST', 7566, TO_DATE('19-04-1987', 'DD-MM-YYYY'), 3000, NULL, 20)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7844, 'TURNER', 'SALESMAN', 7698, TO_DATE('08-09-1981', 'DD-MM-YYYY'), 1500, 0, 30)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7876, 'ADAMS', 'CLERK', 7788, TO_DATE('23-05-1987', 'DD-MM-YYYY'), 1100, NULL, 20)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7900, 'JAMES', 'CLERK', 7698, TO_DATE('03-12-1981', 'DD-MM-YYYY'), 950, NULL, 30)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7902, 'FORD', 'ANALYST', 7566, TO_DATE('03-12-1981', 'DD-MM-YYYY'), 3000, NULL, 20)`,
            `INSERT INTO EMP (EMPNO, ENAME, JOB, MGR, HIREDATE, SAL, COMM, DEPTNO)
             VALUES (7934, 'MILLER', 'CLERK', 7782, TO_DATE('23-01-1982', 'DD-MM-YYYY'), 1300, NULL, 10)`,

            // 插入 SALGRADE 数据
            `INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (1, 700, 1200)`,
            `INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (2, 1201, 1400)`,
            `INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (3, 1401, 2000)`,
            `INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (4, 2001, 3000)`,
            `INSERT INTO SALGRADE (GRADE, LOSAL, HISAL) VALUES (5, 3001, 9999)`
        ];
        
        // 执行所有语句
        for (const stmt of statements) {
            await connection.execute(stmt, [], { autoCommit: false });
        }
        
        // 提交事务
        await connection.commit();
        
        res.json({
            success: true,
            message: '示例数据导入成功！包含：DEPT部门表(4条)、EMP雇员表(14条)、SALGRADE工资等级表(5条)、BONUS奖金表(空)'
        });
        
    } catch (error) {
        console.error('导入示例数据失败:', error);
        if (connection) {
            try {
                await connection.rollback();
            } catch (err) {
                console.error('回滚失败:', err);
            }
        }
        res.json({
            success: false,
            error: error.message
        });
    } finally {
        if (connection) {
            try {
                await connection.close();
            } catch (err) {
                console.error('关闭连接失败:', err);
            }
        }
    }
});

/**
 * 清理过期会话
 */
setInterval(async () => {
    const now = Date.now();
    let cleaned = 0;
    
    for (const [sessionId, session] of sessions.entries()) {
        if (now - session.lastAccess > SESSION_TIMEOUT) {
            await dropUserSchema(sessionId);
            sessions.delete(sessionId);
            cleaned++;
        }
    }
    
    if (cleaned > 0) {
        console.log(`🧹 清理了 ${cleaned} 个过期会话`);
    }
}, 5 * 60 * 1000); // 每5分钟检查一次

/**
 * 优雅关闭
 */
process.on('SIGTERM', async () => {
    console.log('收到 SIGTERM 信号，正在关闭连接池...');
    if (pool) {
        await pool.close(10);
    }
    process.exit(0);
});

module.exports = router;
