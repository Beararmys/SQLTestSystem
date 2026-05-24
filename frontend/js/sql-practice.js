/**
 * SQL Practice Page - Main JavaScript
 * Handles SQL.js database, CodeMirror editor, and UI interactions
 */

// Global variables
let db = null;
let editor = null;
let sqlJsLoaded = false;
let codeMirrorLoaded = false;

// Configuration
const CONFIG = {
    storageKey: 'sql_practice_db',
    historyKey: 'sql_practice_history',
    scriptsKey: 'sql_practice_scripts',
    maxHistorySize: 50,
    pageSize: 20
};

// Sample database SQL
const SAMPLE_DATA = `
-- 创建学生表
CREATE TABLE IF NOT EXISTS students (
    student_id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    age INTEGER,
    gender TEXT CHECK(gender IN ('男', '女')),
    class_name TEXT,
    enrollment_date DATE
);

-- 创建课程表
CREATE TABLE IF NOT EXISTS courses (
    course_id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_name TEXT NOT NULL,
    credits INTEGER,
    teacher TEXT,
    description TEXT
);

-- 创建选课表
CREATE TABLE IF NOT EXISTS enrollments (
    enrollment_id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    course_id INTEGER NOT NULL,
    enrollment_date DATE,
    score INTEGER,
    FOREIGN KEY (student_id) REFERENCES students(student_id),
    FOREIGN KEY (course_id) REFERENCES courses(course_id)
);

-- 插入学生数据
INSERT INTO students (name, age, gender, class_name, enrollment_date) VALUES
('张三', 20, '男', '计算机1班', '2023-09-01'),
('李四', 19, '女', '计算机1班', '2023-09-01'),
('王五', 21, '男', '计算机2班', '2023-09-01'),
('赵六', 20, '女', '计算机2班', '2023-09-01'),
('钱七', 22, '男', '软件工程1班', '2023-09-01'),
('孙八', 19, '女', '软件工程1班', '2023-09-01'),
('周九', 20, '男', '软件工程2班', '2023-09-01'),
('吴十', 21, '女', '软件工程2班', '2023-09-01');

-- 插入课程数据
INSERT INTO courses (course_name, credits, teacher, description) VALUES
('数据库原理', 4, '张教授', 'SQL基础与数据库设计'),
('数据结构', 4, '李教授', '常用数据结构与算法'),
('操作系统', 3, '王教授', '操作系统基本原理'),
('计算机网络', 3, '赵教授', '网络协议与应用'),
('软件工程', 3, '钱教授', '软件开发方法论'),
('Web开发', 2, '孙教授', 'HTML/CSS/JavaScript');

-- 插入选课数据
INSERT INTO enrollments (student_id, course_id, enrollment_date, score) VALUES
(1, 1, '2023-09-10', 95),
(1, 2, '2023-09-10', 88),
(1, 3, '2023-09-10', 92),
(2, 1, '2023-09-10', 89),
(2, 2, '2023-09-10', 90),
(2, 4, '2023-09-10', 85),
(3, 1, '2023-09-10', 78),
(3, 3, '2023-09-10', 82),
(4, 2, '2023-09-10', 91),
(4, 4, '2023-09-10', 87),
(5, 1, '2023-09-10', 93),
(5, 5, '2023-09-10', 88),
(6, 2, '2023-09-10', 86),
(6, 6, '2023-09-10', 94),
(7, 3, '2023-09-10', 80),
(7, 5, '2023-09-10', 85),
(8, 4, '2023-09-10', 92),
(8, 6, '2023-09-10', 89);
`;

/**
 * Initialize the application
 */
