/**
 * DKT（Deep Knowledge Tracing）模型模块
 * 使用 TensorFlow.js LSTM 对学生答题序列建模，输出每个知识点的掌握概率
 * 参考: Piech et al. 2015 "Deep Knowledge Tracing"
 */

const path = require('path');
const fs = require('fs');

// 延迟加载 TensorFlow.js，避免启动时报错
let tf = null;
function getTF() {
    if (!tf) {
        try {
            // 优先尝试 native 加速版（Node.js 兼容时性能更好）
            tf = require('@tensorflow/tfjs-node');
        } catch (e) {
            try {
                // 回退到纯 JS 版（兼容所有 Node.js 版本）
                tf = require('@tensorflow/tfjs');
                console.log('[DKT] 使用纯 JS 版 TensorFlow.js（@tensorflow/tfjs-node 不可用）');
            } catch (e2) {
                console.error('[DKT] 加载 TensorFlow.js 失败:', e2.message);
                throw e2;
            }
        }
    }
    return tf;
}

const MODEL_SAVE_DIR = path.join(__dirname, 'dkt_model');
// 纯 JS 版使用 file:// 协议，需要斜杠统一
const MODEL_PATH = `file://${MODEL_SAVE_DIR.replace(/\\/g, '/')}`;

// 全局模型实例
let dktModel = null;
let numKnowledgePoints = 0;

// 增量训练计数器（每 10 次新答题触发一次训练）
let newAnswerCount = 0;
const TRAIN_INTERVAL = 10;

/**
 * 初始化或加载已保存的 DKT 模型
 * @param {number} numKP - 知识点总数
 */
async function loadOrInitModel(numKP) {
    const tensorflow = getTF();
    numKnowledgePoints = numKP;
    const inputSize = numKP * 2; // one-hot(kp) + one-hot(kp * correct)

    const modelJsonPath = path.join(MODEL_SAVE_DIR, 'model.json');
    if (fs.existsSync(modelJsonPath)) {
        try {
            dktModel = await tensorflow.loadLayersModel(MODEL_PATH + '/model.json');
            console.log(`[DKT] 加载已保存模型，知识点数: ${numKP}`);
            return dktModel;
        } catch (e) {
            console.warn('[DKT] 加载已保存模型失败，重新初始化:', e.message);
        }
    }

    // 构建 LSTM-DKT 模型
    dktModel = tensorflow.sequential();
    dktModel.add(tensorflow.layers.lstm({
        units: 64,
        inputShape: [null, inputSize],
        returnSequences: false,
        dropout: 0.2,
        recurrentDropout: 0.1
    }));
    dktModel.add(tensorflow.layers.dense({
        units: numKP,
        activation: 'sigmoid'
    }));

    dktModel.compile({
        optimizer: tensorflow.train.adam(0.001),
        loss: 'binaryCrossentropy',
        metrics: ['accuracy']
    });

    console.log(`[DKT] 初始化新模型，知识点数: ${numKP}，输入维度: ${inputSize}`);
    return dktModel;
}

/**
 * 编码单条答题交互为 one-hot 向量
 * @param {number} kpIndex - 知识点 0-based 索引
 * @param {boolean} isCorrect - 是否答对
 * @param {number} numKP - 知识点总数
 * @returns {number[]} 长度为 numKP*2 的向量
 */
function encodeInteraction(kpIndex, isCorrect, numKP) {
    const vec = new Array(numKP * 2).fill(0);
    if (kpIndex >= 0 && kpIndex < numKP) {
        vec[kpIndex] = 1; // 知识点 one-hot
        if (isCorrect) {
            vec[numKP + kpIndex] = 1; // 正确时额外置位
        }
    }
    return vec;
}

/**
 * 获取知识点 ID 到索引的映射
 * @param {Object} db - SQLite 数据库实例
 * @returns {Promise<Map<number, number>>} kpId -> index 映射
 */
async function getKPIndexMap(db) {
    return new Promise((resolve, reject) => {
        db.all('SELECT id FROM knowledge_points ORDER BY id', (err, rows) => {
            if (err) return reject(err);
            const map = new Map();
            rows.forEach((row, idx) => map.set(row.id, idx));
            resolve(map);
        });
    });
}

