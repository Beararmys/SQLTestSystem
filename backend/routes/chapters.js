const express = require('express');
const router = express.Router();
const db = require('../models/database');
const path = require('path');
const fs = require('fs');

// 创建uploads目录（如果不存在）
const uploadsDir = path.join(__dirname, '../../uploads/images');
if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
}

// 配置multer用于图片上传
const multer = require('multer');
const storage = multer.diskStorage({
    destination: function (req, file, cb) {
        cb(null, uploadsDir);
    },
    filename: function (req, file, cb) {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const ext = path.extname(file.originalname);
        cb(null, file.fieldname + '-' + uniqueSuffix + ext);
    }
});

const upload = multer({ 
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB限制
    fileFilter: function (req, file, cb) {
        // 允许所有图片类型
        if (file.mimetype.startsWith('image/')) {
            cb(null, true);
        } else {
            cb(new Error('只支持图片格式'));
        }
    }
});

// ========== 公共API（学生端） ==========

// 获取已发布的章节树
router.get('/tree', (req, res) => {
    db.all(
        `SELECT id, title, parent_id, order_index 
         FROM chapters 
         WHERE is_published = TRUE 
         ORDER BY order_index, id`,
        (err, rows) => {
            if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
            }

            // 构建树形结构
            const buildTree = (parentId = null) => {
                return rows
                    .filter(node => node.parent_id === parentId)
                    .map(node => ({
                        id: node.id,
                        title: node.title,
                        order_index: node.order_index,
                        children: buildTree(node.id)
                    }))
                    .sort((a, b) => a.order_index - b.order_index);
            };

            res.json({
                success: true,
                data: buildTree()
            });
        }
    );
});

// 获取章节详情
router.get('/:id', (req, res) => {
    const chapterId = req.params.id;

    db.get(
        `SELECT id, title, content, parent_id, order_index, 
                is_published, created_at, updated_at
         FROM chapters 
         WHERE id = ? AND is_published = TRUE`,
        [chapterId],
        (err, row) => {
            if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
            }

            if (row) {
                res.json({
                    success: true,
                    data: row
                });
            } else {
                res.status(404).json({ success: false, message: '章节不存在或未发布' });
            }
        }
    );
});

// ========== 教师专用API ==========

// 获取章节详情（教师端，包含未发布）
router.get('/teacher/chapters/:id', (req, res) => {
    const chapterId = req.params.id;

    db.get(
        `SELECT id, title, content, parent_id, order_index, 
                is_published, created_at, updated_at
         FROM chapters 
         WHERE id = ?`,
        [chapterId],
        (err, row) => {
            if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
            }

            if (row) {
                res.json({
                    success: true,
                    data: row
                });
            } else {
                res.status(404).json({ success: false, message: '章节不存在' });
            }
        }
    );
});

// 教师登录验证中间件
const verifyTeacher = (req, res, next) => {
    const { username, password } = req.body;
    
    if (!username || !password) {
        return res.status(400).json({ success: false, message: '请输入用户名和密码' });
    }

    db.get(
        'SELECT id, username, name FROM teachers WHERE username = ? AND password = ?',
        [username, password],
        (err, teacher) => {
            if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
            }

            if (teacher) {
                req.teacher = teacher;
                next();
            } else {
                res.status(401).json({ success: false, message: '用户名或密码错误' });
            }
        }
    );
};

// 教师登录
router.post('/teacher/login', verifyTeacher, (req, res) => {
    res.json({
        success: true,
        message: '登录成功',
        data: req.teacher
    });
});

// 获取完整章节树（含未发布）
router.get('/teacher/tree', (req, res) => {
    // 这里应该添加教师身份验证，为了简化先直接返回
    db.all(
        `SELECT id, title, parent_id, order_index, is_published
         FROM chapters 
         ORDER BY order_index, id`,
        (err, rows) => {
            if (err) {
                return res.status(500).json({ success: false, message: '服务器错误' });
            }

            const buildTree = (parentId = null) => {
                return rows
                    .filter(node => node.parent_id === parentId)
                    .map(node => ({
                        id: node.id,
                        title: node.title,
                        order_index: node.order_index,
                        is_published: node.is_published,
                        children: buildTree(node.id)
                    }))
                    .sort((a, b) => a.order_index - b.order_index);
            };

            res.json({
                success: true,
                data: buildTree()
            });
        }
    );
});

// 创建章节
router.post('/teacher/chapters', (req, res) => {
    const { title, content, parent_id, order_index, is_published } = req.body;

    if (!title) {
        return res.status(400).json({ success: false, message: '标题不能为空' });
    }

    db.run(
        `INSERT INTO chapters (title, content, parent_id, order_index, is_published, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))`,
        [
            title,
            content || '',
            parent_id || null,
            order_index || 0,
            is_published !== undefined ? is_published : true
        ],
        function(err) {
            if (err) {
                return res.status(500).json({ success: false, message: '创建章节失败: ' + err.message });
            }

            res.json({
                success: true,
                message: '章节创建成功',
                data: { id: this.lastID }
            });
        }
    );
});

