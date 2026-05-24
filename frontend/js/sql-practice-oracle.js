/**
 * SQL Practice - Oracle Sandbox Mode
 * 通过后端 API 执行 Oracle 语法的 SQL
 */

// 全局变量
let editor;
let sessionId = generateSessionId();
let executionHistory = [];
let tablesInfo = {}; // 保存表和视图的信息

// 获取持久化的会话 ID（同一学生每次回到页面使用同一个 sessionId，保留数据）
function generateSessionId() {
    const userId = localStorage.getItem('userId') || 'guest';
    const storageKey = `sqlPracticeSessionId_${userId}`;
    let saved = localStorage.getItem(storageKey);
    if (!saved) {
        // 首次访问才生成新 sessionId
        const random = Math.random().toString(36).substring(7);
        saved = `${userId}_${random}`;
        localStorage.setItem(storageKey, saved);
    }
    return saved;
}

// 初始化函数
async function init() {
    console.log('Initializing SQL Practice (Oracle Sandbox Mode)...');
    console.log('Session ID:', sessionId);
    
    // 等待 CodeMirror 加载完成
    await waitForCodeMirror();
    
    // 初始化 CodeMirror 编辑器
    initEditor();
    
    // 加载表结构
    await loadTables();
    
    // 从 localStorage 加载历史记录
    loadHistoryFromStorage();
    
    console.log('Initialization complete!');
}

/**
 * 等待 CodeMirror 加载完成
 */
function waitForCodeMirror() {
    return new Promise((resolve) => {
        if (typeof CodeMirror !== 'undefined') {
            console.log('CodeMirror already loaded');
            resolve();
        } else {
            console.log('Waiting for CodeMirror to load...');
            window.addEventListener('codemirrorready', () => {
                console.log('CodeMirror loaded via event');
                resolve();
            });
            
            // 备用方案：轮询检查
            const checkInterval = setInterval(() => {
                if (typeof CodeMirror !== 'undefined') {
                    console.log('CodeMirror loaded via polling');
                    clearInterval(checkInterval);
                    resolve();
                }
            }, 100);
        }
    });
}

/**
 * 初始化 CodeMirror 编辑器
 */
function initEditor() {
    const textarea = document.getElementById('sqlEditor');
    
    editor = CodeMirror.fromTextArea(textarea, {
        mode: 'text/x-sql',
        theme: 'default',
        lineNumbers: true,
        lineWrapping: true,
        autoCloseBrackets: true,
        matchBrackets: true,
        indentUnit: 4,
        indentWithTabs: false,
        extraKeys: {
            'Ctrl-Enter': executeSQL,
            'Ctrl-Space': 'autocomplete',
            'Ctrl-/': 'toggleComment'
        },
        hintOptions: {
            completeSingle: false
        }
    });
    
    // 设置编辑器高度为自适应，最大高度通过CSS控制
    editor.setSize(null, 'auto');
    
    // 恢复上次编辑的内容
    const savedCode = localStorage.getItem(`sqlPracticeCode_${sessionId}`);
    if (savedCode) {
        editor.setValue(savedCode);
    }
    
    // 编辑器内容变化时自动保存到 localStorage
    editor.on('change', () => {
        try {
            localStorage.setItem(`sqlPracticeCode_${sessionId}`, editor.getValue());
        } catch (e) {
            console.error('Failed to save editor content:', e);
        }
    });
    
    console.log('CodeMirror editor initialized');
}

/**
 * 执行 SQL
 */
async function executeSQL() {
    const sql = editor.getValue().trim();
    
    if (!sql) {
        showError('请输入 SQL 语句');
        return;
    }
    
    // 显示加载状态，并切换到执行结果 tab
    if (typeof switchTab === 'function') switchTab('result');
    const resultContainer = document.getElementById('resultContainer');
    resultContainer.innerHTML = `
        <div class="loading active">
            <div class="spinner"></div>
            <p style="margin-top: 10px; font-size: 14px; color: #666;">执行中...</p>
        </div>
    `;
    
    const startTime = Date.now();
    
    try {
        // 获取学生ID - 从user对象中获取student_id
        const user = JSON.parse(localStorage.getItem('user') || '{}');
        const studentId = user.student_id || localStorage.getItem('userId') || null;
        
        console.log('🔍 执行SQL - 学生ID:', studentId);
        console.log('🔍 执行SQL - 会话ID:', sessionId);
        
        const response = await fetch('/api/sql-practice/execute', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                sql: sql,
                sessionId: sessionId,
                studentId: studentId // 添加学生ID用于记录历史
            })
        });
        
        const data = await response.json();
        const executionTime = Date.now() - startTime;
        
        // 添加到历史记录
        addToHistory(sql, data.success, executionTime);
        
        // 显示结果
        if (data.success) {
            showSuccess(data, executionTime);
            // 刷新表列表
            await loadTables();
        } else {
            showError(data.error);
        }
        
    } catch (error) {
        console.error('SQL execution failed:', error);
        showError('网络错误：' + error.message);
    }
}