/**
 * 获取学生的答题历史序列（按时间排序，最多取最近 200 条）
 * @param {number} studentIdNum - 学生数字主键 ID
 * @param {Object} db - SQLite 数据库实例
 * @returns {Promise<Array<{kpIds: number[], isCorrect: boolean}>>}
 */
async function getStudentSequence(studentIdNum, db) {
    return new Promise((resolve, reject) => {
        // 先获取文本学号
        db.get('SELECT student_id FROM students WHERE id = ?', [studentIdNum], (err, studentRow) => {
            if (err || !studentRow) return reject(err || new Error('学生不存在'));
            const studentIdText = studentRow.student_id;

            db.all(
                `SELECT a.question_id, a.is_correct,
                        GROUP_CONCAT(qkp.knowledge_point_id) as kp_ids
                 FROM answers a
                 LEFT JOIN question_knowledge_points qkp ON a.question_id = qkp.question_id
                 WHERE a.student_id = ?
                 GROUP BY a.id
                 ORDER BY a.created_at ASC
                 LIMIT 200`,
                [studentIdText],
                (err, rows) => {
                    if (err) return reject(err);
                    const sequence = [];
                    for (const row of rows) {
                        const kpIds = row.kp_ids
                            ? row.kp_ids.split(',').map(Number).filter(n => !isNaN(n))
                            : [];
                        if (kpIds.length > 0) {
                            sequence.push({
                                kpIds,
                                isCorrect: row.is_correct === 1
                            });
                        }
                    }
                    resolve(sequence);
                }
            );
        });
    });
}

/**
 * 对指定学生进行 DKT 前向推理，返回所有知识点的掌握概率
 * @param {number} studentIdNum - 学生数字主键 ID
 * @param {Object} db - SQLite 数据库实例
 * @returns {Promise<Map<number, number>>} kpId -> 掌握概率
 */
async function predictMastery(studentIdNum, db) {
    const tensorflow = getTF();

    // 获取知识点数量和映射
    const kpIndexMap = await getKPIndexMap(db);
    const numKP = kpIndexMap.size;

    if (numKP === 0) {
        console.warn('[DKT] 无知识点数据，跳过预测');
        return new Map();
    }

    // 确保模型已初始化
    if (!dktModel || numKnowledgePoints !== numKP) {
        await loadOrInitModel(numKP);
    }

    // 获取答题序列
    const sequence = await getStudentSequence(studentIdNum, db);

    // 冷启动：答题记录不足时使用初始概率
    if (sequence.length < 5) {
        console.log(`[DKT] 学生 ${studentIdNum} 答题历史不足(${sequence.length}条)，使用冷启动概率 0.2`);
        const result = new Map();
        for (const [kpId] of kpIndexMap) {
            result.set(kpId, 0.2);
        }
        return result;
    }

    // 构建输入张量 [1, seqLen, numKP*2]
    const inputVecs = [];
    for (const step of sequence) {
        // 对该步骤涉及的多个知识点，取第一个（主要知识点）
        const primaryKpId = step.kpIds[0];
        const kpIndex = kpIndexMap.get(primaryKpId) ?? 0;
        inputVecs.push(encodeInteraction(kpIndex, step.isCorrect, numKP));
    }

    let masteryMap = new Map();
    try {
        const inputTensor = tensorflow.tensor3d([inputVecs], [1, inputVecs.length, numKP * 2]);
        const outputTensor = dktModel.predict(inputTensor);
        const outputData = await outputTensor.data();

        // 将输出映射回知识点 ID
        for (const [kpId, idx] of kpIndexMap) {
            masteryMap.set(kpId, Math.max(0.01, Math.min(0.99, outputData[idx])));
        }

        inputTensor.dispose();
        outputTensor.dispose();
    } catch (e) {
        console.error('[DKT] 推理失败，使用默认掌握度:', e.message);
        // fallback：返回空 Map，调用方会使用 student_knowledge_mastery 现有值
        return new Map();
    }

    return masteryMap;
}

/**
 * 批量训练 DKT 模型（从数据库答题历史构建训练序列）
 * @param {Object} db - SQLite 数据库实例
 * @returns {Promise<void>}
 */