async function init() {
    console.log('Initializing SQL Practice application...');
    
    // Wait for SQL.js to load
    if (!window.sqlJsReady) {
        await new Promise(resolve => {
            window.addEventListener('sqljsready', resolve);
        });
    }
    
    // Wait for CodeMirror to load
    if (!window.codeMirrorReady) {
        await new Promise(resolve => {
            window.addEventListener('codemirrorready', resolve);
        });
    }
    
    console.log('All dependencies loaded');
    
    // Initialize database
    await initDatabase();
    
    // Initialize CodeMirror editor
    initEditor();
    
    // Load execution history
    loadHistory();
    
    // Display table structure
    displayTableStructure();
    
    // Get user info
    const user = Storage.getUser();
    if (user) {
        document.getElementById('userInfo').innerHTML = 
            `<i class="fas fa-user-circle"></i> ${user.name || user.student_id}`;
    }
    
    console.log('Application initialized successfully');
}

/**
 * Initialize SQL.js database
 */
async function initDatabase() {
    console.log('Initializing database...');
    
    try {
        // Initialize SQL.js
        const SQL = await initSqlJs({
            locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.8.0/${file}`
        });
        
        // Try to load existing database from LocalStorage
        const savedDb = localStorage.getItem(CONFIG.storageKey);
        
        if (savedDb) {
            // Load existing database
            const uint8Array = new Uint8Array(JSON.parse(savedDb));
            db = new SQL.Database(uint8Array);
            console.log('Loaded existing database from LocalStorage');
        } else {
            // Create new database
            db = new SQL.Database();
            console.log('Created new database');
        }
        
        return db;
    } catch (error) {
        console.error('Failed to initialize database:', error);
        showMessage('数据库初始化失败：' + error.message, 'error');
    }
}

/**
 * Save database to LocalStorage
 */
function saveDatabase() {
    try {
        const data = db.export();
        const array = Array.from(data);
        localStorage.setItem(CONFIG.storageKey, JSON.stringify(array));
        console.log('Database saved to LocalStorage');
    } catch (error) {
        console.error('Failed to save database:', error);
        showMessage('数据库保存失败：' + error.message, 'error');
    }
}

/**
 * Reset database
 */
async function resetDatabase() {
    if (!confirm('确定要重置数据库吗？这将清除所有表和数据！')) {
        return;
    }
    
    try {
        // Close current database
        if (db) {
            db.close();
        }
        
        // Clear LocalStorage
        localStorage.removeItem(CONFIG.storageKey);
        
        // Reinitialize
        await initDatabase();
        
        // Refresh UI
        displayTableStructure();
        document.getElementById('dataPanel').innerHTML = `
            <div class="empty-state">
                <i class="fas fa-mouse-pointer"></i>
                <p>点击左侧表名查看数据</p>
            </div>
        `;
        
        showMessage('数据库已重置', 'success');
    } catch (error) {
        console.error('Failed to reset database:', error);
        showMessage('重置失败：' + error.message, 'error');
    }
}

/**
 * Load sample data
 */
function loadSampleData() {
    if (!confirm('确定要导入示例数据吗？这将覆盖现有的同名表！')) {
        return;
    }
    
    try {
        // Execute sample SQL
        const statements = SAMPLE_DATA.split(';').filter(s => s.trim());
        
        for (const sql of statements) {
            if (sql.trim()) {
                db.run(sql);
            }
        }
        
        // Save database
        saveDatabase();
        
        // Refresh UI
        displayTableStructure();
        
        showMessage('示例数据导入成功！共创建3个表，插入多条数据', 'success');
    } catch (error) {
        console.error('Failed to load sample data:', error);
        showMessage('导入失败：' + error.message, 'error');
    }
}

/**
 * Display table structure in left sidebar
 */
function displayTableStructure() {
    const container = document.getElementById('tableList');
    const loading = document.getElementById('structureLoading');
    
    try {
        // Get all tables
        const result = db.exec(`
            SELECT name FROM sqlite_master 
            WHERE type='table' AND name NOT LIKE 'sqlite_%'
            ORDER BY name
        `);
        
        if (!result.length || !result[0].values.length) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-database"></i>
                    <p style="font-size: 13px;">暂无数据表<br>点击"导入示例数据"开始</p>
                </div>
            `;
            loading.classList.remove('active');
            return;
        }
        
        const tables = result[0].values.map(row => row[0]);
        
        // Build table list HTML
        let html = '';
        for (const tableName of tables) {
            // Get table info
            const tableInfo = db.exec(`PRAGMA table_info(${tableName})`);
            const columns = tableInfo[0]?.values || [];
            
            html += `
                <li class="table-item" data-table="${tableName}">
                    <div class="table-header" onclick="toggleTable('${tableName}')">
                        <div class="table-name">
                            <i class="fas fa-table"></i>
                            <span>${tableName}</span>
                        </div>
                        <i class="fas fa-chevron-right" style="transition: transform 0.3s;"></i>
                    </div>
                    <div class="table-columns">
            `;
            
            // Add columns
            for (const col of columns) {
                const [cid, name, type, notNull, defaultValue, pk] = col;
                let constraints = [];
                if (pk) constraints.push('PK');
                if (notNull) constraints.push('NOT NULL');
                
                const icon = pk ? '<i class="fas fa-key" style="color: #f39c12;"></i>' : '<i class="fas fa-columns" style="color: #95a5a6;"></i>';
                
                html += `
                    <div class="column-item">
                        ${icon}
                        <span class="column-name">${name}</span>
                        <span class="column-type">${type}</span>
                        ${constraints.length ? `<span class="column-constraint">[${constraints.join(', ')}]</span>` : ''}
                    </div>
                `;
            }
            
            html += `
                    </div>
                </li>
            `;
        }
        
        container.innerHTML = html;
        loading.classList.remove('active');
        
    } catch (error) {
        console.error('Failed to display table structure:', error);
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-triangle"></i>
                <p style="font-size: 13px; color: #e74c3c;">加载失败</p>
            </div>
        `;
        loading.classList.remove('active');
    }
}

/**
 * Toggle table expansion
 */
function toggleTable(tableName) {
    const tableItem = document.querySelector(`[data-table="${tableName}"]`);
    const isExpanded = tableItem.classList.contains('expanded');
    
    // Collapse all tables first
    document.querySelectorAll('.table-item').forEach(item => {
        item.classList.remove('expanded');
    });
    
    // Expand clicked table if it wasn't expanded
    if (!isExpanded) {
        tableItem.classList.add('expanded');
        // Load table data
        loadTableData(tableName);
    }
}

/**
 * Load table data into right panel
 */
function loadTableData(tableName, page = 1) {
    const dataPanel = document.getElementById('dataPanel');
    
    try {
        // Get total count
        const countResult = db.exec(`SELECT COUNT(*) as count FROM ${tableName}`);
        const totalRows = countResult[0]?.values[0]?.[0] || 0;
        const totalPages = Math.ceil(totalRows / CONFIG.pageSize);
        
        // Get data with pagination
        const offset = (page - 1) * CONFIG.pageSize;
        const result = db.exec(`SELECT * FROM ${tableName} LIMIT ${CONFIG.pageSize} OFFSET ${offset}`);
        
        if (!result.length) {
            dataPanel.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-inbox"></i>
                    <p>表 "${tableName}" 暂无数据</p>
                </div>
            `;
            return;
        }
        
        const columns = result[0].columns;
        const values = result[0].values;
        
        // Build table HTML
        let html = `
            <h3 style="margin-bottom: 15px; color: #667eea; display: flex; align-items: center; gap: 8px;">
                <i class="fas fa-table"></i> ${tableName}
            </h3>
            <div class="data-table-container">
                <table class="result-table">
                    <thead>
                        <tr>
        `;
        
        // Add column headers
        for (const col of columns) {
            html += `<th>${col}</th>`;
        }
        html += `
                        </tr>
                    </thead>
                    <tbody>
        `;
        
        // Add data rows
        for (const row of values) {
            html += '<tr>';
            for (const cell of row) {
                html += `<td>${cell !== null ? cell : '<em style="color: #999;">NULL</em>'}</td>`;
            }
            html += '</tr>';
        }
        
        html += `
                    </tbody>
                </table>
            </div>
        `;
        
        // Add pagination
        if (totalPages > 1) {
            html += `
                <div class="pagination">
                    <button class="btn btn-secondary" ${page === 1 ? 'disabled' : ''} 
                            onclick="loadTableData('${tableName}', ${page - 1})">
                        <i class="fas fa-chevron-left"></i> 上一页
                    </button>
                    <span style="font-size: 13px; color: #666;">
                        第 ${page} / ${totalPages} 页 (共 ${totalRows} 条)
                    </span>
                    <button class="btn btn-secondary" ${page === totalPages ? 'disabled' : ''} 
                            onclick="loadTableData('${tableName}', ${page + 1})">
                        下一页 <i class="fas fa-chevron-right"></i>
                    </button>
                </div>
            `;
        }
        
        dataPanel.innerHTML = html;
        
        // Switch to data tab
        switchTab('data');
        
    } catch (error) {
        console.error('Failed to load table data:', error);
        dataPanel.innerHTML = `
            <div class="result-error">
                <strong><i class="fas fa-exclamation-triangle"></i> 加载失败</strong>
                <p style="margin-top: 8px; font-size: 13px;">${error.message}</p>
            </div>
        `;
    }
}