/**
 * 显示成功结果
 */
function showSuccess(data, executionTime) {
    const resultContainer = document.getElementById('resultContainer');
    
    let html = '<div class="result-success">';
    
    // 元数据
    html += '<div class="result-meta">';
    html += `<span><i class="fas fa-check-circle" style="color: #27ae60;"></i> ${data.message}</span>`;
    html += `<span><i class="fas fa-clock"></i> 执行时间: ${data.executionTime || executionTime}ms</span>`;
    if (data.syntaxConverted) {
        html += `<span style="color: #ff9800;"><i class="fas fa-exchange-alt"></i> Oracle语法已自动转换</span>`;
    }
    html += '</div>';
    
    // 查询结果表格
    if (data.result && data.result.values && data.result.values.length > 0) {
        html += '<table class="result-table">';
        
        // 表头
        html += '<thead><tr>';
        for (const col of data.result.columns) {
            html += `<th>${escapeHtml(col)}</th>`;
        }
        html += '</tr></thead>';
        
        // 数据行
        html += '<tbody>';
        for (const row of data.result.values) {
            html += '<tr>';
            for (const cell of row) {
                let displayValue;
                if (cell === null) {
                    displayValue = '<span style="color: #999; font-style: italic;">NULL</span>';
                } else {
                    const str = String(cell);
                    // 处理 oracledb 驱动将 DATE 类型自动转为 ISO 8601 字符串的情况
                    // 例如 "2025-01-01T16:00:00.000Z" → "2025-01-01"（UTC+8 时区补偿）
                    const isoDateMatch = str.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/);
                    if (isoDateMatch) {
                        // 将 UTC 时间转回本地时间后取日期部分，避免时区偏移导致日期显示错误
                        const localDate = new Date(str);
                        const y = localDate.getFullYear();
                        const m = String(localDate.getMonth() + 1).padStart(2, '0');
                        const d = String(localDate.getDate()).padStart(2, '0');
                        const hh = String(localDate.getHours()).padStart(2, '0');
                        const mm = String(localDate.getMinutes()).padStart(2, '0');
                        const ss = String(localDate.getSeconds()).padStart(2, '0');
                        // 若时分秒均为0，仅显示日期；否则显示完整本地时间
                        displayValue = escapeHtml(
                            (hh === '00' && mm === '00' && ss === '00')
                                ? `${y}-${m}-${d}`
                                : `${y}-${m}-${d} ${hh}:${mm}:${ss}`
                        );
                    } else {
                        displayValue = escapeHtml(str);
                    }
                }
                html += `<td>${displayValue}</td>`;
            }
            html += '</tr>';
        }
        html += '</tbody>';
        
        html += '</table>';
    }
    
    html += '</div>';
    resultContainer.innerHTML = html;
}

/**
 * 显示错误信息
 */
function showError(errorMessage) {
    const resultContainer = document.getElementById('resultContainer');
    resultContainer.innerHTML = `
        <div class="result-error">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px;">
                <i class="fas fa-exclamation-circle" style="font-size: 24px; color: #e74c3c;"></i>
                <strong style="font-size: 16px;">执行失败</strong>
            </div>
            <div style="padding: 10px; background: #f8d7da; border-radius: 4px; font-family: monospace; color: #721c24;">
                ${escapeHtml(errorMessage)}
            </div>
        </div>
    `;
}

/**
 * 加载表结构
 */