async function trainModel(db) {
    const tensorflow = getTF();
    console.log('[DKT] 开始批量训练...');

    const kpIndexMap = await getKPIndexMap(db);
    const numKP = kpIndexMap.size;
    if (numKP === 0) return;

    if (!dktModel || numKnowledgePoints !== numKP) {
        await loadOrInitModel(numKP);
    }

    // 获取所有学生的答题历史（每个学生独立序列）
    const studentList = await new Promise((resolve, reject) => {
        db.all('SELECT id FROM students', (err, rows) => {
            if (err) return reject(err);
            resolve(rows.map(r => r.id));
        });
    });

    const allInputs = [];
    const allTargets = [];
    const MAX_SEQ_LEN = 50; // 训练时截断序列长度（避免内存过大）

    for (const studentId of studentList) {
        try {
            const sequence = await getStudentSequence(studentId, db);
            if (sequence.length < 3) continue; // 数据太少，跳过

            // 取最近 MAX_SEQ_LEN 条
            const trimmed = sequence.slice(-MAX_SEQ_LEN);

            // 构建训练对：输入序列[0..t-1]，目标为第 t 步涉及的知识点是否答对
            for (let t = 1; t < trimmed.length; t++) {
                const inputSeq = trimmed.slice(0, t).map(step => {
                    const kpIndex = kpIndexMap.get(step.kpIds[0]) ?? 0;
                    return encodeInteraction(kpIndex, step.isCorrect, numKP);
                });

                // 目标：下一步所有知识点的正确概率（稀疏标签：只有当前题目知识点有值）
                const target = new Array(numKP).fill(0);
                for (const kpId of trimmed[t].kpIds) {
                    const idx = kpIndexMap.get(kpId);
                    if (idx !== undefined) {
                        target[idx] = trimmed[t].isCorrect ? 1 : 0;
                    }
                }

                allInputs.push(inputSeq);
                allTargets.push(target);
            }
        } catch (e) {
            console.warn(`[DKT] 学生 ${studentId} 训练数据构建失败:`, e.message);
        }
    }

    if (allInputs.length === 0) {
        console.log('[DKT] 训练数据不足，跳过训练');
        return;
    }

    // 由于序列长度不一，逐条训练（小批量模拟）
    let totalLoss = 0;
    let trainedCount = 0;
    const batchSize = Math.min(allInputs.length, 32);

    for (let i = 0; i < allInputs.length; i += batchSize) {
        const batch = allInputs.slice(i, i + batchSize);
        const batchTargets = allTargets.slice(i, i + batchSize);

        // 找本批次最长序列，padding 到相同长度
        const maxLen = Math.max(...batch.map(s => s.length));
        const paddedBatch = batch.map(seq => {
            const padLen = maxLen - seq.length;
            const padded = [...seq];
            for (let p = 0; p < padLen; p++) {
                padded.unshift(new Array(numKP * 2).fill(0)); // 前填充零向量
            }
            return padded;
        });

        try {
            const xs = tensorflow.tensor3d(paddedBatch, [batch.length, maxLen, numKP * 2]);
            const ys = tensorflow.tensor2d(batchTargets, [batch.length, numKP]);

            const result = await dktModel.trainOnBatch(xs, ys);
            totalLoss += Array.isArray(result) ? result[0] : result;
            trainedCount++;

            xs.dispose();
            ys.dispose();
        } catch (e) {
            console.warn('[DKT] 批次训练失败:', e.message);
        }
    }

    console.log(`[DKT] 训练完成，批次数: ${trainedCount}，平均loss: ${(totalLoss / Math.max(trainedCount, 1)).toFixed(4)}`);

    // 保存模型
    try {
        await dktModel.save(MODEL_PATH);
        console.log('[DKT] 模型已保存至:', MODEL_SAVE_DIR);
    } catch (e) {
        console.error('[DKT] 模型保存失败:', e.message);
    }
}

/**
 * 增量触发训练：每 TRAIN_INTERVAL 次新答题触发一次后台训练
 * @param {Object} db - SQLite 数据库实例
 */
function triggerIncrementalTrain(db) {
    newAnswerCount++;
    if (newAnswerCount >= TRAIN_INTERVAL) {
        newAnswerCount = 0;
        // 异步后台训练，不阻塞答题流程
        setImmediate(() => {
            trainModel(db).catch(e => console.error('[DKT] 后台训练失败:', e.message));
        });
    }
}

module.exports = {
    loadOrInitModel,
    predictMastery,
    trainModel,
    triggerIncrementalTrain,
    encodeInteraction
};
