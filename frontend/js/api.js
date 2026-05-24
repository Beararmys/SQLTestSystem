// API工具类
// 自动检测API基础URL（支持局域网访问）
const API_BASE_URL = (() => {
  const hostname = window.location.hostname;
  const port = window.location.port || '3000';
  return `${window.location.protocol}//${hostname}:${port}/api`;
})();

class API {
    static async request(endpoint, options = {}) {
        const url = `${API_BASE_URL}${endpoint}`;
        const config = {
            headers: {
                'Content-Type': 'application/json',
                ...options.headers
            },
            ...options
        };

        if (config.body && typeof config.body === 'object') {
            config.body = JSON.stringify(config.body);
        }

        try {
            const response = await fetch(url, config);
            const data = await response.json();
            return data;
        } catch (error) {
            console.error('API请求错误:', error);
            return { success: false, message: '网络请求失败' };
        }
    }

    // 认证相关
    static async login(student_id, password) {
        const result = await this.request('/auth/login', {
            method: 'POST',
            body: { student_id, password }
        });
        // 登录成功时将 AI 配置缓存到本地，避免后续每次调用都走服务器
        if (result.success && result.ai_config) {
            Storage.setAIConfig(result.ai_config);
        }
        return result;
    }

    static async register(student_id, password, name, class_name) {
        return this.request('/auth/register', {
            method: 'POST',
            body: { student_id, password, name, class_name }
        });
    }

    // 答题相关
    static async getQuestion(questionId) {
        return this.request(`/exam/question/${questionId}`);
    }

    // 题目列表缓存（页面生命周期内只请求一次）
    static _questionsCache = null;
    static _questionsCacheTime = 0;
    static _QUESTIONS_CACHE_TTL = 60 * 1000; // 60秒

    static async getQuestions() {
        const now = Date.now();
        if (this._questionsCache && (now - this._questionsCacheTime) < this._QUESTIONS_CACHE_TTL) {
            return { success: true, data: this._questionsCache };
        }
        const result = await this.request('/exam/questions');
        if (result.success) {
            this._questionsCache = result.data;
            this._questionsCacheTime = Date.now();
        }
        return result;
    }

    static async submitAnswer(data) {
        return this.request('/exam/submit', {
            method: 'POST',
            body: data
        });
    }

    // 推荐相关
    static async getRecommendations(student_id) {
        return this.request(`/recommend/recommendations/${student_id}`);
    }

    static async recordRecommendation(student_id, recommended_questions, selected_question_id, enter_timestamp, leave_timestamp, question_appear_timestamp) {
        return this.request('/recommend/recommendations/record', {
            method: 'POST',
            body: { student_id, recommended_questions, selected_question_id, enter_timestamp, leave_timestamp, question_appear_timestamp }
        });
    }

    // 分析相关
    static async getHeatmap(student_id) {
        return this.request(`/analysis/heatmap/${student_id}`);
    }

    static async getHistory(student_id, limit = 50) {
        return this.request(`/analysis/history/${student_id}?limit=${limit}`);
    }

    static async getChapterStats(student_id) {
        return this.request(`/analysis/chapter-stats/${student_id}`);
    }

    static async getLeaderboard(class_name = null) {
        const endpoint = class_name 
            ? `/analysis/leaderboard?class_name=${encodeURIComponent(class_name)}`
            : '/analysis/leaderboard';
        return this.request(endpoint);
    }

    // 教师相关API
    static async getTeacherQuestions() {
        return this.request('/teacher/questions');
    }

    static async getTeacherQuestion(questionId) {
        return this.request(`/teacher/question/${questionId}`);
    }

    static async updateTeacherQuestion(questionId, questionData) {
        return this.request(`/teacher/question/${questionId}`, {
            method: 'PUT',
            body: questionData
        });
    }

    static async deleteTeacherQuestion(questionId) {
        return this.request(`/teacher/question/${questionId}`, {
            method: 'DELETE'
        });
    }

    static async createTeacherQuestion(questionData) {
        return this.request('/teacher/question', {
            method: 'POST',
            body: questionData
        });
    }

    static async testTeacherQuestion(question_id, sql_statement) {
        return this.request('/teacher/test-question', {
            method: 'POST',
            body: { question_id, sql_statement }
        });
    }

    static async getKnowledgePoints() {
        return this.request('/teacher/knowledge-points');
    }
}

// 本地存储工具
class Storage {
    static setUser(user) {
        localStorage.setItem('user', JSON.stringify(user));
    }

    static getUser() {
        const userStr = localStorage.getItem('user');
        return userStr ? JSON.parse(userStr) : null;
    }

    static clearUser() {
        localStorage.removeItem('user');
        localStorage.removeItem('ai_config');
    }

    // AI 配置缓存（登录时写入，登出时清除）
    static setAIConfig(config) {
        localStorage.setItem('ai_config', JSON.stringify(config));
    }

    static getAIConfig() {
        const str = localStorage.getItem('ai_config');
        return str ? JSON.parse(str) : null;
    }

    static clearAIConfig() {
        localStorage.removeItem('ai_config');
    }
}
