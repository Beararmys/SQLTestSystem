const express = require('express');
const router = express.Router();
const db = require('../models/database');
const path = require('path');
const fs = require('fs');
const multer = require('multer');

// ── 图片上传配置 ──────────────────────────────────────────────
const uploadsDir = path.join(__dirname, '../../uploads/images');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}
const taskImgStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname) || '.png';
        cb(null, `task_${Date.now()}${ext}`);
    }
});
const taskImgUpload = multer({
    storage: taskImgStorage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (/^image\//.test(file.mimetype)) cb(null, true);
        else cb(new Error('只允许上传图片'));
    }
});

// ── 文件附件上传配置 ──────────────────────────────────────────
const attachmentsDir = path.join(__dirname, '../../uploads/task_attachments');
if (!fs.existsSync(attachmentsDir)) {
    fs.mkdirSync(attachmentsDir, { recursive: true });
}
const taskFileStorage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, attachmentsDir),
    filename: (req, file, cb) => {
        const ext = path.extname(file.originalname) || '';
        cb(null, `attach_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`);
    }
});
const taskFileUpload = multer({
    storage: taskFileStorage,
    limits: { fileSize: 50 * 1024 * 1024 }  // 50MB 限制
});



// ── SSE 客户端连接池 ──────────────────────────────────────────
const sseClients = new Set();

/**
 * 向所有在线学生广播任务事件
 * @param {string} type  事件类型: 'new_task' | 'task_updated' | 'task_deleted'
 * @param {object} payload  事件数据
 */
function broadcastTaskEvent(type, payload) {
    const data = JSON.stringify({ type, ...payload });
    sseClients.forEach(client => {
        try {
            client.write(`data: ${data}\n\n`);
        } catch (e) {
            sseClients.delete(client);
        }
    });
}

// 心跳定时器，每 30 秒保持 SSE 连接
setInterval(() => {
    sseClients.forEach(client => {
        try {
            client.write(`data: ${JSON.stringify({ type: 'heartbeat' })}\n\n`);
        } catch (e) {
            sseClients.delete(client);
        }
    });
}, 30000);

// ── 工具：为任务列表附加附件信息 ─────────────────────────────
function attachFilesToTasks(tasks, callback) {
    if (!tasks || tasks.length === 0) return callback(null, tasks);
    const ids = tasks.map(t => t.id);
    const placeholders = ids.map(() => '?').join(',');
    db.all(
        `SELECT id, task_id, original_name, file_size, mime_type, created_at
         FROM task_attachments WHERE task_id IN (${placeholders}) ORDER BY created_at ASC`,
        ids,
        (err, rows) => {
            if (err) return callback(null, tasks); // 出错则忽略附件
            const map = {};
            (rows || []).forEach(r => {
                if (!map[r.task_id]) map[r.task_id] = [];
                map[r.task_id].push(r);
            });
            const result = tasks.map(t => ({ ...t, attachments: map[t.id] || [] }));
            callback(null, result);
        }
    );
}

// ── 学生端接口 ────────────────────────────────────────────────

/**
 * GET /api/tasks/active
 * 获取所有激活状态的任务（学生端公开，无需 token）
 */
router.get('/active', (req, res) => {
    db.all(
        'SELECT id, title, content, created_at FROM tasks WHERE is_active = 1 ORDER BY created_at DESC',
        [],
        (err, rows) => {
            if (err) {
                return res.status(500).json({ success: false, message: '获取任务失败', error: err.message });
            }
            attachFilesToTasks(rows || [], (err2, tasks) => {
                res.json({ success: true, tasks });
            });
        }
    );
});

/**
 * GET /api/tasks/events
 * SSE 端点：学生订阅任务推送
 */
router.get('/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    // 立即发送连接确认
    res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);

    sseClients.add(res);

    req.on('close', () => {
        sseClients.delete(res);
    });
});

// ── 教师端接口 ────────────────────────────────────────────────

/**
 * POST /api/tasks/upload-image
 * 上传任务内容图片，返回可访问的图片 URL
 */
router.post('/upload-image', taskImgUpload.single('image'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, message: '请选择要上传的图片' });
    }
    const imageUrl = `/uploads/images/${req.file.filename}`;
    res.json({ success: true, url: imageUrl, filename: req.file.filename });
});