/**
 * Initialize CodeMirror editor
 */
function initEditor() {
    const textarea = document.getElementById('sqlEditor');
    
    try {
        editor = CodeMirror.fromTextArea(textarea, {
            mode: 'text/x-sql',
            theme: 'dracula',
            lineNumbers: true,
            lineWrapping: true,
            matchBrackets: true,
            autoCloseBrackets: true,
            extraKeys: {
                'Ctrl-Enter': executeSQL,
                'Cmd-Enter': executeSQL,
                'Ctrl-Space': 'autocomplete'
            },
            hintOptions: {
                completeSingle: false,
                tables: getTableHints()
            }
        });
        
        // Set initial height
        editor.setSize(null, '100%');
        
        console.log('CodeMirror editor initialized');
    } catch (error) {
        console.error('Failed to initialize CodeMirror:', error);
        showMessage('编辑器初始化失败：' + error.message, 'error');
    }
}

/**
 * Get table hints for autocomplete
 */
function getTableHints() {
    if (!db) return {};
    
    try {
        const result = db.exec(`
            SELECT name FROM sqlite_master 
            WHERE type='table' AND name NOT LIKE 'sqlite_%'
        `);
        
        if (!result.length) return {};
        
        const hints = {};
        const tables = result[0].values.map(row => row[0]);
        
        for (const tableName of tables) {
            const tableInfo = db.exec(`PRAGMA table_info(${tableName})`);
            const columns = tableInfo[0]?.values.map(col => col[1]) || [];
            hints[tableName] = columns;
        }
        
        return hints;
    } catch (error) {
        console.error('Failed to get table hints:', error);
        return {};
    }
}

