# BKT与Elo混合模型数据库结构说明

本文档说明为SQL在线训练平台实现的BKT（Bayesian Knowledge Tracing）知识追踪与Elo评级系统的混合模型数据库结构。

## 数据库变更概述

### 1. 修改现有表

#### students表
- **新增字段**: `elo` (REAL, 默认值: 1000.0)
  - 存储学生的全局Elo分数，用于评估学生的整体能力水平

#### questions表
- **新增字段**: `premarked_difficulty` (INTEGER)
  - 预标注的题目难度：1=易, 2=中, 3=难
  - 如果字段为空，系统会自动从现有的`difficulty`字段复制值
- **新增字段**: `elo` (REAL, 默认值: 1200.0)
  - 题目的动态Elo难度分数
  - 初始值根据`premarked_difficulty`自动设置：
    - 1 (易) → 1000.0
    - 2 (中) → 1200.0
    - 3 (难) → 1400.0

### 2. 新建表

#### knowledge_points表（知识点表）
统一管理所有知识点，包含BKT默认参数。

**字段说明**:
- `id`: 主键
- `name`: 知识点名称（唯一），如"SELECT基础查询"、"GROUP BY分组查询"、"WHERE条件查询"、"JOIN连接查询"等
- `description`: 知识点描述
- `p_l0`: 初始掌握概率（默认: 0.2）
- `p_t`: 学习速率（默认: 0.3）
- `p_g`: 猜测正确概率（默认: 0.15）
- `p_s`: 已掌握却失误概率（默认: 0.1）
- `created_at`: 创建时间

#### student_knowledge_mastery表（学生-知识点掌握状态表）
存储每个学生对每个知识点的当前掌握概率（BKT核心状态）。

**字段说明**:
- `id`: 主键
- `student_id`: 学生ID（外键，关联students表）
- `knowledge_point_id`: 知识点ID（外键，关联knowledge_points表）
- `p_mastery`: 当前掌握概率（初始值: 0.2，与knowledge_points.p_l0一致）
- `last_updated`: 最后更新时间
- **唯一约束**: (student_id, knowledge_point_id)
- **索引**: idx_student_knowledge (student_id)

#### question_knowledge_points表（题目-知识点关联表）
存储每道题预标注的知识点（多对多关系）。

**字段说明**:
- `question_id`: 题目ID（外键，关联questions表）
- `knowledge_point_id`: 知识点ID（外键，关联knowledge_points表）
- **主键**: (question_id, knowledge_point_id)
- **索引**: idx_question_knowledge (knowledge_point_id)

#### system_settings表（系统全局参数表）
存储可配置的系统参数。

**字段说明**:
- `key`: 参数键（主键）
- `value`: 参数值（文本格式）

**默认参数**:
- `elo_k_factor`: Elo评级系统的K因子（默认: 32）
- `bkt_mastery_threshold`: BKT掌握阈值（默认: 0.8）
- `recommend_expected_win_rate_min`: 推荐系统期望胜率下限（默认: 0.6）
- `recommend_expected_win_rate_max`: 推荐系统期望胜率上限（默认: 0.8）

## 迁移说明

### 自动迁移
数据库结构变更已集成到 `backend/models/database.js` 中，当应用启动时会自动执行：
- 添加新字段到现有表
- 创建新表
- 迁移现有数据（将`difficulty`复制到`premarked_difficulty`，设置`elo`初始值）
- 初始化系统设置默认值

### 手动迁移
如果需要单独执行迁移，可以使用 `migration_bkt_elo.sql` 文件：

```bash
sqlite3 database.db < migration_bkt_elo.sql
```

## 使用建议

### 1. 初始化知识点
在开始使用BKT模型前，需要先创建知识点：

```sql
INSERT INTO knowledge_points (name, description) VALUES 
    ('SELECT基础查询', '基本的SELECT查询语句'),
    ('WHERE条件查询', '使用WHERE子句进行条件筛选'),
    ('GROUP BY分组查询', '使用GROUP BY进行数据分组'),
    ('JOIN连接查询', '使用JOIN进行多表连接查询');
```

### 2. 关联题目与知识点
为每道题目关联相应的知识点：

```sql
INSERT INTO question_knowledge_points (question_id, knowledge_point_id) 
SELECT q.id, kp.id 
FROM questions q, knowledge_points kp 
WHERE q.knowledge_point = kp.name;
```

### 3. 初始化学生知识点掌握状态
当学生首次答题时，系统会自动创建对应的掌握状态记录，初始值为知识点的`p_l0`值。

## 注意事项

1. **SQLite限制**: SQLite不支持`IF NOT EXISTS`在`ALTER TABLE ADD COLUMN`中，代码通过捕获错误来处理列已存在的情况。

2. **数据迁移**: 现有的`difficulty`字段值会自动复制到`premarked_difficulty`，但不会删除原字段，以保持向后兼容。

3. **外键约束**: 确保在删除学生或知识点时，相关的关联数据会被级联删除（`ON DELETE CASCADE`）。

4. **索引优化**: 已为常用查询字段添加索引，以提高查询性能。

## 后续开发

这些表结构为BKT与Elo混合模型提供了基础，后续需要实现：
- BKT模型的状态更新逻辑
- Elo评级的动态调整算法
- 基于BKT和Elo的题目推荐算法
- 学生能力评估和可视化