/**
 * GET /api/tasks
 * 获取所有任务（教师端，含停用任务）
 */
router.get('/', (req, res) => {
    db.all(
        'SELECT * FROM tasks ORDER BY created_at DESC',
        [],
        (err, rows) => {
            if (err) {
                return res.status(500).json({ success: false, message: '获取任务列表失败', error: err.message });
            }
            attachFilesToTasks(rows || [], (err2, tasks) => {
                res.json({ success: true, tasks });
            });
        }
    );
});

/**
 * POST /api/tasks
 * 创建新任务
 */
router.post('/', (req, res) => {
    const { title, content, is_active = 1 } = req.body;
    if (!title || !title.trim()) {
        return res.status(400).json({ success: false, message: '任务标题不能为空' });
    }
    if (!content || !content.trim()) {
        return res.status(400).json({ success: false, message: '任务内容不能为空' });
    }

    db.run(
        `INSERT INTO tasks (title, content, is_active) VALUES (?, ?, ?)`,
        [title.trim(), content.trim(), is_active ? 1 : 0],
        function (err) {
            if (err) {
                return res.status(500).json({ success: false, message: '创建任务失败', error: err.message });
            }

            const newId = this.lastID;
            db.get('SELECT * FROM tasks WHERE id = ?', [newId], (err2, row) => {
                if (err2 || !row) {
                    return res.status(500).json({ success: false, message: '任务已创建但读取失败' });
                }

                // 若任务激活，广播给所有在线学生
                if (row.is_active) {
                    broadcastTaskEvent('new_task', { task: row });
                }

                res.json({ success: true, message: '任务创建成功', task: row });
            });
        }
    );
});

/**
 * PUT /api/tasks/:id/toggle
 * 切换任务激活状态（注意：必须在 PUT /:id 之前注册，避免路由歧义）
 */
