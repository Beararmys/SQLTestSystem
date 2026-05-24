// SQL表格解析工具

/**
 * 解析CREATE TABLE语句，提取表结构
 */
function parseTableSchema(sql) {
    if (!sql) return null;
    
    try {
        // 提取表名
        const tableMatch = sql.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)/i);
        if (!tableMatch) return null;
        
        const tableName = tableMatch[1];
        
        // 提取列定义
        const columnMatch = sql.match(/\(([^)]+)\)/s);
        if (!columnMatch) return null;
        
        const columnsDef = columnMatch[1];
        const columns = [];
        
        // 分割列定义（处理括号内的内容）
        const columnParts = columnsDef.split(',').map(s => s.trim());
        
        columnParts.forEach(part => {
            if (part && !part.match(/^(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT)/i)) {
                // 移除可能的约束定义
                const cleanPart = part.replace(/\s+(PRIMARY|FOREIGN|UNIQUE|CHECK|CONSTRAINT|NOT\s+NULL|NULL|DEFAULT|AUTO_INCREMENT).*$/i, '');
                const colMatch = cleanPart.match(/^(\w+)\s+(.+?)$/i);
                if (colMatch) {
                    const colName = colMatch[1];
                    let colType = colMatch[2].trim();
                    // 清理类型定义，移除可能的约束
                    colType = colType.split(/\s+/)[0]; // 只取第一个词（类型名）
                    columns.push({
                        name: colName,
                        type: colType
                    });
                }
            }
        });
        
        return {
            tableName: tableName,
            columns: columns
        };
    } catch (e) {
        console.error('解析表结构错误:', e);
        return null;
    }
}

/**
 * 解析INSERT语句，提取数据
 */
function parseReferenceData(sql) {
    if (!sql) return [];
    
    try {
        const rows = [];
        // 支持多个INSERT语句
        const insertStatements = sql.split(';').filter(s => s.trim().match(/^INSERT/i));
        
        insertStatements.forEach(statement => {
            // 提取VALUES部分
            const valuesMatch = statement.match(/VALUES\s+(.+)$/is);
            if (!valuesMatch) return;
            
            const valuesStr = valuesMatch[1].trim();
            
            // 解析值列表 (1, '张三', 20) 或 (1, '张三', 20), (2, '李四', 21)
            const rowMatches = valuesStr.match(/\(([^)]+)\)/g);
            if (!rowMatches) return;
            
            rowMatches.forEach(rowMatch => {
                const valuesStr = rowMatch.replace(/^\(|\)$/g, '');
                // 分割值，处理引号内的逗号
                const values = [];
                let current = '';
                let inQuotes = false;
                let quoteChar = null;
                
                for (let i = 0; i < valuesStr.length; i++) {
                    const char = valuesStr[i];
                    const prevChar = i > 0 ? valuesStr[i-1] : '';
                    
                    if ((char === '"' || char === "'") && prevChar !== '\\') {
                        if (!inQuotes) {
                            inQuotes = true;
                            quoteChar = char;
                            current += char;
                        } else if (char === quoteChar) {
                            inQuotes = false;
                            quoteChar = null;
                            current += char;
                        } else {
                            current += char;
                        }
                    } else if (char === ',' && !inQuotes) {
                        values.push(current.trim());
                        current = '';
                    } else {
                        current += char;
                    }
                }
                if (current.trim()) {
                    values.push(current.trim());
                }
                
                // 清理值（移除引号）
                const cleanedValues = values.map(v => {
                    v = v.trim();
                    // 处理单引号（SQL标准）
                    if (v.startsWith("'") && v.endsWith("'") && v.length > 1) {
                        // 移除首尾引号，并将两个连续的单引号替换为一个
                        return v.slice(1, -1).replace(/''/g, "'");
                    }
                    // 处理双引号
                    if (v.startsWith('"') && v.endsWith('"') && v.length > 1) {
                        return v.slice(1, -1).replace(/""/g, '"');
                    }
                    return v;
                });
                
                if (cleanedValues.length > 0) {
                    rows.push(cleanedValues);
                }
            });
        });
        
        return rows;
    } catch (e) {
        console.error('解析参考数据错误:', e);
        return [];
    }
}

/**
 * 渲染表结构为表格
 */
function renderTableSchema(schema, container) {
    if (!schema || !schema.columns || schema.columns.length === 0) {
        container.innerHTML = '<p style="color: #888;">无法解析表结构</p>';
        return;
    }
    
    let html = `<div class="table-info">
        <strong>表名：</strong><span>${schema.tableName}</span>
    </div>`;
    
    html += '<table class="data-table">';
    html += '<thead><tr><th>列名</th><th>数据类型</th></tr></thead>';
    html += '<tbody>';
    
    schema.columns.forEach(col => {
        html += `<tr><td><strong>${col.name}</strong></td><td>${col.type}</td></tr>`;
    });
    
    html += '</tbody></table>';
    container.innerHTML = html;
}

/**
 * 渲染参考数据为表格
 */
function renderReferenceData(data, schema, container) {
    if (!data || data.length === 0) {
        container.innerHTML = '<p style="color: #888;">暂无参考数据</p>';
        return;
    }
    
    if (!schema || !schema.columns) {
        // 如果没有表结构，根据第一行数据推断列名
        const columnCount = data[0] ? data[0].length : 0;
        const inferredColumns = Array.from({ length: columnCount }, (_, i) => `列${i + 1}`);
        
        let html = '<table class="data-table">';
        html += '<thead><tr>';
        inferredColumns.forEach(col => {
            html += `<th>${col}</th>`;
        });
        html += '</tr></thead><tbody>';
        
        data.forEach(row => {
            html += '<tr>';
            row.forEach(cell => {
                html += `<td>${escapeHtml(cell)}</td>`;
            });
            html += '</tr>';
        });
        
        html += '</tbody></table>';
        container.innerHTML = html;
        return;
    }
    
    // 使用表结构的列名
    let html = '<table class="data-table">';
    html += '<thead><tr>';
    schema.columns.forEach(col => {
        html += `<th>${col.name}</th>`;
    });
    html += '</tr></thead><tbody>';
    
    data.forEach(row => {
        html += '<tr>';
        schema.columns.forEach((col, index) => {
            const value = row[index] !== undefined ? row[index] : '';
            html += `<td>${escapeHtml(value)}</td>`;
        });
        html += '</tr>';
    });
    
    html += '</tbody></table>';
    container.innerHTML = html;
}

/**
 * HTML转义
 */
function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

/**
 * 解析并渲染表结构和参考数据
 */
function renderTableInfo(tableSchemaSql, referenceDataSql, schemaContainer, dataContainer) {
    // 解析表结构
    const schema = parseTableSchema(tableSchemaSql);
    
    // 渲染表结构
    if (schema) {
        renderTableSchema(schema, schemaContainer);
    } else {
        schemaContainer.innerHTML = `<pre>${escapeHtml(tableSchemaSql)}</pre>`;
    }
    
    // 解析参考数据
    const data = parseReferenceData(referenceDataSql);
    
    // 渲染参考数据
    if (data.length > 0) {
        renderReferenceData(data, schema, dataContainer);
    } else {
        dataContainer.innerHTML = `<pre>${escapeHtml(referenceDataSql)}</pre>`;
    }
}