async function loadTables() {
    try {
        const response = await fetch(`/api/sql-practice/tables?sessionId=${sessionId}`);
        const data = await response.json();
        
        const structureLoading = document.getElementById('structureLoading');
        const tableList = document.getElementById('tableList');
        
        if (data.success && data.tables && data.tables.length > 0) {
            structureLoading.style.display = 'none';
            tableList.style.display = 'block';
            
            // 保存表和视图信息到全局变量
            tablesInfo = {};
            for (const table of data.tables) {
                tablesInfo[table.name] = {
                    type: table.type || 'TABLE',
                    rowCount: table.rowCount
                };
            }
            
            let html = '';
            for (const table of data.tables) {
                // 根据对象类型选择图标和颜色
                const isView = table.type === 'VIEW';
                const icon = isView ? 'fa-eye' : 'fa-table';
                const iconColor = isView ? '#f39c12' : '#667eea';
                const typeLabel = isView ? 'VIEW' : 'TABLE';
                
                html += `
                    <li class="table-item">
                        <div class="table-header">
                            <div class="table-name" onclick="toggleTable(this.parentElement)">
                                <i class="fas fa-chevron-right" style="transition: transform 0.3s;"></i>
                                <i class="fas ${icon}" style="color: ${iconColor};"></i>
                                <strong 
                                    title="${escapeHtml(table.name)}"
                                    onclick="event.stopPropagation(); viewTableData('${escapeHtml(table.name).replace(/'/g, '\\\'')}')"
                                >${escapeHtml(table.name)}</strong>
                                <span style="font-size: 11px; color: #999; white-space: nowrap;">(${table.rowCount} 行)</span>
                                ${isView ? `<span style="font-size: 10px; color: ${iconColor}; background: rgba(243, 156, 18, 0.1); padding: 2px 6px; border-radius: 3px; margin-left: 5px; white-space: nowrap;">${typeLabel}</span>` : ''}
                            </div>
                        </div>
                        <div class="table-columns">
                `;
                
                for (const col of table.columns) {
                    let constraints = [];
                    if (col.primaryKey) constraints.push('PK');
                    if (col.notNull) constraints.push('NOT NULL');
                    
                    html += `
                        <div class="column-item">
                            <i class="fas fa-columns" style="color: #999; font-size: 11px;"></i>
                            <span class="column-name">${escapeHtml(col.name)}</span>
                            <span class="column-type">${escapeHtml(col.type || 'TEXT')}</span>
                            ${constraints.length > 0 ? `<span class="column-constraint">${constraints.join(', ')}</span>` : ''}
                        </div>
                    `;
                }
                
                html += `
                        </div>
                    </li>
                `;
            }
            
            tableList.innerHTML = html;
        } else {
            // 没有表时，显示空状态
            tableList.style.display = 'none';
            structureLoading.style.display = 'block';
            structureLoading.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-database" style="font-size: 48px; color: #ddd;"></i>
                    <p>暂无表结构</p>
                    <p style="font-size: 12px; color: #999;">点击下方"导入示例数据"开始</p>
                </div>
            `;
        }
        
    } catch (error) {
        console.error('Failed to load tables:', error);
    }
}

/**
 * 切换表的展开/折叠
 */
function toggleTable(element) {
    const tableItem = element.closest('.table-item');
    tableItem.classList.toggle('expanded');
}

/**
 * 查看表数据
 */
async function viewTableData(tableName) {
    try {
        // 移除所有表名的 active 类
        document.querySelectorAll('.table-name strong').forEach(el => {
            el.classList.remove('active');
        });
        
        // 给当前点击的表名添加 active 类
        const clickedTableName = document.querySelector(`.table-name strong[title="${tableName}"]`);
        if (clickedTableName) {
            clickedTableName.classList.add('active');
        }
        
        // 切换到数据标签页并显示加载状态
        switchTab('data');
        const dataPanel = document.getElementById('dataPanel');
        dataPanel.innerHTML = `
            <div class="loading active">
                <div class="spinner"></div>
                <p style="margin-top: 10px; font-size: 14px; color: #666;">加载数据中...</p>
            </div>
        `;
        
        const response = await fetch('/api/sql-practice/table-data', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                tableName: tableName,
                sessionId: sessionId,
                limit: 100,
                offset: 0
            })
        });
        
        const result = await response.json();
        
        if (result.success && result.data) {
            // 根据对象类型选择图标
            const tableInfo = tablesInfo[tableName] || { type: 'TABLE' };
            const isView = tableInfo.type === 'VIEW';
            const icon = isView ? 'fa-eye' : 'fa-table';
            const iconColor = isView ? '#f39c12' : '#667eea';
            
            let html = `<h3 style="margin-bottom: 15px;">
                <i class="fas ${icon}" style="color: ${iconColor};"></i> 
                <span title="${escapeHtml(tableName)}" style="cursor: default;">${escapeHtml(tableName)}</span>
                (${result.data.total} 行)
                ${isView ? '<span style="font-size: 12px; color: #f39c12; background: rgba(243, 156, 18, 0.1); padding: 2px 8px; border-radius: 3px; margin-left: 8px;">VIEW</span>' : ''}
            </h3>`;
            
            if (result.data.rows.length > 0) {
                html += '<div class="data-table-container">';
                html += '<table class="result-table">';
                
                // 表头
                html += '<thead><tr>';
                for (const col of result.data.columns) {
                    html += `<th>${escapeHtml(col)}</th>`;
                }
                html += '</tr></thead>';
                
                // 数据
                html += '<tbody>';
                for (const row of result.data.rows) {
                    html += '<tr>';
                    for (const col of result.data.columns) {
                        const value = row[col];
                        let displayValue;
                        if (value === null) {
                            displayValue = '<span style="color: #999; font-style: italic;">NULL</span>';
                        } else {
                            // 日期字符串（如 "2026-03-11T07:58:05.000Z" 或 "1980-12-16T16:00:00.000Z"）只显示日期部分
                            const str = String(value);
                            const dateMatch = str.match(/^(\d{4}-\d{2}-\d{2})T[\d:.]+Z?$/);
                            displayValue = escapeHtml(dateMatch ? dateMatch[1] : str);
                        }
                        html += `<td>${displayValue}</td>`;
                    }
                    html += '</tr>';
                }
                html += '</tbody>';
                
                html += '</table>';
                html += '</div>';
            } else {
                html += '<div class="empty-state"><i class="fas fa-inbox"></i><p>表为空</p></div>';
            }
            
            dataPanel.innerHTML = html;
        } else {
            dataPanel.innerHTML = `
                <div class="result-error">
                    <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px;">
                        <i class="fas fa-exclamation-circle" style="font-size: 24px; color: #e74c3c;"></i>
                        <strong style="font-size: 16px;">加载失败</strong>
                    </div>
                    <div style="padding: 10px; background: #f8d7da; border-radius: 4px; font-family: monospace; color: #721c24;">
                        ${escapeHtml(result.error || '未知错误')}
                    </div>
                </div>
            `;
        }
        
    } catch (error) {
        console.error('Failed to view table data:', error);
        const dataPanel = document.getElementById('dataPanel');
        dataPanel.innerHTML = `
            <div class="result-error">
                <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px;">
                    <i class="fas fa-exclamation-circle" style="font-size: 24px; color: #e74c3c;"></i>
                    <strong style="font-size: 16px;">网络错误</strong>
                </div>
                <div style="padding: 10px; background: #f8d7da; border-radius: 4px; font-family: monospace; color: #721c24;">
                    ${escapeHtml(error.message)}
                </div>
            </div>
        `;
    }
}

/**
 * 导入示例数据
 */
async function loadSampleData() {
    const confirmed = await cuteToast.confirm(
        '导入示例数据将覆盖当前数据，以创建学生、课程、选课表。',
        '是否继续？'
    );
    
    if (!confirmed) {
        return;
    }
    
    try {
        const response = await fetch('/api/sql-practice/sample-data', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                sessionId: sessionId
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            cuteToast.success(data.message || '示例数据已成功导入！');
            await loadTables();
        } else {
            cuteToast.error('导入失败：' + data.error);
        }
        
    } catch (error) {
        console.error('Failed to load sample data:', error);
        cuteToast.error('网络错误：' + error.message);
    }
}

/**
 * 重置数据库
 */
async function resetDatabase() {
    const confirmed = await cuteToast.confirm(
        '所有表和数据都将被删除，此操作不可恢复！',
        '确定要清空数据库吗？'
    );
    
    if (!confirmed) {
        return;
    }
    
    try {
        const response = await fetch('/api/sql-practice/reset', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                sessionId: sessionId
            })
        });
        
        const data = await response.json();
        
        if (data.success) {
            cuteToast.success(data.message || '数据库已成功重置！');
            
            // 刷新表列表
            await loadTables();
            
            // 清空结果区域
            const resultContainer = document.getElementById('resultContainer');
            resultContainer.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-info-circle"></i>
                    <p>执行结果将在这里显示</p>
                </div>
            `;
            
            // 清空右侧数据面板
            const dataPanel = document.getElementById('dataPanel');
            dataPanel.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-mouse-pointer"></i>
                    <p>点击左侧表名查看数据</p>
                </div>
            `;
        } else {
            cuteToast.error('重置失败：' + data.error);
        }
        
    } catch (error) {
        console.error('Failed to reset database:', error);
        cuteToast.error('网络错误：' + error.message);
    }
}

/**
 * 添加到执行历史
 */
function addToHistory(sql, success, executionTime) {
    const historyItem = {
        sql: sql,
        success: success,
        executionTime: executionTime,
        timestamp: new Date().toLocaleString('zh-CN')
    };
    
    executionHistory.unshift(historyItem);
    
    // 限制历史记录数量
    if (executionHistory.length > 50) {
        executionHistory = executionHistory.slice(0, 50);
    }
    
    // 保存到 localStorage
    saveHistoryToStorage();
    
    // 更新显示
    updateHistoryDisplay();
}

/**
 * 更新历史记录显示
 */
function updateHistoryDisplay() {
    const historyList = document.getElementById('historyList');
    
    if (executionHistory.length === 0) {
        historyList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-history"></i>
                <p>暂无执行历史</p>
            </div>
        `;
        return;
    }
    
    let html = '';
    for (const item of executionHistory) {
        const statusClass = item.success ? 'success' : 'error';
        const statusBadge = item.success ? 
            '<span class="badge badge-success">成功</span>' : 
            '<span class="badge badge-error">失败</span>';
        
        html += `
            <li class="history-item ${statusClass}" onclick="loadHistoryItem(${executionHistory.indexOf(item)})">
                <div class="history-sql">${escapeHtml(item.sql)}</div>
                <div class="history-meta">
                    <span style="font-size: 10px;">${item.timestamp}</span>
                    <span>
                        ${statusBadge}
                        <span style="margin-left: 8px; color: #999;">${item.executionTime}ms</span>
                    </span>
                </div>
            </li>
        `;
    }
    
    historyList.innerHTML = html;
}

/**
 * 加载历史记录项到编辑器
 */
function loadHistoryItem(index) {
    const item = executionHistory[index];
    if (item) {
        editor.setValue(item.sql);
        editor.focus();
    }
}

/**
 * 保存历史记录到 localStorage
 */
function saveHistoryToStorage() {
    try {
        localStorage.setItem('sqlPracticeHistory', JSON.stringify(executionHistory));
    } catch (e) {
        console.error('Failed to save history:', e);
    }
}

/**
 * 从 localStorage 加载历史记录
 */
function loadHistoryFromStorage() {
    try {
        const saved = localStorage.getItem('sqlPracticeHistory');
        if (saved) {
            executionHistory = JSON.parse(saved);
            updateHistoryDisplay();
        }
    } catch (e) {
        console.error('Failed to load history:', e);
    }
}

/**
 * 清空历史记录
 */
async function clearHistory() {
    const confirmed = await cuteToast.confirm(
        '清空后将无法恢复',
        '确定要清空所有执行历史吗？'
    );
    
    if (!confirmed) {
        return;
    }
    
    executionHistory = [];
    saveHistoryToStorage();
    updateHistoryDisplay();
    cuteToast.success('历史记录已清空！');
}

/**
 * 保存脚本到本地文件
 */
function saveScript() {
    const sql = editor.getValue();
    if (!sql.trim()) {
        cuteToast.warning('编辑器内容为空，无法保存');
        return;
    }
    
    const blob = new Blob([sql], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sql_script_${Date.now()}.sql`;
    a.click();
    URL.revokeObjectURL(url);
    cuteToast.success('脚本已保存到本地！');
}

/**
 * 从本地文件加载脚本
 */
function loadScript() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.sql,.txt';
    
    input.onchange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        
        const reader = new FileReader();
        reader.onload = (event) => {
            editor.setValue(event.target.result);
        };
        reader.readAsText(file);
    };
    
    input.click();
}

/**
 * 清空编辑器
 */
async function clearEditor() {
    const confirmed = await cuteToast.confirm(
        '清空后将无法恢复',
        '确定要清空编辑器内容吗？'
    );
    
    if (!confirmed) {
        return;
    }
    
    editor.setValue('');
    localStorage.removeItem(`sqlPracticeCode_${sessionId}`);
    editor.focus();
    cuteToast.success('编辑器已清空！');
}

/**
 * HTML 转义
 */
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// 导出函数供 HTML 调用
window.init = init;
window.executeSQL = executeSQL;
window.loadTables = loadTables;
window.toggleTable = toggleTable;
window.viewTableData = viewTableData;
window.loadSampleData = loadSampleData;
window.resetDatabase = resetDatabase;
window.clearHistory = clearHistory;
window.saveScript = saveScript;
window.loadScript = loadScript;
window.clearEditor = clearEditor;
window.loadHistoryItem = loadHistoryItem;