/**
 * Clear editor content
 */
function clearEditor() {
    if (!editor) return;
    
    if (confirm('确定要清空编辑器内容吗？')) {
        editor.setValue('-- 在此输入SQL语句\n\n');
        editor.focus();
    }
}

/**
 * Execute SQL from editor
 */
function executeSQL() {
    if (!db || !editor) {
        showMessage('数据库或编辑器未就绪', 'error');
        return;
    }
    
    const sql = editor.getValue().trim();
    
    if (!sql) {
        showMessage('请输入SQL语句', 'error');
        return;
    }
    
    const startTime = performance.now();
    
    try {
        // Split multiple statements
        const statements = sql.split(';').filter(s => s.trim());
        let lastResult = null;
        let affectedRows = 0;
        
        for (const statement of statements) {
            if (!statement.trim()) continue;
            
            const trimmed = statement.trim().toUpperCase();
            
            // Execute statement
            if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
                lastResult = db.exec(statement);
            } else {
                db.run(statement);
                affectedRows++;
            }
        }
        
        const endTime = performance.now();
        const executionTime = (endTime - startTime).toFixed(2);
        
        // Save database if schema changed
        if (affectedRows > 0) {
            saveDatabase();
            displayTableStructure();
        }
        
        // Display result
        const resultContainer = document.getElementById('resultContainer');
        
        if (lastResult && lastResult.length > 0) {
            // Query result
            const result = lastResult[0];
            const columns = result.columns;
            const values = result.values;
            
            let html = `
                <div class="result-success">
                    <div class="result-meta">
                        <span><i class="fas fa-check-circle"></i> 查询成功</span>
                        <span><i class="fas fa-clock"></i> ${executionTime} ms</span>
                        <span><i class="fas fa-list"></i> ${values.length} 行</span>
                    </div>
                    <table class="result-table">
                        <thead>
                            <tr>
            `;
            
            for (const col of columns) {
                html += `<th>${col}</th>`;
            }
            
            html += `
                            </tr>
                        </thead>
                        <tbody>
            `;
            
            for (const row of values) {
                html += '<tr>';
                for (const cell of row) {
                    html += `<td>${cell !== null ? cell : '<em style="color: #999;">NULL</em>'}</td>`;
                }
                html += '</tr>';
            }
            
            html += `
                        </tbody>
                    </table>
                </div>
            `;
            
            resultContainer.innerHTML = html;
            
            // Add to history
            addToHistory(sql, 'success', `查询成功，返回 ${values.length} 行`);
            
        } else {
            // DDL/DML statement
            resultContainer.innerHTML = `
                <div class="result-success">
                    <div class="result-meta">
                        <span><i class="fas fa-check-circle"></i> 执行成功</span>
                        <span><i class="fas fa-clock"></i> ${executionTime} ms</span>
                        <span><i class="fas fa-edit"></i> ${affectedRows} 条语句已执行</span>
                    </div>
                    <p style="margin-top: 10px; color: #27ae60; font-weight: 500;">
                        SQL语句执行完成！
                    </p>
                </div>
            `;
            
            // Add to history
            addToHistory(sql, 'success', `执行成功`);
        }
        
    } catch (error) {
        console.error('SQL execution error:', error);
        
        // Detect Oracle syntax and provide conversion hints
        let conversionHints = detectOracleSyntax(sql, error.message);
        
        const resultContainer = document.getElementById('resultContainer');
        let errorHtml = `
            <div class="result-error">
                <strong><i class="fas fa-exclamation-triangle"></i> 执行失败</strong>
                <p style="margin-top: 10px; font-family: monospace; font-size: 13px; color: #c0392b;">
                    ${error.message}
                </p>
        `;
        
        // Add conversion hints if Oracle syntax detected
        if (conversionHints) {
            errorHtml += `
                <div style="margin-top: 15px; padding: 12px; background: #fff3cd; border-left: 4px solid #ffc107; border-radius: 4px;">
                    <strong style="color: #856404; display: block; margin-bottom: 8px;">
                        <i class="fas fa-lightbulb"></i> 检测到 Oracle 语法，可能需要转换：
                    </strong>
                    ${conversionHints}
                </div>
            `;
        }
        
        errorHtml += `</div>`;
        resultContainer.innerHTML = errorHtml;
        
        // Add to history
        addToHistory(sql, 'error', error.message);
    }
}

