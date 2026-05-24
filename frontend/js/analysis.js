document.addEventListener('DOMContentLoaded', () => {
    // 检查登录状态
    const user = Storage.getUser();
    if (!user) {
        window.location.href = 'login.html';
        return;
    }

    // 渲染学生信息卡片
    renderStudentProfile(user);

    // 加载签到次数
    loadCheckinCount(user.student_id);

    // 加载所有分析数据
    loadAllAnalysis(user.student_id);
});

function renderStudentProfile(user) {
    const name      = user.name      || '-';
    const studentId = user.student_id || '-';
    const className = user.class_name || '-';

    // 头像取姓名最后一个字，或首字母
    const avatarText = name !== '-'
        ? name.slice(-1)
        : studentId.slice(0, 1).toUpperCase();

    const elAvatar  = document.getElementById('student-avatar');
    const elName    = document.getElementById('student-name');
    const elId      = document.getElementById('student-id');
    const elClass   = document.getElementById('student-class');

    if (elAvatar)  elAvatar.textContent  = avatarText;
    if (elName)    elName.textContent    = name;
    if (elId)      elId.textContent      = studentId;
    if (elClass)   elClass.textContent   = className;
}

async function loadCheckinCount(student_id) {
    try {
        const data = await API.request(`/students/${student_id}`);
        const el = document.getElementById('checkin-count');
        if (el && data.success && data.data) {
            el.textContent = data.data.checkin_count ?? 0;
        }
    } catch (_) {
        const el = document.getElementById('checkin-count');
        if (el) el.textContent = '0';
    }
}

async function loadAllAnalysis(student_id) {
    await Promise.all([
        loadHeatmap(student_id),
        loadChapterStats(student_id),
        loadHistory(student_id),
        loadLeaderboard()
    ]);
}

async function loadHeatmap(student_id) {
    try {
        const result = await API.getHeatmap(student_id);
        const content = document.getElementById('heatmapContent');
        
        if (result.success && result.data && result.data.length > 0) {
            // 先计算每个知识点的显示掌握度，然后按显示掌握度排序
            const dataWithDisplayMastery = result.data.map(item => {
                const mastery = parseFloat(item.mastery_percentage) || 0;
                const practiceCount = item.practice_count || 0;
                const displayMastery = (practiceCount === 0) ? 0 : mastery;
                return {
                    ...item,
                    mastery,
                    displayMastery
                };
            });
            
            // 按显示掌握度从高到低排序
            const sortedData = dataWithDisplayMastery.sort((a, b) => {
                return b.displayMastery - a.displayMastery; // 降序排列
            });
            
            content.innerHTML = '<div class="heatmap-grid">' + 
                sortedData.map(item => {
                    const displayMastery = item.displayMastery;
                    
                    // 根据显示掌握度设置颜色：≥80%绿色，≥60%橙色，<60%红色，0%灰色
                    const color = displayMastery >= 80 ? '#27ae60' : 
                                  displayMastery >= 60 ? '#f39c12' : 
                                  displayMastery > 0 ? '#e74c3c' : '#95a5a6';
                    
                    // 掌握度等级判断
                    let masteryLevel = '';
                    if (displayMastery === 0) {
                        masteryLevel = '未学习';
                    } else if (displayMastery >= 85) {
                        masteryLevel = '精通';
                    } else if (displayMastery >= 70) {
                        masteryLevel = '熟练';
                    } else if (displayMastery >= 50) {
                        masteryLevel = '掌握';
                    } else if (displayMastery >= 30) {
                        masteryLevel = '学习中';
                    } else {
                        masteryLevel = '待加强';
                    }
                    
                    return `
                        <div class="heatmap-square" style="background-color: ${color};" title="${item.knowledge_point}: ${displayMastery}%">
                            <div class="heatmap-square-content">
                                <div class="heatmap-square-name">${item.knowledge_point}</div>
                                <div class="heatmap-square-percentage">${displayMastery}%</div>
                                <div class="heatmap-square-level">${masteryLevel}</div>
                            </div>
                        </div>
                    `;
                }).join('') + '</div>';
        } else {
            content.innerHTML = '<p>暂无知识点掌握数据，请先开始答题练习</p>';
        }
    } catch (error) {
        console.error('加载热力地图错误:', error);
        document.getElementById('heatmapContent').innerHTML = '<p>加载失败</p>';
    }
}

