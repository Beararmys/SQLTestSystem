/**
 * fixed-practice.js — 课堂固定练习路由
 * 教师端：创建/编辑/发布/关闭场次、查看统计
 * 学生端：获取当前激活场次、提交作答
 * SSE  ：学生实时感知场次状态变化
 */
const express = require('express');
const router = express.Router();
const db = require('../models/database');

// ── SSE 连接池 ────────────────────────────────────────────
let sseClients = [];

function broadcast(data) {
    const payload = `data: ${JSON.stringify(data)}\n\n`;
    sseClients = sseClients.filter(c => {
        try { c.res.write(payload); return true; }
        catch (_) { return false; }
    });
}

// ── 工具函数 ─────────────────────────────────────────────
function dbRun(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.run(sql, params, function (err) {
            if (err) reject(err); else resolve(this);
        })
    );
}
function dbGet(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.get(sql, params, (err, row) => {
            if (err) reject(err); else resolve(row);
        })
    );
}
function dbAll(sql, params = []) {
    return new Promise((resolve, reject) =>
        db.all(sql, params, (err, rows) => {
            if (err) reject(err); else resolve(rows);
        })
    );
}

// ══════════════════════════════════════════════════════════
// 学生端 SSE — 实时监听场次状态变化
// ══════════════════════════════════════════════════════════
router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const client = { id: Date.now(), res };
    sseClients.push(client);

    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

    const heartbeat = setInterval(() => {
        try { res.write(`data: ${JSON.stringify({ type: 'heartbeat' })}\n\n`); }
        catch (_) { clearInterval(heartbeat); }
    }, 30000);

    req.on('close', () => {
        clearInterval(heartbeat);
        sseClients = sseClients.filter(c => c.id !== client.id);
    });
});

