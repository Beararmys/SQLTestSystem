/**
 * DoX (Degree of Explainability) 计算服务
 * 调用Python脚本计算推荐理由文本的可解释程度分数
 */

const { spawn } = require('child_process');
const path = require('path');

/**
 * 调用Python脚本计算DoX分数
 * @param {string} text - 推荐理由文本
 * @returns {Promise<number>} DoX分数 (0-1之间的浮点数)
 */
function calculateDoxScore(text) {
  return new Promise((resolve, reject) => {
    // Python脚本路径
    const pythonScript = path.join(__dirname, '../python/doxpy.py');
    
    // 启动Python进程
    const pythonProcess = spawn('python', [pythonScript, '--text', text]);
    
    let outputData = '';
    let errorData = '';
    
    // 收集标准输出
    pythonProcess.stdout.on('data', (data) => {
      outputData += data.toString();
    });
    
    // 收集错误输出
    pythonProcess.stderr.on('data', (data) => {
      errorData += data.toString();
    });
    
    // 进程结束
    pythonProcess.on('close', (code) => {
      if (code !== 0) {
        console.error('Python DoX计算失败:', errorData);
        // 计算失败时返回默认值0.5
        resolve(0.5);
        return;
      }
      
      try {
        // 解析输出的DoX分数
        const result = JSON.parse(outputData);
        const doxScore = parseFloat(result.dox_score);
        
        if (isNaN(doxScore) || doxScore < 0 || doxScore > 1) {
          console.warn('DoX分数无效:', doxScore);
          resolve(0.5);
        } else {
          resolve(doxScore);
        }
      } catch (err) {
        console.error('解析DoX结果失败:', err, outputData);
        resolve(0.5);
      }
    });
    
    // 进程启动失败
    pythonProcess.on('error', (err) => {
      console.error('启动Python进程失败:', err);
      resolve(0.5);
    });
  });
}

/**
 * 批量计算多个文本的DoX分数
 * @param {Array<string>} texts - 文本数组
 * @returns {Promise<Array<number>>} DoX分数数组
 */
async function calculateDoxScores(texts) {
  const scores = await Promise.all(
    texts.map(text => calculateDoxScore(text))
  );
  return scores;
}

module.exports = {
  calculateDoxScore,
  calculateDoxScores
};