async function loadChapterStats(student_id) {
    try {
        const result = await API.getChapterStats(student_id);
        const content = document.getElementById('chapterStatsContent');
        
        if (result.success && result.data && result.data.length > 0) {
            content.innerHTML = result.data.map(item => {
                const accuracy = parseFloat(item.accuracy) || 0;
                const color = accuracy >= 80 ? '#27ae60' : accuracy >= 60 ? '#f39c12' : '#e74c3c';
                
                return `
                    <div class="heatmap-item">
                        <div class="heatmap-item-title">
                            <strong>${item.chapter}</strong>
                            <div class="heatmap-bar" style="width: ${accuracy}%; background: ${color};"></div>
                        </div>
                        <div>
                            <span style="color: ${color}; font-weight: bold;">${accuracy}%</span>
                            <br>
                            <small>${item.correct}/${item.total}</small>
                        </div>
                    </div>
                `;
            }).join('');
        } else {
            content.innerHTML = '<p>暂无数据</p>';
        }
    } catch (error) {
        console.error('加载章节统计错误:', error);
        document.getElementById('chapterStatsContent').innerHTML = '<p>加载失败</p>';
    }
}

// 缓存历史记录数据，供筛选复用
let _historyData = [];
// 当前筛选状态：'incorrect'（默认）| 'correct' | 'all'
let _historyFilter = 'incorrect';

async function loadHistory(student_id) {
    try {
        const result = await API.getHistory(student_id);
        const content = document.getElementById('historyContent');

        if (result.success && result.data && result.data.length > 0) {
            _historyData = result.data;
            // 渲染筛选栏 + 默认显示错误
            content.innerHTML = `
                <div class="history-filter-bar">
                    <button class="history-filter-btn active" id="hfBtn-incorrect" onclick="filterHistory('incorrect')">
                        <i class="fas fa-times-circle"></i> 错误
                    </button>
                    <button class="history-filter-btn" id="hfBtn-correct" onclick="filterHistory('correct')">
                        <i class="fas fa-check-circle"></i> 正确
                    </button>
                    <button class="history-filter-btn" id="hfBtn-all" onclick="filterHistory('all')">
                        <i class="fas fa-list"></i> 全部
                    </button>
                    <span class="history-filter-count" id="historyFilterCount"></span>
                </div>
                <div id="historyList"></div>
            `;
            _historyFilter = 'incorrect';
            renderHistoryList();
        } else {
            content.innerHTML = '<p>暂无答题记录</p>';
        }
    } catch (error) {
        console.error('加载历史记录错误:', error);
        document.getElementById('historyContent').innerHTML = '<p>加载失败</p>';
    }
}

function filterHistory(filter) {
    _historyFilter = filter;
    // 更新按钮激活状态
    ['incorrect', 'correct', 'all'].forEach(f => {
        const btn = document.getElementById('hfBtn-' + f);
        if (btn) btn.classList.toggle('active', f === filter);
    });
    renderHistoryList();
}