// ══════════════════════════════════════════════════════════
// 学生端 — 获取当前激活场次（兼容旧版，返回第一个 active+enabled）
// ══════════════════════════════════════════════════════════
router.get('/active', async (req, res) => {
    try {
        const session = await dbGet(
            `SELECT * FROM fixed_practice_sessions
             WHERE status='active' AND (is_enabled IS NULL OR is_enabled=1)
             ORDER BY updated_at DESC LIMIT 1`
        );
        if (!session) return res.json({ success: true, session: null });

        const questions = await dbAll(
            `SELECT * FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`,
            [session.id]
        );
        questions.forEach(q => {
            if (q.options) try { q.options = JSON.parse(q.options); } catch (_) {}
        });
        res.json({ success: true, session: { ...session, questions } });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 学生端 — 获取所有开放（active+enabled）场次列表
// ══════════════════════════════════════════════════════════
router.get('/open-sessions', async (req, res) => {
    try {
        const sessions = await dbAll(
            `SELECT s.*,
                (SELECT COUNT(*) FROM fixed_practice_questions WHERE session_id=s.id) AS question_count
             FROM fixed_practice_sessions s
             WHERE s.status='active' AND (s.is_enabled IS NULL OR s.is_enabled=1)
             ORDER BY s.updated_at DESC`
        );
        res.json({ success: true, sessions });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 学生端 — 按场次ID获取场次详情（含题目，不含正确答案）
// ══════════════════════════════════════════════════════════
router.get('/session-detail/:sessionId', async (req, res) => {
    const { sessionId } = req.params;
    try {
        const session = await dbGet(
            `SELECT * FROM fixed_practice_sessions WHERE id=?`, [sessionId]
        );
        if (!session) return res.status(404).json({ success: false, error: '场次不存在' });

        const questions = await dbAll(
            `SELECT id, session_id, sort_order, question_type, question_text, options, max_score, required
             FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`,
            [sessionId]
        );
        questions.forEach(q => {
            if (q.options) try { q.options = JSON.parse(q.options); } catch (_) {}
        });
        res.json({ success: true, session: { ...session, questions } });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 学生端 — 提交作答（支持部分提交，逐题保存）
// ══════════════════════════════════════════════════════════
router.post('/answer', async (req, res) => {
    const { session_id, question_id, student_id, answer_text, answer_options, rating_value } = req.body;
    if (!session_id || !question_id || !student_id) {
        return res.status(400).json({ success: false, error: '缺少必要参数' });
    }
    try {
        await dbRun(
            `INSERT INTO fixed_practice_answers (session_id, question_id, student_id, answer_text, answer_options, rating_value)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(session_id, question_id, student_id)
             DO UPDATE SET answer_text=excluded.answer_text,
                           answer_options=excluded.answer_options,
                           rating_value=excluded.rating_value,
                           submitted_at=datetime('now','localtime')`,
            [
                session_id, question_id, student_id,
                answer_text || null,
                answer_options ? JSON.stringify(answer_options) : null,
                rating_value != null ? rating_value : null
            ]
        );
        // 通知教师端统计刷新
        broadcast({ type: 'answer_updated', session_id, question_id, student_id });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 学生端 — 全部提交（点击"提交答案"按钮后调用，写入 submissions 表）
router.post('/submit-all', async (req, res) => {
    const { session_id, student_id } = req.body;
    if (!session_id || !student_id) {
        return res.status(400).json({ success: false, error: '缺少必要参数' });
    }
    try {
        await dbRun(
            `INSERT INTO fixed_practice_submissions (session_id, student_id)
             VALUES (?, ?)
             ON CONFLICT(session_id, student_id) DO UPDATE SET submitted_at=datetime('now','localtime')`,
            [session_id, student_id]
        );
        broadcast({ type: 'answer_updated', session_id, student_id });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 学生端 — 查询本人在某场次的已有答案（页面刷新恢复）
router.get('/my-answers/:sessionId', async (req, res) => {
    const { student_id } = req.query;
    const { sessionId } = req.params;
    if (!student_id) return res.status(400).json({ success: false, error: '缺少student_id' });
    try {
        const answers = await dbAll(
            `SELECT * FROM fixed_practice_answers WHERE session_id=? AND student_id=?`,
            [sessionId, student_id]
        );
        answers.forEach(a => {
            if (a.answer_options) {
                try { a.answer_options = JSON.parse(a.answer_options); } catch (_) {}
            }
        });

        // 检查学生是否已经提交了本次练习（点击了提交按钮）
        const submission = await dbGet(
            `SELECT * FROM fixed_practice_submissions WHERE session_id=? AND student_id=?`,
            [sessionId, student_id]
        );
        const submitted = !!submission;

        res.json({ success: true, answers, submitted });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 教师端 — 场次 CRUD
// ══════════════════════════════════════════════════════════

// 获取所有场次列表
router.get('/sessions', async (req, res) => {
    try {
        const sessions = await dbAll(
            `SELECT s.*, 
                (SELECT COUNT(*) FROM fixed_practice_questions WHERE session_id=s.id) AS question_count,
                (SELECT COUNT(DISTINCT student_id) FROM fixed_practice_answers WHERE session_id=s.id) AS responded_count
             FROM fixed_practice_sessions s
             ORDER BY s.created_at DESC`
        );
        res.json({ success: true, sessions });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 获取单个场次详情（含题目）
router.get('/sessions/:id', async (req, res) => {
    try {
        const session = await dbGet(
            `SELECT * FROM fixed_practice_sessions WHERE id=?`, [req.params.id]
        );
        if (!session) return res.status(404).json({ success: false, error: '场次不存在' });

        const questions = await dbAll(
            `SELECT * FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`,
            [session.id]
        );
        questions.forEach(q => {
            if (q.options) try { q.options = JSON.parse(q.options); } catch (_) {}
        });
        res.json({ success: true, session: { ...session, questions } });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 创建场次
router.post('/sessions', async (req, res) => {
    const { title, description, questions } = req.body;
    if (!title) return res.status(400).json({ success: false, error: '标题不能为空' });
    try {
        const result = await dbRun(
            `INSERT INTO fixed_practice_sessions (title, description, status, is_enabled) VALUES (?, ?, 'draft', 1)`,
            [title, description || '']
        );
        const sessionId = result.lastID;

        if (questions && questions.length > 0) {
            for (let i = 0; i < questions.length; i++) {
                const q = questions[i];
                const correctAnswer = q.correct_answer != null
                    ? (Array.isArray(q.correct_answer) ? JSON.stringify(q.correct_answer) : JSON.stringify([q.correct_answer]))
                    : null;
                await dbRun(
                    `INSERT INTO fixed_practice_questions (session_id, sort_order, question_type, question_text, options, max_score, required, correct_answer)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        sessionId, i,
                        q.question_type || 'text',
                        q.question_text,
                        q.options ? JSON.stringify(q.options) : null,
                        q.max_score || 0,
                        q.required != null ? q.required : 1,
                        correctAnswer
                    ]
                );
            }
        }
        res.json({ success: true, sessionId });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 更新场次基本信息和题目
router.put('/sessions/:id', async (req, res) => {
    const { title, description, questions } = req.body;
    const { id } = req.params;
    try {
        const session = await dbGet(`SELECT * FROM fixed_practice_sessions WHERE id=?`, [id]);
        if (!session) return res.status(404).json({ success: false, error: '场次不存在' });
        if (session.status === 'active') {
            return res.status(400).json({ success: false, error: '场次进行中，不可编辑' });
        }

        await dbRun(
            `UPDATE fixed_practice_sessions SET title=?, description=?, updated_at=datetime('now','localtime') WHERE id=?`,
            [title || session.title, description != null ? description : session.description, id]
        );

        if (questions) {
            await dbRun(`DELETE FROM fixed_practice_questions WHERE session_id=?`, [id]);
            for (let i = 0; i < questions.length; i++) {
                const q = questions[i];
                const correctAnswer = q.correct_answer != null
                    ? (Array.isArray(q.correct_answer) ? JSON.stringify(q.correct_answer) : JSON.stringify([q.correct_answer]))
                    : null;
                await dbRun(
                    `INSERT INTO fixed_practice_questions (session_id, sort_order, question_type, question_text, options, max_score, required, correct_answer)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        id, i,
                        q.question_type || 'text',
                        q.question_text,
                        q.options ? JSON.stringify(q.options) : null,
                        q.max_score || 0,
                        q.required != null ? q.required : 1,
                        correctAnswer
                    ]
                );
            }
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 更改场次状态（draft→active / active→closed）——不再自动关闭其他场次
router.put('/sessions/:id/status', async (req, res) => {
    const { status } = req.body;
    const { id } = req.params;
    const allowed = ['draft', 'active', 'closed'];
    if (!allowed.includes(status)) {
        return res.status(400).json({ success: false, error: '无效的状态值' });
    }
    try {
        await dbRun(
            `UPDATE fixed_practice_sessions SET status=?, updated_at=datetime('now','localtime') WHERE id=?`,
            [status, id]
        );
        const session = await dbGet(`SELECT * FROM fixed_practice_sessions WHERE id=?`, [id]);
        broadcast({ type: 'session_status', session });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 教师端 — 场次启用/禁用（控制学生端可见性）
// ══════════════════════════════════════════════════════════
router.put('/sessions/:id/toggle-enabled', async (req, res) => {
    const { id } = req.params;
    const { is_enabled } = req.body; // 1 or 0
    try {
        await dbRun(
            `UPDATE fixed_practice_sessions SET is_enabled=?, updated_at=datetime('now','localtime') WHERE id=?`,
            [is_enabled ? 1 : 0, id]
        );
        const session = await dbGet(`SELECT * FROM fixed_practice_sessions WHERE id=?`, [id]);
        broadcast({ type: 'session_enabled_changed', session });
        res.json({ success: true, is_enabled: is_enabled ? 1 : 0 });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 教师端 — 自动批改单个场次（选择题）
// ══════════════════════════════════════════════════════════
router.post('/sessions/:id/auto-grade', async (req, res) => {
    const { id } = req.params;
    try {
        // 取所有选择题及其正确答案
        const questions = await dbAll(
            `SELECT * FROM fixed_practice_questions WHERE session_id=? AND question_type IN ('single_choice','multiple_choice') AND correct_answer IS NOT NULL`,
            [id]
        );
        if (questions.length === 0) {
            return res.json({ success: true, graded: 0, message: '无可自动批改的选择题' });
        }

        // 取所有学生的答案
        const allAnswers = await dbAll(
            `SELECT * FROM fixed_practice_answers WHERE session_id=?`, [id]
        );

        let gradedCount = 0;
        for (const q of questions) {
            const maxScore = q.max_score || 0;
            let correctArr;
            try { correctArr = JSON.parse(q.correct_answer); } catch (_) { correctArr = [q.correct_answer]; }
            if (!Array.isArray(correctArr)) correctArr = [correctArr];
            const correctSet = new Set(correctArr.map(String));

            const qAnswers = allAnswers.filter(a => a.question_id === q.id);
            for (const a of qAnswers) {
                let studentArr;
                try { studentArr = JSON.parse(a.answer_options); } catch (_) { studentArr = []; }
                if (!Array.isArray(studentArr)) studentArr = studentArr ? [studentArr] : [];
                const studentSet = new Set(studentArr.map(String));

                // 完全正确才得分
                const isCorrect = correctSet.size === studentSet.size &&
                    [...correctSet].every(v => studentSet.has(v));
                const score = isCorrect ? maxScore : 0;

                await dbRun(
                    `INSERT INTO fixed_practice_gradings (session_id, question_id, student_id, score, graded_by)
                     VALUES (?, ?, ?, ?, 'auto')
                     ON CONFLICT(session_id, question_id, student_id)
                     DO UPDATE SET score=excluded.score, graded_by='auto', graded_at=datetime('now','localtime')`,
                    [id, q.id, a.student_id, score]
                );
                gradedCount++;
            }
        }
        res.json({ success: true, graded: gradedCount });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 教师端 — 手动批改单条答案（设置分数+评语）
// ══════════════════════════════════════════════════════════
router.put('/sessions/:id/grade', async (req, res) => {
    const { id } = req.params;
    const { question_id, student_id, score, comment } = req.body;
    if (!question_id || !student_id) {
        return res.status(400).json({ success: false, error: '缺少参数' });
    }
    try {
        await dbRun(
            `INSERT INTO fixed_practice_gradings (session_id, question_id, student_id, score, comment, graded_by)
             VALUES (?, ?, ?, ?, ?, 'teacher')
             ON CONFLICT(session_id, question_id, student_id)
             DO UPDATE SET score=excluded.score, comment=excluded.comment,
                           graded_by='teacher', graded_at=datetime('now','localtime')`,
            [id, question_id, student_id, score != null ? score : null, comment || null]
        );
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 教师端 — 获取场次批改汇总（含每个学生每道题得分）
// ══════════════════════════════════════════════════════════
router.get('/sessions/:id/gradings', async (req, res) => {
    const { id } = req.params;
    try {
        const questions = await dbAll(
            `SELECT * FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`, [id]
        );
        questions.forEach(q => {
            if (q.options) try { q.options = JSON.parse(q.options); } catch (_) {}
        });

        const gradings = await dbAll(
            `SELECT g.*, s.name, s.class_name
             FROM fixed_practice_gradings g
             JOIN students s ON g.student_id = s.student_id
             WHERE g.session_id=?
             ORDER BY s.student_id, g.question_id`,
            [id]
        );

        // 按学生分组
        const studentMap = {};
        gradings.forEach(g => {
            if (!studentMap[g.student_id]) {
                studentMap[g.student_id] = {
                    student_id: g.student_id,
                    name: g.name,
                    class_name: g.class_name,
                    total_score: 0,
                    scores: {}
                };
            }
            studentMap[g.student_id].scores[g.question_id] = {
                score: g.score,
                comment: g.comment,
                graded_by: g.graded_by
            };
            if (g.score != null) {
                studentMap[g.student_id].total_score += g.score;
            }
        });

        res.json({
            success: true,
            questions,
            students: Object.values(studentMap)
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 学生端 — 查看自己在某场次的批改结果
// ══════════════════════════════════════════════════════════
router.get('/my-grading/:sessionId', async (req, res) => {
    const { sessionId } = req.params;
    const { student_id } = req.query;
    if (!student_id) return res.status(400).json({ success: false, error: '缺少student_id' });
    try {
        const session = await dbGet(`SELECT * FROM fixed_practice_sessions WHERE id=?`, [sessionId]);
        if (!session) return res.status(404).json({ success: false, error: '场次不存在' });

        const questions = await dbAll(
            `SELECT id, sort_order, question_type, question_text, options, max_score, correct_answer
             FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`,
            [sessionId]
        );
        questions.forEach(q => {
            if (q.options) try { q.options = JSON.parse(q.options); } catch (_) {}
            // 仅返回正确答案（用于学生查看批改详情）
            if (q.correct_answer) try { q.correct_answer = JSON.parse(q.correct_answer); } catch (_) {}
        });

        const myAnswers = await dbAll(
            `SELECT * FROM fixed_practice_answers WHERE session_id=? AND student_id=?`,
            [sessionId, student_id]
        );
        myAnswers.forEach(a => {
            if (a.answer_options) try { a.answer_options = JSON.parse(a.answer_options); } catch (_) {}
        });

        const myGradings = await dbAll(
            `SELECT * FROM fixed_practice_gradings WHERE session_id=? AND student_id=?`,
            [sessionId, student_id]
        );

        const totalMaxScore = questions.reduce((s, q) => s + (q.max_score || 0), 0);
        const totalScore = myGradings.reduce((s, g) => s + (g.score || 0), 0);
        const gradedCount = myGradings.filter(g => g.score != null).length;

        res.json({
            success: true,
            session,
            questions,
            answers: myAnswers,
            gradings: myGradings,
            summary: { totalScore, totalMaxScore, gradedCount, totalQuestions: questions.length }
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 删除场次（级联删除题目和作答）
router.delete('/sessions/:id', async (req, res) => {
    try {
        await dbRun(`DELETE FROM fixed_practice_answers WHERE session_id=?`, [req.params.id]);
        await dbRun(`DELETE FROM fixed_practice_questions WHERE session_id=?`, [req.params.id]);
        await dbRun(`DELETE FROM fixed_practice_sessions WHERE id=?`, [req.params.id]);
        broadcast({ type: 'session_deleted', sessionId: parseInt(req.params.id) });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// ══════════════════════════════════════════════════════════
// 教师端 — 统计查看
// ══════════════════════════════════════════════════════════

// 总体作答情况（每道题的汇总统计）
router.get('/sessions/:id/stats', async (req, res) => {
    const { id } = req.params;
    try {
        const session = await dbGet(`SELECT * FROM fixed_practice_sessions WHERE id=?`, [id]);
        if (!session) return res.status(404).json({ success: false, error: '场次不存在' });

        const questions = await dbAll(
            `SELECT * FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`, [id]
        );

        // 已作答学生数
        const respondedStudents = await dbAll(
            `SELECT DISTINCT a.student_id, s.name, s.class_name
             FROM fixed_practice_answers a
             JOIN students s ON a.student_id = s.student_id
             WHERE a.session_id=?`,
            [id]
        );

        const questionStats = [];
        for (const q of questions) {
            const answers = await dbAll(
                `SELECT a.*, s.name, s.class_name FROM fixed_practice_answers a
                 JOIN students s ON a.student_id = s.student_id
                 WHERE a.session_id=? AND a.question_id=?`,
                [id, q.id]
            );

            let stat = {
                question_id: q.id,
                question_text: q.question_text,
                question_type: q.question_type,
                options: q.options ? JSON.parse(q.options) : null,
                total_answers: answers.length,
                details: []
            };

            if (q.question_type === 'single_choice' || q.question_type === 'multiple_choice') {
                // 统计各选项选择人数
                const optionCount = {};
                const opts = q.options ? JSON.parse(q.options) : [];
                opts.forEach(o => { optionCount[o] = 0; });
                answers.forEach(a => {
                    try {
                        const selected = a.answer_options ? JSON.parse(a.answer_options) : [];
                        (Array.isArray(selected) ? selected : [selected]).forEach(s => {
                            if (optionCount[s] != null) optionCount[s]++;
                            else optionCount[s] = 1;
                        });
                    } catch (_) {}
                });
                stat.option_counts = optionCount;
            } else if (q.question_type === 'rating') {
                const vals = answers.map(a => a.rating_value).filter(v => v != null);
                stat.avg_rating = vals.length ? (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2) : null;
                stat.rating_distribution = {};
                vals.forEach(v => { stat.rating_distribution[v] = (stat.rating_distribution[v] || 0) + 1; });
            }

            stat.details = answers.map(a => ({
                student_id: a.student_id,
                name: a.name,
                class_name: a.class_name,
                answer_text: a.answer_text,
                answer_options: a.answer_options ? (() => { try { return JSON.parse(a.answer_options); } catch (_) { return a.answer_options; } })() : null,
                rating_value: a.rating_value,
                submitted_at: a.submitted_at
            }));

            questionStats.push(stat);
        }

        res.json({
            success: true,
            session,
            responded_students: respondedStudents,
            question_stats: questionStats
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 每个学生的完整作答情况
router.get('/sessions/:id/student-answers', async (req, res) => {
    const { id } = req.params;
    try {
        const questions = await dbAll(
            `SELECT * FROM fixed_practice_questions WHERE session_id=? ORDER BY sort_order`, [id]
        );

        const allStudentAnswers = await dbAll(
            `SELECT a.*, s.name, s.class_name
             FROM fixed_practice_answers a
             JOIN students s ON a.student_id = s.student_id
             WHERE a.session_id=?
             ORDER BY s.student_id, a.question_id`,
            [id]
        );

        // 按学生分组
        const studentMap = {};
        allStudentAnswers.forEach(a => {
            if (!studentMap[a.student_id]) {
                studentMap[a.student_id] = {
                    student_id: a.student_id,
                    name: a.name,
                    class_name: a.class_name,
                    answers: {}
                };
            }
            let ans = {
                answer_text: a.answer_text,
                rating_value: a.rating_value,
                submitted_at: a.submitted_at
            };
            try { ans.answer_options = a.answer_options ? JSON.parse(a.answer_options) : null; }
            catch (_) { ans.answer_options = a.answer_options; }
            studentMap[a.student_id].answers[a.question_id] = ans;
        });

        res.json({
            success: true,
            questions: questions.map(q => ({
                ...q,
                options: q.options ? (() => { try { return JSON.parse(q.options); } catch (_) { return q.options; } })() : null
            })),
            students: Object.values(studentMap)
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

// 未作答学生名单（以"点击提交"为准）
router.get('/sessions/:id/unanswered-students', async (req, res) => {
    const { id } = req.params;
    try {
        // 已提交学生（必须点过"提交答案"按钮才算）
        const submitted = await dbAll(
            `SELECT student_id FROM fixed_practice_submissions WHERE session_id=?`, [id]
        );
        const submittedSet = new Set(submitted.map(r => r.student_id));

        // 全量学生
        const allStudents = await dbAll(
            `SELECT student_id, name, class_name FROM students ORDER BY class_name, student_id`
        );

        const unanswered = allStudents.filter(s => !submittedSet.has(s.student_id));

        res.json({
            success: true,
            total_students: allStudents.length,
            answered_count: submittedSet.size,
            unanswered_count: unanswered.length,
            unanswered_students: unanswered
        });
    } catch (err) {
        res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;