/**
 * Detect Oracle syntax and provide conversion hints
 */
function detectOracleSyntax(sql, errorMessage) {
    const hints = [];
    const sqlUpper = sql.toUpperCase();
    
    // Check for AUTO_INCREMENT (MySQL/Oracle)
    if (sqlUpper.includes('AUTO_INCREMENT') || errorMessage.includes('AUTO_INCREMENT')) {
        hints.push('✓ <code>AUTO_INCREMENT</code> → <code>AUTOINCREMENT</code>');
    }
    
    // Check for VARCHAR2
    if (sqlUpper.includes('VARCHAR2')) {
        hints.push('✓ <code>VARCHAR2(n)</code> → <code>TEXT</code>');
    }
    
    // Check for NUMBER
    if (sqlUpper.includes('NUMBER')) {
        hints.push('✓ <code>NUMBER</code> → <code>INTEGER</code> 或 <code>REAL</code>');
    }
    
    // Check for CHAR
    if (sqlUpper.match(/\bCHAR\s*\(\d+\)/)) {
        hints.push('✓ <code>CHAR(n)</code> → <code>TEXT</code>');
    }
    
    // Check for SYSDATE
    if (sqlUpper.includes('SYSDATE')) {
        hints.push('✓ <code>SYSDATE</code> → <code>CURRENT_TIMESTAMP</code> 或 <code>datetime(\'now\')</code>');
    }
    
    // Check for SYSTIMESTAMP
    if (sqlUpper.includes('SYSTIMESTAMP')) {
        hints.push('✓ <code>SYSTIMESTAMP</code> → <code>CURRENT_TIMESTAMP</code>');
    }
    
    // Check for DUAL
    if (sqlUpper.includes('FROM DUAL')) {
        hints.push('✓ <code>FROM DUAL</code> → 直接删除（SQLite 不需要 DUAL 表）');
    }
    
    // Check for SEQUENCE
    if (sqlUpper.includes('SEQUENCE') || sqlUpper.includes('.NEXTVAL')) {
        hints.push('✓ Oracle 序列 → 使用 <code>AUTOINCREMENT</code> 自动生成');
    }
    
    // Check for ENUM (MySQL)
    if (sqlUpper.includes('ENUM')) {
        hints.push('✓ <code>ENUM(...)</code> → <code>TEXT CHECK(column IN (...))</code>');
    }
    
    // Check for INDEX in CREATE TABLE
    if (sqlUpper.match(/INDEX\s+\w+\s*\([^)]+\)/)) {
        hints.push('✓ 内联索引 → 使用单独的 <code>CREATE INDEX</code> 语句');
    }
    
    if (hints.length > 0) {
        return '<ul style="margin: 8px 0 0 20px; font-size: 13px; color: #856404;">' + 
               hints.map(h => '<li style="margin: 4px 0;">' + h + '</li>').join('') + 
               '</ul><div style="margin-top: 8px; font-size: 12px; color: #856404;">💡 点击编辑器上方的 "Oracle→SQLite语法对照" 查看完整对照表</div>';
    }
    
    return null;
}