function renderHistoryList() {
    const listEl = document.getElementById('historyList');
    const countEl = document.getElementById('historyFilterCount');
    if (!listEl) return;

    const filtered = _historyFilter === 'all'
        ? _historyData
        : _historyData.filter(item =>
            _historyFilter === 'correct' ? item.is_correct : !item.is_correct
          );

    if (countEl) {
        const label = _historyFilter === 'all' ? '全部' : _historyFilter === 'correct' ? '正确' : '错误';
        countEl.textContent = `共 ${filtered.length} 条${label}记录`;
    }

    if (filtered.length === 0) {
        const emptyMsg = _historyFilter === 'correct' ? '暂无正确记录' : _historyFilter === 'incorrect' ? '暂无错误记录' : '暂无答题记录';
        listEl.innerHTML = `<p style="color:#888;text-align:center;padding:20px 0;">${emptyMsg}</p>`;
        return;
    }

    listEl.innerHTML = filtered.map(item => {
        const statusClass = item.is_correct ? 'correct' : 'incorrect';
        const statusText = item.is_correct ? '✓ 正确' : '✗ 错误';
        const startTime = new Date(item.start_time).toLocaleString('zh-CN');
        const endTime = item.end_time ? new Date(item.end_time).toLocaleString('zh-CN') : '-';

        return `
            <div class="history-item ${statusClass}">
                <div style="display: flex; justify-content: space-between; margin-bottom: 10px;">
                    <strong>${item.title || '题目 ' + item.question_id}</strong>
                    <span style="color: ${item.is_correct ? '#27ae60' : '#e74c3c'}">${statusText}</span>
                </div>
                <div style="margin-bottom: 5px;">
                    <small>章节: ${item.chapter || '未知'} | 知识点: ${item.knowledge_point || '未知'}</small>
                </div>
                <div style="margin-bottom: 5px;">
                    <strong>SQL语句：</strong>
                    <pre style="background: #f8f9fa; padding: 10px; border-radius: 5px; overflow-x: auto; font-size: 12px;">${item.sql_statement}</pre>
                </div>
                ${item.error_analysis ? `
                    <div style="color: #e74c3c; margin-top: 5px;">
                        <strong>错误分析：</strong>${item.error_analysis}
                    </div>
                ` : ''}
                <div style="margin-top: 5px; font-size: 12px; color: #888;">
                    开始时间: ${startTime} | 结束时间: ${endTime}
                </div>
            </div>
        `;
    }).join('');
}

let leaderboardUpdateTimer = null;

async function loadLeaderboard() {
    try {
        const user = Storage.getUser();
        const result = await API.getLeaderboard();
        const content = document.getElementById('leaderboardContent');
        
        if (result.success && result.data && result.data.length > 0) {
            // 显示更新倒计时
            const updateInfo = result.nextUpdateIn 
                ? `<div style="text-align: center; color: #888; font-size: 12px; margin-bottom: 10px;">
                     距离下次更新: <span id="updateCountdown">${result.nextUpdateIn}</span> 秒
                   </div>`
                : '';

            // 显示统计起始时间
            const startTimeInfo = result.leaderboard_start_time
                ? `<div style="text-align:center;color:#aaa;font-size:11px;margin-bottom:8px;">
                     当前统计 <strong style="color:#888">${result.leaderboard_start_time}</strong> 之后的答题记录
                   </div>`
                : '';
            
            const table = `
                ${updateInfo}
                ${startTimeInfo}
                <table class="leaderboard-table">
                    <thead>
                        <tr>
                            <th>排名</th>
                            <th>姓名</th>
                            <th>综合得分</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${result.data.map(item => {
                            // 判断是否是当前用户
                            const isCurrentUser = user && item.student_id === user.student_id;
                            const rowClass = isCurrentUser ? 'current-user-row' : '';
                            const nameStyle = isCurrentUser ? 'font-weight: bold; color: #3498db;' : '';
                            
                            return `
                                <tr class="${rowClass}">
                                    <td>${item.rank}</td>
                                    <td style="${nameStyle}">${item.name || item.student_id}</td>
                                    <td style="font-weight: bold; color: #27ae60;">
                                        ${item.comprehensiveScore.toFixed(2)}
                                    </td>
                                </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            `;
            content.innerHTML = table;
            
            // 启动倒计时
            if (result.nextUpdateIn) {
                startCountdown(result.nextUpdateIn);
            }
        } else {
            content.innerHTML = '<p>暂无排行榜数据</p>';
        }
    } catch (error) {
        console.error('加载排行榜错误:', error);
        document.getElementById('leaderboardContent').innerHTML = '<p>加载失败</p>';
    }
}

function startCountdown(seconds) {
    // 清除之前的计时器
    if (leaderboardUpdateTimer) {
        clearInterval(leaderboardUpdateTimer);
    }
    
    let remaining = seconds;
    const countdownElement = document.getElementById('updateCountdown');
    
    if (!countdownElement) return;
    
    leaderboardUpdateTimer = setInterval(() => {
        remaining--;
        if (countdownElement) {
            countdownElement.textContent = remaining;
        }
        
        if (remaining <= 0) {
            clearInterval(leaderboardUpdateTimer);
            // 自动刷新排行榜
            loadLeaderboard();
        }
    }, 1000);
}

function logout() {
    if (confirm('确定要退出登录吗？')) {
        Storage.clearUser();
        window.location.href = 'login.html';
    }
}