router.put('/:id/toggle', (req, res) => {
    db.get('SELECT * FROM tasks WHERE id = ?', [req.params.id], (err, row) => {
        if (err || !row) {
            return res.status(404).json({ success: false, message: '任务不存在' });
        }

        const newActive = row.is_active ? 0 : 1;
        db.run(
            `UPDATE tasks SET is_active = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
            [newActive, req.params.id],
            function (err2) {
                if (err2) {
                    return res.status(500).json({ success: false, message: '切换状态失败', error: err2.message });
                }

                const updatedTask = { ...row, is_active: newActive };
                // 广播状态变更
                broadcastTaskEvent('task_updated', { task: updatedTask });

                res.json({ success: true, message: newActive ? '任务已激活' : '任务已停用', task: updatedTask });
            }
        );
    });
});

/**
 * PUT /api/tasks/:id
 * 编辑任务
 */
router.put('/:id', (req, res) => {
    const { id } = req.params;
    const { title, content, is_active } = req.body;

    if (!title || !title.trim()) {
        return res.status(400).json({ success: false, message: '任务标题不能为空' });
    }
    if (!content || !content.trim()) {
        return res.status(400).json({ success: false, message: '任务内容不能为空' });
    }

    db.run(
        `UPDATE tasks SET title = ?, content = ?, is_active = ?, updated_at = datetime('now','localtime') WHERE id = ?`,
        [title.trim(), content.trim(), is_active ? 1 : 0, id],
        function (err) {
            if (err) {
                return res.status(500).json({ success: false, message: '更新任务失败', error: err.message });
            }
            if (this.changes === 0) {
                return res.status(404).json({ success: false, message: '任务不存在' });
            }

            db.get('SELECT * FROM tasks WHERE id = ?', [id], (err2, row) => {
                // 广播更新事件
                if (row) {
                    broadcastTaskEvent('task_updated', { task: row });
                }
                res.json({ success: true, message: '任务更新成功', task: row });
            });
        }
    );
});

/**
 * DELETE /api/tasks/:id
 * 删除任务（幂等：任务已不存在时同样返回成功）
 */
router.delete('/:id', (req, res) => {
    const { id } = req.params;
    db.run('DELETE FROM tasks WHERE id = ?', [id], function (err) {
        if (err) {
            return res.status(500).json({ success: false, message: '删除任务失败', error: err.message });
        }
        // 无论是否真的删除（幂等），均广播并返回成功
        broadcastTaskEvent('task_deleted', { taskId: parseInt(id) });
        res.json({ success: true, message: '任务已删除' });
    });
});

/**
 * POST /api/tasks/upload-file
 * 上传任务附件（先上传文件，再调用 attach 关联到任务）
 */
router.post('/upload-file', taskFileUpload.single('file'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, message: '请选择要上传的文件' });
    }
    // multer 默认以 Latin-1 解码文件名，需转回 UTF-8
    const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    res.json({
        success: true,
        file: {
            filename: req.file.filename,
            original_name: originalName,
            file_size: req.file.size,
            mime_type: req.file.mimetype
        }
    });
});

/**
 * POST /api/tasks/:id/attachments
 * 将已上传的文件关联到指定任务
 */
router.post('/:id/attachments', (req, res) => {
    const taskId = req.params.id;
    const { filename, original_name, file_size, mime_type } = req.body;
    if (!filename || !original_name) {
        return res.status(400).json({ success: false, message: '缺少文件信息' });
    }
    // 验证任务存在
    db.get('SELECT id FROM tasks WHERE id = ?', [taskId], (err, row) => {
        if (err || !row) {
            return res.status(404).json({ success: false, message: '任务不存在' });
        }
        db.run(
            `INSERT INTO task_attachments (task_id, filename, original_name, file_size, mime_type)
             VALUES (?, ?, ?, ?, ?)`,
            [taskId, filename, original_name, file_size || 0, mime_type || ''],
            function (err2) {
                if (err2) {
                    return res.status(500).json({ success: false, message: '关联附件失败', error: err2.message });
                }
                res.json({
                    success: true,
                    attachment: {
                        id: this.lastID,
                        task_id: parseInt(taskId),
                        filename,
                        original_name,
                        file_size: file_size || 0,
                        mime_type: mime_type || ''
                    }
                });
            }
        );
    });
});

/**
 * GET /api/tasks/:id/attachments
 * 获取任务的附件列表
 */
router.get('/:id/attachments', (req, res) => {
    db.all(
        `SELECT id, task_id, original_name, file_size, mime_type, created_at
         FROM task_attachments WHERE task_id = ? ORDER BY created_at ASC`,
        [req.params.id],
        (err, rows) => {
            if (err) return res.status(500).json({ success: false, message: '获取附件列表失败' });
            res.json({ success: true, attachments: rows || [] });
        }
    );
});

/**
 * GET /api/tasks/attachments/:attachId/download
 * 下载附件（流式传输）
 */
router.get('/attachments/:attachId/download', (req, res) => {
    db.get(
        'SELECT * FROM task_attachments WHERE id = ?',
        [req.params.attachId],
        (err, row) => {
            if (err || !row) {
                return res.status(404).json({ success: false, message: '附件不存在' });
            }
            const filePath = path.join(attachmentsDir, row.filename);
            if (!fs.existsSync(filePath)) {
                return res.status(404).json({ success: false, message: '文件已被删除' });
            }
            res.setHeader('Content-Disposition',
                `attachment; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
            if (row.mime_type) res.setHeader('Content-Type', row.mime_type);
            res.sendFile(filePath);
        }
    );
});

/**
 * DELETE /api/tasks/attachments/:attachId
 * 删除附件（同时删除物理文件）
 */
router.delete('/attachments/:attachId', (req, res) => {
    db.get('SELECT * FROM task_attachments WHERE id = ?', [req.params.attachId], (err, row) => {
        if (err || !row) {
            return res.status(404).json({ success: false, message: '附件不存在' });
        }
        db.run('DELETE FROM task_attachments WHERE id = ?', [req.params.attachId], (err2) => {
            if (err2) return res.status(500).json({ success: false, message: '删除失败' });
            // 异步删除物理文件（即使失败也不影响响应）
            const filePath = path.join(attachmentsDir, row.filename);
            fs.unlink(filePath, () => {});
            res.json({ success: true, message: '附件已删除' });
        });
    });
});

module.exports = router;