// 更新章节
router.put('/teacher/chapters/:id', (req, res) => {
    const chapterId = req.params.id;
    const { title, content, parent_id, order_index, is_published } = req.body;

    if (!title) {
        return res.status(400).json({ success: false, message: '标题不能为空' });
    }

    db.run(
        `UPDATE chapters 
         SET title = ?, content = ?, parent_id = ?, order_index = ?, 
             is_published = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [
            title,
            content || '',
            parent_id || null,
            order_index || 0,
            is_published !== undefined ? is_published : true,
            chapterId
        ],
        function(err) {
            if (err) {
                return res.status(500).json({ success: false, message: '更新章节失败: ' + err.message });
            }

            if (this.changes === 0) {
                return res.status(404).json({ success: false, message: '章节不存在' });
            }

            res.json({
                success: true,
                message: '章节更新成功'
            });
        }
    );
});

// 删除章节
router.delete('/teacher/chapters/:id', (req, res) => {
    const chapterId = req.params.id;

    db.run('DELETE FROM chapters WHERE id = ?', [chapterId], function(err) {
        if (err) {
            return res.status(500).json({ success: false, message: '删除章节失败: ' + err.message });
        }

        if (this.changes === 0) {
            return res.status(404).json({ success: false, message: '章节不存在' });
        }

        res.json({
            success: true,
            message: '章节删除成功'
        });
    });
});

// 更新章节顺序（拖拽排序）
router.put('/teacher/chapters/:id/reorder', (req, res) => {
    const chapterId = req.params.id;
    const { parent_id, order_index } = req.body;

    db.run(
        `UPDATE chapters 
         SET parent_id = ?, order_index = ?, updated_at = datetime('now')
         WHERE id = ?`,
        [parent_id || null, order_index || 0, chapterId],
        function(err) {
            if (err) {
                return res.status(500).json({ success: false, message: '更新顺序失败: ' + err.message });
            }

            res.json({
                success: true,
                message: '章节顺序更新成功'
            });
        }
    );
});

// 批量更新章节顺序（用于拖拽排序后的批量保存）
router.put('/teacher/chapters/reorder/batch', (req, res) => {
    const updates = req.body; // [{id: 1, parent_id: null, order_index: 0}, ...]

    if (!Array.isArray(updates) || updates.length === 0) {
        return res.status(400).json({ success: false, message: '无效的更新数据' });
    }

    // 开始事务
    db.run('BEGIN TRANSACTION', (err) => {
        if (err) {
            return res.status(500).json({ success: false, message: '事务开始失败' });
        }

        const promises = updates.map(update => {
            return new Promise((resolve, reject) => {
                db.run(
                    `UPDATE chapters 
                     SET parent_id = ?, order_index = ?, updated_at = datetime('now')
                     WHERE id = ?`,
                    [update.parent_id || null, update.order_index || 0, update.id],
                    (err) => {
                        if (err) reject(err);
                        else resolve();
                    }
                );
            });
        });

        Promise.all(promises)
            .then(() => {
                db.run('COMMIT', (err) => {
                    if (err) {
                        db.run('ROLLBACK');
                        return res.status(500).json({ success: false, message: '提交事务失败' });
                    }
                    res.json({
                        success: true,
                        message: '批量更新顺序成功'
                    });
                });
            })
            .catch(error => {
                db.run('ROLLBACK');
                res.status(500).json({ success: false, message: '批量更新失败: ' + error.message });
            });
    });
});

// 上传图片
router.post('/teacher/images/upload', upload.single('image'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ success: false, message: '请选择要上传的图片' });
    }

    const { chapter_id } = req.body;
    const file = req.file;

    // 这里应该添加教师ID，为了简化先使用固定值
    const teacherId = 1; // 实际应该从登录session获取

    db.run(
        `INSERT INTO images (filename, original_name, mime_type, size, path, chapter_id, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
            file.filename,
            file.originalname,
            file.mimetype,
            file.size,
            file.path,
            chapter_id || null,
            teacherId
        ],
        function(err) {
            if (err) {
                // 如果插入失败，删除已上传的文件
                fs.unlinkSync(file.path);
                return res.status(500).json({ success: false, message: '保存图片信息失败: ' + err.message });
            }

            // 生成访问URL
            const imageUrl = `/uploads/images/${file.filename}`;

            res.json({
                success: true,
                message: '图片上传成功',
                data: {
                    id: this.lastID,
                    filename: file.filename,
                    original_name: file.originalname,
                    url: imageUrl,
                    size: file.size,
                    mime_type: file.mimetype
                }
            });
        }
    );
});

// 获取图片列表
router.get('/teacher/images', (req, res) => {
    const { chapter_id } = req.query;

    let sql = `SELECT id, filename, original_name, mime_type, size, path, chapter_id, created_at
               FROM images`;
    let params = [];

    if (chapter_id) {
        sql += ' WHERE chapter_id = ?';
        params.push(chapter_id);
    }

    sql += ' ORDER BY created_at DESC';

    db.all(sql, params, (err, rows) => {
        if (err) {
            return res.status(500).json({ success: false, message: '服务器错误' });
        }

        // 添加完整URL
        const images = rows.map(img => ({
            ...img,
            url: `/uploads/images/${img.filename}`
        }));

        res.json({
            success: true,
            data: images
        });
    });
});

// 删除图片
router.delete('/teacher/images/:id', (req, res) => {
    const imageId = req.params.id;

    // 先查询图片信息
    db.get('SELECT path FROM images WHERE id = ?', [imageId], (err, image) => {
        if (err) {
            return res.status(500).json({ success: false, message: '服务器错误' });
        }

        if (!image) {
            return res.status(404).json({ success: false, message: '图片不存在' });
        }

        // 删除数据库记录
        db.run('DELETE FROM images WHERE id = ?', [imageId], function(err) {
            if (err) {
                return res.status(500).json({ success: false, message: '删除图片记录失败' });
            }

            // 删除文件
            try {
                if (fs.existsSync(image.path)) {
                    fs.unlinkSync(image.path);
                }
            } catch (fileErr) {
                console.error('删除文件失败:', fileErr);
                // 继续返回成功，因为数据库记录已删除
            }

            res.json({
                success: true,
                message: '图片删除成功'
            });
        });
    });
});

module.exports = router;
