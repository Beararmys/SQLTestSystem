const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const TimeUtils = require('./timeUtils');

const dbPath = path.join(__dirname, '../../database.db');
const db = new sqlite3.Database(dbPath);

// 初始化数据库表
db.serialize(() => {
  // 学生表
  db.run(`CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    name TEXT,
    class_name TEXT,
    dox_q1 VARCHAR(10) DEFAULT 'medium',
    dox_q2 VARCHAR(10) DEFAULT 'medium',
    dox_q3 VARCHAR(10) DEFAULT 'medium',
    created_at DATETIME DEFAULT (datetime('now', 'localtime'))
  )`);

  // 题目表
  db.run(`CREATE TABLE IF NOT EXISTS questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    table_schema TEXT,
    reference_data TEXT,
    expected_result TEXT,
    difficulty INTEGER DEFAULT 1,
    chapter TEXT,
    knowledge_point TEXT,
    created_at DATETIME DEFAULT (datetime('now', 'localtime'))
  )`);

  // 答题记录表
  db.run(`CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL,
    question_id INTEGER NOT NULL,
    sql_statement TEXT NOT NULL,
    start_time DATETIME NOT NULL,
    end_time DATETIME,
    execution_result TEXT,
    is_correct INTEGER DEFAULT 0,
    error_analysis TEXT,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (student_id) REFERENCES students(student_id),
    FOREIGN KEY (question_id) REFERENCES questions(id)
  )`);

  // 推荐记录表
  db.run(`CREATE TABLE IF NOT EXISTS recommendations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL,
    recommended_questions TEXT NOT NULL,
    selected_question_id INTEGER,
    enter_timestamp DATETIME,
    leave_timestamp DATETIME,
    question_appear_timestamp DATETIME,
    recommendation_text TEXT,
    dox_score REAL,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (student_id) REFERENCES students(student_id)
  )`);

  // ========== BKT与Elo混合模型相关表结构 ==========
  
  // 1. 修改现有students表：添加学生全局Elo分数字段
  db.run(`ALTER TABLE students ADD COLUMN elo REAL DEFAULT 1000.0`, (err) => {
    // 忽略错误（列可能已存在）
  });
  
  // 添加DoX参数字段(三个独立字段控制三道题的DoX等级)
  db.run(`ALTER TABLE students ADD COLUMN dox_q1 VARCHAR(10) DEFAULT 'medium'`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE students ADD COLUMN dox_q2 VARCHAR(10) DEFAULT 'medium'`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE students ADD COLUMN dox_q3 VARCHAR(10) DEFAULT 'medium'`, (err) => {
    // 忽略错误（列可能已存在）
  });

  // 2. 新建knowledge_points表（共享知识点表）
  // 用于统一管理知识点（如"SELECT基础查询"、"GROUP BY分组查询"、"WHERE条件查询"、"JOIN连接查询"等）
  // 包含全局BKT默认参数
  db.run(`CREATE TABLE IF NOT EXISTS knowledge_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    description TEXT,
    p_l0 REAL DEFAULT 0.2,   -- 初始掌握概率
    p_t REAL DEFAULT 0.3,    -- 学习速率
    p_g REAL DEFAULT 0.15,   -- 猜测正确概率
    p_s REAL DEFAULT 0.1,    -- 已掌握却失误概率
    created_at DATETIME DEFAULT (datetime('now', 'localtime'))
  )`);

  // 3. 新建student_knowledge_mastery表（学生-知识点掌握状态表）
  // 存储每个学生对每个知识点的当前掌握概率（核心BKT状态，在线更新）
  db.run(`CREATE TABLE IF NOT EXISTS student_knowledge_mastery (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    knowledge_point_id INTEGER NOT NULL,
    p_mastery REAL DEFAULT 0.2,  -- 初始值与knowledge_points.p_l0一致
    last_updated DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
    FOREIGN KEY (knowledge_point_id) REFERENCES knowledge_points(id) ON DELETE CASCADE,
    UNIQUE(student_id, knowledge_point_id)
  )`);

  // 为学生-知识点掌握状态表添加索引
  db.run(`CREATE INDEX IF NOT EXISTS idx_student_knowledge ON student_knowledge_mastery(student_id)`, (err) => {
    // 忽略错误（索引可能已存在）
  });

  // 4. 修改现有questions表：添加动态Elo难度分数
  // 假设questions表已有premarked_difficulty字段（整数类型：1=易, 2=中, 3=难）
  // 新增elo字段，初始值根据premarked_difficulty映射：1→1000.0, 2→1200.0, 3→1400.0（默认1200.0）
  db.run(`ALTER TABLE questions ADD COLUMN premarked_difficulty INTEGER`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE questions ADD COLUMN elo REAL DEFAULT 1200.0`, (err) => {
    // 忽略错误（列可能已存在）
  });

  // 5. 添加选择题支持字段
  db.run(`ALTER TABLE questions ADD COLUMN question_type VARCHAR(20) DEFAULT 'code'`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE questions ADD COLUMN options TEXT`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE questions ADD COLUMN correct_answer VARCHAR(10)`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE questions ADD COLUMN explanation TEXT`, (err) => {
    // 忽略错误（列可能已存在）
  });

  // 添加必做题字段
  db.run(`ALTER TABLE questions ADD COLUMN is_required INTEGER DEFAULT 0`, (err) => {
    // 忽略错误（列可能已存在）
  });

  // 迁移脚本：将现有difficulty值复制到premarked_difficulty（如果premarked_difficulty为空）
  db.run(`UPDATE questions SET premarked_difficulty = difficulty WHERE premarked_difficulty IS NULL`, (err) => {
    if (err) {
      console.error('迁移difficulty到premarked_difficulty时出错:', err);
    }
  });

  // 根据premarked_difficulty设置elo初始值
  // 1=易 → 1000.0, 2=中 → 1200.0, 3=难 → 1400.0
  db.run(`UPDATE questions SET elo = 1000.0 WHERE premarked_difficulty = 1 AND (elo IS NULL OR elo = 1200.0)`, (err) => {
    if (err) {
      console.error('设置elo初始值时出错:', err);
    }
  });
  db.run(`UPDATE questions SET elo = 1200.0 WHERE premarked_difficulty = 2 AND elo IS NULL`, (err) => {
    if (err) {
      console.error('设置elo初始值时出错:', err);
    }
  });
  db.run(`UPDATE questions SET elo = 1400.0 WHERE premarked_difficulty = 3 AND (elo IS NULL OR elo = 1200.0)`, (err) => {
    if (err) {
      console.error('设置elo初始值时出错:', err);
    }
  });

  // 5. 新建question_knowledge_points表（题目-知识点多对多关联表）
  // 用于存储每道题预标注的知识点
  db.run(`CREATE TABLE IF NOT EXISTS question_knowledge_points (
    question_id INTEGER NOT NULL,
    knowledge_point_id INTEGER NOT NULL,
    PRIMARY KEY (question_id, knowledge_point_id),
    FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE,
    FOREIGN KEY (knowledge_point_id) REFERENCES knowledge_points(id) ON DELETE CASCADE
  )`);

  // 为题目-知识点关联表添加索引
  db.run(`CREATE INDEX IF NOT EXISTS idx_question_knowledge ON question_knowledge_points(knowledge_point_id)`, (err) => {
    // 忽略错误（索引可能已存在）
  });

  // 6. 新建system_settings表（系统全局参数表）
  // 用于存储可配置参数，如Elo K因子、BKT掌握阈值等
  db.run(`CREATE TABLE IF NOT EXISTS system_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`);

  // 初始化系统设置默认值
  db.run(`INSERT OR IGNORE INTO system_settings (key, value) VALUES 
    ('elo_k_factor', '32'),
    ('bkt_mastery_threshold', '0.8'),
    ('recommend_expected_win_rate_min', '0.6'),
    ('recommend_expected_win_rate_max', '0.8'),
    ('leaderboard_start_time', '2000-01-01 00:00:00')`, (err) => {
    if (err) {
      console.error('初始化系统设置时出错:', err);
    }
  });

  // 添加新列（如果不存在）- 保留原有的推荐记录表字段迁移逻辑
  db.run(`ALTER TABLE recommendations ADD COLUMN enter_timestamp DATETIME`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE recommendations ADD COLUMN leave_timestamp DATETIME`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE recommendations ADD COLUMN recommendation_text TEXT`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE recommendations ADD COLUMN dox_score REAL`, (err) => {
    // 忽略错误（列可能已存在）
  });
  db.run(`ALTER TABLE recommendations ADD COLUMN question_appear_timestamp DATETIME`, (err) => {
    // 忽略错误（列可能已存在）
  });
  
  // 注意：SQLite不支持直接删除列，旧的page_stay_duration列会保留但不使用

  // ========== 反思报告与问卷系统表结构 ==========

  // 1. 模板主表（支持版本控制）
  db.run(`CREATE TABLE IF NOT EXISTS question_templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    template_type VARCHAR(20) NOT NULL, -- 'reflection' 或 'survey'
    version INTEGER DEFAULT 1,
    is_active INTEGER DEFAULT 1,
    created_by INTEGER, -- 教师ID（对应students表中的教师账号）
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    UNIQUE(title, version)
  )`);

  // ========== AI对话系统表结构 ==========

  // 1. AI对话记录表
  db.run(`CREATE TABLE IF NOT EXISTS ai_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL,
    conversation_id TEXT NOT NULL,
    role TEXT NOT NULL, -- 'user' 或 'assistant'
    content TEXT NOT NULL,
    tokens INTEGER,
    created_at DATETIME DEFAULT (datetime('now', 'localtime'))
  )`);

  // 2. 在system_settings表中插入AI配置
  db.run(`INSERT OR IGNORE INTO system_settings (key, value) VALUES 
    ('deepseek_api_key', 'sk-your-api-key'),
    ('deepseek_model', 'deepseek-chat'),
    ('ai_temperature', '0.7'),
    ('ai_max_tokens', '1000'),
    ('ai_system_prompt', '你是一个学习助手，专门帮助学生解答SQL学习问题、编程疑惑和课程相关问题。请用中文回答，保持友好、专业、耐心。如果学生的问题不清楚，可以请他们提供更多细节。')`, (err) => {
    if (err) {
      console.error('插入AI配置时出错:', err);
    } else {
      console.log('AI配置插入完成');
    }
  });

  // 为ai_conversations表添加索引
  db.run(`CREATE INDEX IF NOT EXISTS idx_ai_conversations_student ON ai_conversations(student_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_ai_conversations_conversation ON ai_conversations(conversation_id)`);

  // 2. 模板问题表（关联到具体模板版本）
  db.run(`CREATE TABLE IF NOT EXISTS template_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    template_id INTEGER NOT NULL,
    version INTEGER NOT NULL,
    question_text TEXT NOT NULL,
    question_type VARCHAR(20) NOT NULL, -- 'text', 'single_choice', 'multiple_choice', 'rating'
    options TEXT, -- JSON格式存储选项（用于选择题）
    min_words INTEGER DEFAULT 0, -- 最小字数限制（用于简答题）
    max_words INTEGER, -- 最大字数限制
    required INTEGER DEFAULT 1,
    sort_order INTEGER,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (template_id) REFERENCES question_templates(id)
  )`);

  // 3. 学生回答记录表
  db.run(`CREATE TABLE IF NOT EXISTS student_responses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    template_id INTEGER NOT NULL,
    template_version INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    answer TEXT, -- JSON格式存储答案（简答题为文本，单选题为选项值，多选题为逗号分隔字符串，评分为1-5整数）
    word_count INTEGER,
    submitted_at DATETIME,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (student_id) REFERENCES students(id),
    FOREIGN KEY (template_id) REFERENCES question_templates(id),
    FOREIGN KEY (question_id) REFERENCES template_questions(id),
    UNIQUE(student_id, template_id, template_version, question_id)
  )`);

  // 4. 学生提交记录表（跟踪完整提交）
  db.run(`CREATE TABLE IF NOT EXISTS student_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    template_id INTEGER NOT NULL,
    template_version INTEGER NOT NULL,
    completed INTEGER DEFAULT 0,
    submitted_at DATETIME,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (student_id) REFERENCES students(id),
    FOREIGN KEY (template_id) REFERENCES question_templates(id),
    UNIQUE(student_id, template_id, template_version)
  )`);

  // 任务附件表
  db.run(`CREATE TABLE IF NOT EXISTS task_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    filename TEXT NOT NULL,
    original_name TEXT NOT NULL,
    file_size INTEGER DEFAULT 0,
    mime_type TEXT DEFAULT '',
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
  )`);

  // 迁移：为 question_templates 表添加 allow_answer 字段（已存在则忽略）
  db.run(`ALTER TABLE question_templates ADD COLUMN allow_answer INTEGER DEFAULT 0`, (err) => {
    if (err && !err.message.includes('duplicate column')) {
      console.error('迁移 allow_answer 字段失败:', err);
    }
  });

  // 迁移：为 template_questions 表添加 image_url 字段（已存在则忽略）
  db.run(`ALTER TABLE template_questions ADD COLUMN image_url TEXT DEFAULT NULL`, (err) => {
    if (err && !err.message.includes('duplicate column')) {
      console.error('迁移 image_url 字段失败:', err);
    }
  });

  // 为相关表添加索引以提高查询性能
  db.run(`CREATE INDEX IF NOT EXISTS idx_template_type ON question_templates(template_type, is_active)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_template_questions ON template_questions(template_id, version, sort_order)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_student_responses ON student_responses(student_id, template_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_student_submissions ON student_submissions(student_id, template_id)`);

  // 添加唯一约束到template_questions表，防止重复插入
  db.run(`CREATE UNIQUE INDEX IF NOT EXISTS idx_template_questions_unique ON template_questions(template_id, version, question_text, sort_order)`);

  // 插入示例反思报告模板（7个问题）
  db.get(`SELECT COUNT(*) as count FROM question_templates WHERE title = '课堂反思报告'`, (err, row) => {
    if (err) {
      console.error('检查反思报告模板时出错:', err);
      return;
    }
    
    if (row && row.count === 0) {
      // 只有不存在时才插入
      db.run(`INSERT INTO question_templates (title, description, template_type, version, is_active, created_by) 
        VALUES ('课堂反思报告', '学生课堂学习反思报告，包含7个反思问题', 'reflection', 1, 1, 1)`, function(err) {
        if (err) {
          console.error('插入反思报告模板时出错:', err);
          return;
        }
        
        const templateId = this.lastID;
        // 插入7个反思报告问题
        const reflectionQuestions = [
          { text: '1. 本节课你学到了哪些新的SQL知识？请简要总结。', type: 'text', min_words: 50, sort_order: 1 },
          { text: '2. 在练习过程中，你遇到了哪些困难？是如何解决的？', type: 'text', min_words: 50, sort_order: 2 },
          { text: '3. 你认为本节课的重点是什么？哪些部分还需要进一步理解？', type: 'text', min_words: 50, sort_order: 3 },
          { text: '4. 你在完成SQL练习时采用了哪些解题思路？', type: 'text', min_words: 50, sort_order: 4 },
          { text: '5. 通过本节课的学习，你对SQL的哪部分知识有了更深的理解？', type: 'text', min_words: 50, sort_order: 5 },
          { text: '6. 你觉得本节课的教学内容和练习难度如何？有什么改进建议？', type: 'text', min_words: 50, sort_order: 6 },
          { text: '7. 你计划如何巩固本节课所学的知识？下一步学习计划是什么？', type: 'text', min_words: 50, sort_order: 7 }
        ];

        reflectionQuestions.forEach((q, index) => {
          db.run(`INSERT OR IGNORE INTO template_questions 
            (template_id, version, question_text, question_type, min_words, required, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [templateId, 1, q.text, q.type, q.min_words, 1, q.sort_order],
            (err) => {
              if (err) {
                console.error('插入反思报告问题时出错:', err);
              }
            }
          );
        });
      });
    } else {
      console.log('反思报告模板已存在，跳过插入');
    }
  });

  // 插入示例问卷模板（多种题型）
  db.get(`SELECT COUNT(*) as count FROM question_templates WHERE title = '学习体验问卷'`, (err, row) => {
    if (err) {
      console.error('检查问卷模板时出错:', err);
      return;
    }
    
    if (row && row.count === 0) {
      // 只有不存在时才插入
      db.run(`INSERT INTO question_templates (title, description, template_type, version, is_active, created_by) 
        VALUES ('学习体验问卷', '关于SQL课程学习体验的问卷调查', 'survey', 1, 1, 1)`, function(err) {
        if (err) {
          console.error('插入问卷模板时出错:', err);
          return;
        }
        
        const templateId = this.lastID;
        // 插入多种题型的问题
        const surveyQuestions = [
          { 
            text: '1. 你对SQL课程的整体满意度如何？', 
            type: 'rating', 
            options: '["1星", "2星", "3星", "4星", "5星"]',
            required: 1,
            sort_order: 1 
          },
          { 
            text: '2. 你通常每周花多少时间学习SQL？', 
            type: 'single_choice', 
            options: '["少于2小时", "2-5小时", "5-10小时", "10小时以上"]',
            required: 1,
            sort_order: 2 
          },
          { 
            text: '3. 你认为哪些教学资源对你最有帮助？（可多选）', 
            type: 'multiple_choice', 
            options: '["视频教程", "在线练习", "教材讲义", "教师答疑", "同学讨论"]',
            required: 1,
            sort_order: 3 
          },
          { 
            text: '4. 你在学习SQL过程中遇到的最大挑战是什么？', 
            type: 'text', 
            min_words: 30,
            required: 1,
            sort_order: 4 
          },
          { 
            text: '5. 你希望课程增加哪些内容？', 
            type: 'text', 
            min_words: 30,
            required: 0,
            sort_order: 5 
          },
          { 
            text: '6. 你对当前练习平台的界面设计满意吗？', 
            type: 'rating', 
            options: '["1星", "2星", "3星", "4星", "5星"]',
            required: 1,
            sort_order: 6 
          },
          { 
            text: '7. 你通常如何解决学习中遇到的问题？', 
            type: 'single_choice', 
            options: '["自己查阅资料", "向老师求助", "与同学讨论", "在线搜索", "暂时搁置"]',
            required: 1,
            sort_order: 7 
          },
          { 
            text: '8. 你希望通过本课程达到什么学习目标？', 
            type: 'text', 
            min_words: 50,
            required: 1,
            sort_order: 8 
          }
        ];

        surveyQuestions.forEach((q, index) => {
          db.run(`INSERT OR IGNORE INTO template_questions 
            (template_id, version, question_text, question_type, options, min_words, required, sort_order)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              templateId, 
              1, 
              q.text, 
              q.type, 
              q.options || null, 
              q.min_words || 0, 
              q.required, 
              q.sort_order
            ],
            (err) => {
              if (err) {
                console.error('插入问卷问题时出错:', err);
              }
            }
          );
        });
      });
    } else {
      console.log('问卷模板已存在，跳过插入');
    }
  });

  // ========== 任务1: 迁移questions表的knowledge_point到knowledge_points表 ==========
  console.log('开始迁移知识点数据...');
  
  // 1. 从questions表中提取所有不同的knowledge_point值并插入到knowledge_points表
  db.run(`INSERT OR IGNORE INTO knowledge_points (name) 
    SELECT DISTINCT knowledge_point FROM questions 
    WHERE knowledge_point IS NOT NULL AND knowledge_point != ''`, (err) => {
    if (err) {
      console.error('插入知识点到knowledge_points表时出错:', err);
    } else {
      console.log('知识点数据迁移完成');
    }
  });

  // 2. 建立题目-知识点关联关系
  db.run(`INSERT OR IGNORE INTO question_knowledge_points (question_id, knowledge_point_id)
    SELECT q.id, kp.id
    FROM questions q
    JOIN knowledge_points kp ON q.knowledge_point = kp.name
    WHERE q.knowledge_point IS NOT NULL AND q.knowledge_point != ''`, (err) => {
    if (err) {
      console.error('建立题目-知识点关联时出错:', err);
    } else {
      console.log('题目-知识点关联建立完成');
    }
  });

  // ========== 任务2: 初始化学生知识点掌握状态 ==========
  // 这个函数会在每次服务器启动时检查并初始化student_knowledge_mastery表
  function initializeStudentKnowledgeMastery() {
    console.log('开始检查并初始化学生知识点掌握状态...');
    
    // 为每个学生和每个知识点的组合插入初始记录（如果不存在）
    db.run(`
      INSERT OR IGNORE INTO student_knowledge_mastery (student_id, knowledge_point_id, p_mastery)
      SELECT s.id, kp.id, kp.p_l0
      FROM students s
      CROSS JOIN knowledge_points kp
      WHERE NOT EXISTS (
        SELECT 1 FROM student_knowledge_mastery skm 
        WHERE skm.student_id = s.id AND skm.knowledge_point_id = kp.id
      )
    `, (err) => {
      if (err) {
        console.error('初始化学生知识点掌握状态时出错:', err);
      } else {
        console.log('学生知识点掌握状态初始化完成');
      }
    });
  }

  // 在数据库初始化完成后调用初始化函数
  // 使用setTimeout确保之前的SQL操作完成
  setTimeout(() => {
    initializeStudentKnowledgeMastery();
  }, 1000);

  // ========== 课堂固定练习表 ==========
  // 练习场次（每次推题为一个 session）
  db.run(`CREATE TABLE IF NOT EXISTS fixed_practice_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    status TEXT DEFAULT 'draft',  -- draft / active / closed
    created_by TEXT DEFAULT 'teacher',
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    updated_at DATETIME DEFAULT (datetime('now', 'localtime'))
  )`);

  // 场次内的题目（支持 text/single_choice/multiple_choice/rating）
  db.run(`CREATE TABLE IF NOT EXISTS fixed_practice_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    sort_order INTEGER DEFAULT 0,
    question_type TEXT NOT NULL DEFAULT 'text',  -- text/single_choice/multiple_choice/rating
    question_text TEXT NOT NULL,
    options TEXT,           -- JSON 字符串，选择题和评分题的选项
    max_score INTEGER DEFAULT 0,
    required INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (session_id) REFERENCES fixed_practice_sessions(id) ON DELETE CASCADE
  )`);

  // 学生作答记录
  db.run(`CREATE TABLE IF NOT EXISTS fixed_practice_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    student_id TEXT NOT NULL,
    answer_text TEXT,           -- 文本题答案
    answer_options TEXT,        -- JSON，选择题/多选题选中项
    rating_value INTEGER,       -- 评分题分数
    submitted_at DATETIME DEFAULT (datetime('now', 'localtime')),
    UNIQUE(session_id, question_id, student_id),
    FOREIGN KEY (session_id) REFERENCES fixed_practice_sessions(id),
    FOREIGN KEY (question_id) REFERENCES fixed_practice_questions(id),
    FOREIGN KEY (student_id) REFERENCES students(student_id)
  )`);

  // 学生整体提交记录（点击"提交答案"按钮后才写入）
  db.run(`CREATE TABLE IF NOT EXISTS fixed_practice_submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    student_id TEXT NOT NULL,
    submitted_at DATETIME DEFAULT (datetime('now', 'localtime')),
    UNIQUE(session_id, student_id),
    FOREIGN KEY (session_id) REFERENCES fixed_practice_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (student_id) REFERENCES students(student_id)
  )`);

  // ========== 课堂固定练习：新增字段迁移（幂等） ==========
  // fixed_practice_sessions 新增 is_enabled 字段（控制学生端是否可见）
  db.run(`ALTER TABLE fixed_practice_sessions ADD COLUMN is_enabled INTEGER DEFAULT 1`, () => {});
  // fixed_practice_questions 新增 correct_answer 字段（选择题正确答案，JSON 字符串）
  db.run(`ALTER TABLE fixed_practice_questions ADD COLUMN correct_answer TEXT`, () => {});

  // 批改结果表：教师对每道题每个学生的批改得分和评语
  db.run(`CREATE TABLE IF NOT EXISTS fixed_practice_gradings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    question_id INTEGER NOT NULL,
    student_id TEXT NOT NULL,
    score REAL DEFAULT NULL,        -- 该题得分
    comment TEXT,                   -- 批改评语
    graded_by TEXT DEFAULT 'teacher',
    graded_at DATETIME DEFAULT (datetime('now','localtime')),
    UNIQUE(session_id, question_id, student_id),
    FOREIGN KEY (session_id) REFERENCES fixed_practice_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY (question_id) REFERENCES fixed_practice_questions(id) ON DELETE CASCADE
  )`);

  // ========== 任务小球：学习任务表 ==========
  db.run(`CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    content TEXT NOT NULL,
    created_by TEXT DEFAULT 'teacher',
    is_active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT (datetime('now', 'localtime')),
    updated_at DATETIME DEFAULT (datetime('now', 'localtime'))
  )`);

  // 插入示例题目
//   db.run(`INSERT OR IGNORE INTO questions (title, description, table_schema, reference_data, expected_result, difficulty, chapter, knowledge_point) 
//     VALUES (
//       '查询所有学生信息',
//       '请查询students表中的所有学生信息',
//       'CREATE TABLE students (id INT, name VARCHAR(50), age INT, class_name VARCHAR(50));',
//       'INSERT INTO students VALUES (1, ''张三'', 20, ''计算机1班''), (2, ''李四'', 21, ''计算机2班'');',
//       '[{"id":1,"name":"张三","age":20,"class_name":"计算机1班"},{"id":2,"name":"李四","age":21,"class_name":"计算机2班"}]',
//       1,
//       '第一章',
//       'SELECT基础查询'
//     )`);

//   db.run(`INSERT OR IGNORE INTO questions (title, description, table_schema, reference_data, expected_result, difficulty, chapter, knowledge_point) 
//     VALUES (
//       '查询年龄大于20的学生',
//       '请查询students表中年龄大于20的学生信息',
//       'CREATE TABLE students (id INT, name VARCHAR(50), age INT, class_name VARCHAR(50));',
//       'INSERT INTO students VALUES (1, ''张三'', 20, ''计算机1班''), (2, ''李四'', 21, ''计算机2班'');',
//       '[{"id":2,"name":"李四","age":21,"class_name":"计算机2班"}]',
//       2,
//       '第一章',
//       'WHERE条件查询'
//     )`);

//   db.run(`INSERT OR IGNORE INTO questions (title, description, table_schema, reference_data, expected_result, difficulty, chapter, knowledge_point) 
//     VALUES (
//       '统计每个班级的学生人数',
//       '请统计students表中每个班级的学生人数',
//       'CREATE TABLE students (id INT, name VARCHAR(50), age INT, class_name VARCHAR(50));',
//       'INSERT INTO students VALUES (1, ''张三'', 20, ''计算机1班''), (2, ''李四'', 21, ''计算机2班''), (3, ''王五'', 20, ''计算机1班'');',
//       '[{"class_name":"计算机1班","count":2},{"class_name":"计算机2班","count":1}]',
//       3,
//       '第二章',
//       'GROUP BY分组查询'
//     )`);
});

module.exports = db;
