/**
 * DoX (Degree of Explainability) 提示词模板生成器
 * 根据学生的DoX偏好设置,生成低/中/高三种复杂度的AI推荐理由提示词模板
 * 
 * DoX等级说明:
 * - low:    只解释为什么推荐这道题（推荐原因）
 * - medium: 解释为什么推荐 + 系统如何筛选出这道题（推荐原因 + 推荐过程）
 * - high:   解释为什么推荐 + 如何筛选 + 做完之后的预期效果（推荐原因 + 推荐过程 + 预期效果）
 */

/**
 * 根据DoX等级生成对应的提示词模板
 * @param {string} doxLevel - DoX等级: 'low', 'medium', 'high'
 * @param {object} decisionData - 决策数据对象
 * @returns {string} 生成的提示词
 */
function generateDoxPrompt(doxLevel, decisionData) {
  const {
    student_elo,
    question_elo,
    expected_accuracy,
    weak_knowledge_points,
    knowledge_dependencies,
    candidates_count,
    filtered_count,
    exploration_mode,
    is_required,
    chapter,
    mastery_improvement,
    difficulty_match,
    target_win_rate,
    question_knowledge_points = []
  } = decisionData;

  // 基础数据格式化
  const eloGap = Math.abs(student_elo - question_elo);
  const accuracyPercent = Math.round(expected_accuracy * 100);
  const targetPercent = Math.round(target_win_rate * 100);

  // 格式化题目知识点列表（含掌握度）
  const kpText = question_knowledge_points.length > 0
    ? question_knowledge_points.map(kp =>
        kp.mastery !== null ? `${kp.name}（当前掌握${kp.mastery}%）` : `${kp.name}（未练习）`
      ).join('、')
    : (weak_knowledge_points || '整体知识掌握良好');

  switch (doxLevel) {
    case 'low':
      // 低DoX: 只解释为什么推荐这道题（推荐原因）
      return `你是一个SQL学习系统的推荐助手。请用1-2句话(总共不超过50字)说明为什么推荐这道题目。

学生能力: Elo ${student_elo}
题目难度: Elo ${question_elo}
该题涉及知识点（DKT预测掌握概率）: ${kpText}
${is_required ? '注: 该题为课程必做题' : ''}

要求:
- 只说明推荐原因（这道题有什么价值、为何值得做）
- 不要介绍筛选过程,不要预测做完后的效果
- 总字数不超过50字,语言简洁直接
- 对输出中的关键词使用**粗体**标注，包括：知识点名称、DKT预测掌握程度描述（如"未练习"、"掌握XX%"）、以及最核心的推荐理由词语`;

    case 'medium':
      // 中DoX: 解释为什么推荐 + 系统如何筛选出这道题
      return `你是一个SQL学习系统的推荐助手。请用3-4句话(总共80-120字)解释为什么推荐这道题，以及系统是如何筛选出它的。

学生能力: Elo ${student_elo}
题目难度: Elo ${question_elo} (差距: ${eloGap})
该题涉及知识点（DKT预测掌握概率）: ${kpText}
${chapter ? `章节: ${chapter}` : ''}
筛选过程: DKT序列模型识别薄弱知识点后，从${candidates_count}道候选题中经Elo难度匹配筛选出${filtered_count}道，最终选定此题
${is_required ? '注: 该题为课程必做题' : ''}

要求:
- 第一部分说明推荐原因（结合DKT预测的知识点掌握概率说明为何值得做这道题）
- 第二部分说明筛选过程（DKT+Elo系统怎么从题库中找到它的）
- 不要预测做完后的效果
- 总字数80-120字,语言平实易懂
- 对输出中的关键词使用**粗体**标注，包括：知识点名称、DKT预测掌握度、筛选数量（如"X道"）、难度对比描述等重要数据`;

    case 'high':
      // 高DoX: 解释为什么推荐 + 如何筛选 + 做完后的预期效果
      return `你是一个SQL学习系统的推荐助手。请用4-6句话(不超过150字)完整解释为什么推荐这道题、系统如何筛选出它，以及做完后学生可以期待什么效果。

学生能力: Elo ${student_elo}
题目难度: Elo ${question_elo} (差距: ${eloGap}，${question_elo > student_elo ? '略高于' : question_elo < student_elo ? '略低于' : '匹配'}学生水平)
该题涉及知识点（DKT预测掌握概率）: ${kpText}
${chapter ? `章节: ${chapter}` : ''}
筛选过程: DKT LSTM序列模型识别薄弱点后，从${candidates_count}道候选题中经Elo难度匹配(目标正确率${targetPercent}%)筛选出${filtered_count}道，最终选定此题
预期正确率: ${accuracyPercent}%
${mastery_improvement ? `DKT预测掌握度提升: ${mastery_improvement}` : ''}
${is_required ? '注: 该题为课程必做题' : ''}

要求:
- 第一部分说明推荐原因（结合DKT预测知识点掌握概率说明为何值得做这道题）
- 第二部分说明筛选过程（DKT+Elo系统怎么从题库中找到它的）
- 第三部分说明预期效果（做完后相关知识点DKT预测掌握度能获得什么提升）
- 逻辑清晰，有因有果，使用具体数据支撑
- 总字数不超过150字
- 对输出中的关键词使用**粗体**标注，包括：知识点名称、DKT预测掌握度数据（百分比）、筛选数量、预期正确率、预期提升幅度等核心数据与结论`;

    default:
      // 默认使用中等DoX
      return generateDoxPrompt('medium', decisionData);
  }
}

/**
 * 为3道推荐题目获取DoX等级(直接使用学生设置的值,用于研究实验)
 * @param {Object} studentDoxSettings - 学生的DoX设置对象: {dox_q1, dox_q2, dox_q3}
 * @returns {Array<string>} 三道题目的DoX等级数组 [dox_q1, dox_q2, dox_q3]
 */
function getDoxLevelsForQuestions(studentDoxSettings) {
  const { dox_q1, dox_q2, dox_q3 } = studentDoxSettings;
  
  // 验证DoX等级值是否有效
  const validLevels = ['low', 'medium', 'high'];
  const q1 = validLevels.includes(dox_q1) ? dox_q1 : 'medium';
  const q2 = validLevels.includes(dox_q2) ? dox_q2 : 'medium';
  const q3 = validLevels.includes(dox_q3) ? dox_q3 : 'medium';
  
  return [q1, q2, q3];
}

/**
 * 获取DoX等级的中文显示名称
 * @param {string} doxLevel - DoX等级
 * @returns {string} 中文名称
 */
function getDoxLevelName(doxLevel) {
  const names = {
    'low': '简洁版',
    'medium': '标准版',
    'high': '详细版'
  };
  return names[doxLevel] || '标准版';
}

module.exports = {
  generateDoxPrompt,
  getDoxLevelsForQuestions,
  getDoxLevelName
};