/**
 * Add to execution history
 */
function addToHistory(sql, status, message) {
    try {
        // Get existing history
        let history = JSON.parse(localStorage.getItem(CONFIG.historyKey) || '[]');
        
        // Add new record
        history.unshift({
            sql: sql,
            status: status,
            message: message,
            timestamp: new Date().toISOString()
        });
        
        // Limit history size
        if (history.length > CONFIG.maxHistorySize) {
            history = history.slice(0, CONFIG.maxHistorySize);
        }
        
        // Save to LocalStorage
        localStorage.setItem(CONFIG.historyKey, JSON.stringify(history));
        
        // Refresh history display
        loadHistory();
        
    } catch (error) {
        console.error('Failed to add to history:', error);
    }
}

/**
 * Load execution history
 */
function loadHistory() {
    const historyList = document.getElementById('historyList');
    
    try {
        const history = JSON.parse(localStorage.getItem(CONFIG.historyKey) || '[]');
        
        if (history.length === 0) {
            historyList.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-history"></i>
                    <p>暂无执行历史</p>
                </div>
            `;
            return;
        }
        
        let html = '';
        
        for (const item of history) {
            const date = new Date(item.timestamp);
            const timeStr = date.toLocaleString('zh-CN');
            const sqlPreview = item.sql.length > 50 
                ? item.sql.substring(0, 50) + '...' 
                : item.sql;
            
            html += `
                <li class="history-item ${item.status}" onclick="executeFromHistory(${history.indexOf(item)})">
                    <div class="history-sql">${sqlPreview.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>
                    <div class="history-meta">
                        <span><i class="fas fa-clock"></i> ${timeStr}</span>
                        <span>
                            <i class="fas fa-${item.status === 'success' ? 'check-circle' : 'times-circle'}" 
                               style="color: ${item.status === 'success' ? '#27ae60' : '#e74c3c'};"></i>
                        </span>
                    </div>
                </li>
            `;
        }
        
        historyList.innerHTML = html;
        
    } catch (error) {
        console.error('Failed to load history:', error);
        historyList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-triangle"></i>
                <p style="color: #e74c3c;">加载失败</p>
            </div>
        `;
    }
}

/**
 * Execute SQL from history
 */
function executeFromHistory(index) {
    try {
        const history = JSON.parse(localStorage.getItem(CONFIG.historyKey) || '[]');
        const item = history[index];
        
        if (item && editor) {
            editor.setValue(item.sql);
            editor.focus();
            
            // Switch to data tab to show editor
            const tabs = document.querySelectorAll('.tab');
            tabs.forEach(tab => tab.classList.remove('active'));
        }
    } catch (error) {
        console.error('Failed to execute from history:', error);
    }
}

/**
 * Clear execution history
 */
function clearHistory() {
    if (!confirm('确定要清空所有执行历史吗？')) {
        return;
    }
    
    try {
        localStorage.removeItem(CONFIG.historyKey);
        loadHistory();
        showMessage('执行历史已清空', 'success');
    } catch (error) {
        console.error('Failed to clear history:', error);
        showMessage('清空失败：' + error.message, 'error');
    }
}

/**
 * Save SQL script
 */
function saveScript() {
    if (!editor) return;
    
    const sql = editor.getValue();
    
    if (!sql.trim()) {
        alert('编辑器内容为空');
        return;
    }
    
    const scriptName = prompt('请输入脚本名称：');
    
    if (!scriptName) return;
    
    try {
        // Get existing scripts
        let scripts = JSON.parse(localStorage.getItem(CONFIG.scriptsKey) || '{}');
        
        // Save script
        scripts[scriptName] = {
            sql: sql,
            timestamp: new Date().toISOString()
        };
        
        localStorage.setItem(CONFIG.scriptsKey, JSON.stringify(scripts));
        
        showMessage(`脚本 "${scriptName}" 已保存`, 'success');
    } catch (error) {
        console.error('Failed to save script:', error);
        alert('保存失败：' + error.message);
    }
}

/**
 * Load SQL script
 */
function loadScript() {
    if (!editor) return;
    
    try {
        const scripts = JSON.parse(localStorage.getItem(CONFIG.scriptsKey) || '{}');
        const scriptNames = Object.keys(scripts);
        
        if (scriptNames.length === 0) {
            alert('暂无已保存的脚本');
            return;
        }
        
        let message = '请选择要加载的脚本（输入编号）：\n\n';
        scriptNames.forEach((name, index) => {
            const date = new Date(scripts[name].timestamp).toLocaleString('zh-CN');
            message += `${index + 1}. ${name} (${date})\n`;
        });
        
        const input = prompt(message);
        
        if (!input) return;
        
        const index = parseInt(input) - 1;
        
        if (index >= 0 && index < scriptNames.length) {
            const scriptName = scriptNames[index];
            editor.setValue(scripts[scriptName].sql);
            editor.focus();
            showMessage(`脚本 "${scriptName}" 已加载`, 'success');
        } else {
            alert('无效的编号');
        }
        
    } catch (error) {
        console.error('Failed to load script:', error);
        alert('加载失败：' + error.message);
    }
}

/**
 * Show message to user
 */
function showMessage(message, type = 'info') {
    const resultContainer = document.getElementById('resultContainer');
    const className = type === 'error' ? 'result-error' : 'result-success';
    const icon = type === 'error' ? 'fa-exclamation-triangle' : 'fa-check-circle';
    
    resultContainer.innerHTML = `
        <div class="${className}">
            <strong><i class="fas ${icon}"></i> ${type === 'error' ? '错误' : '成功'}</strong>
            <p style="margin-top: 8px;">${message}</p>
        </div>
    `;
}

// Initialize when DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}
