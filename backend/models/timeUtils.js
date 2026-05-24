/**
 * 时间工具模块 - 解决SQLite时区问题
 * 所有时间操作都使用北京时间（UTC+8）
 */

class TimeUtils {
    /**
     * 获取当前北京时间（UTC+8）
     * @returns {string} 格式：YYYY-MM-DD HH:MM:SS
     */
    static getLocalDateTime() {
        const now = new Date();
        // 转换为北京时间（UTC+8）
        const beijingTime = new Date(now.getTime() + (8 * 60 * 60 * 1000));
        // 格式化为SQLite兼容的字符串
        return beijingTime.toISOString()
            .replace('T', ' ')
            .substring(0, 19);
    }

    /**
     * 将UTC时间字符串转换为北京时间
     * @param {string} utcTimeString - UTC时间字符串（YYYY-MM-DD HH:MM:SS）
     * @returns {string} 北京时间字符串
     */
    static utcToLocal(utcTimeString) {
        if (!utcTimeString) return '';
        
        try {
            // 处理不同的时间格式
            let date;
            if (utcTimeString.includes('T')) {
                // ISO格式：2023-12-28T07:30:00.000Z
                date = new Date(utcTimeString);
            } else {
                // SQLite格式：2023-12-28 07:30:00
                // 添加'Z'表示UTC时间
                date = new Date(utcTimeString.replace(' ', 'T') + 'Z');
            }
            
            // 转换为北京时间（UTC+8）
            const localDate = new Date(date.getTime() + (8 * 60 * 60 * 1000));
            return localDate.toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        } catch (error) {
            console.error('时间转换错误:', error, '原始时间:', utcTimeString);
            return utcTimeString; // 返回原始时间
        }
    }

    /**
     * 将本地时间字符串转换为UTC时间（用于存储）
     * @param {string} localTimeString - 本地时间字符串
     * @returns {string} UTC时间字符串
     */
    static localToUtc(localTimeString) {
        if (!localTimeString) return '';
        
        try {
            let date;
            if (localTimeString.includes('T')) {
                date = new Date(localTimeString);
            } else {
                date = new Date(localTimeString.replace(' ', 'T'));
            }
            
            // 转换为UTC时间（减去8小时）
            const utcDate = new Date(date.getTime() - (8 * 60 * 60 * 1000));
            return utcDate.toISOString()
                .replace('T', ' ')
                .substring(0, 19);
        } catch (error) {
            console.error('UTC时间转换错误:', error);
            return localTimeString;
        }
    }

    /**
     * 获取当前时间戳（毫秒）
     * @returns {number} 当前时间戳
     */
    static getCurrentTimestamp() {
        return Date.now();
    }

    /**
     * 格式化时间为中文显示
     * @param {string} dateTimeString - 时间字符串
     * @returns {string} 格式化后的时间
     */
    static formatForDisplay(dateTimeString) {
        if (!dateTimeString) return '';
        
        try {
            let date;
            if (dateTimeString.includes('T')) {
                date = new Date(dateTimeString);
            } else {
                // 尝试解析为本地时间
                date = new Date(dateTimeString.replace(' ', 'T'));
            }
            
            return date.toLocaleString('zh-CN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            });
        } catch (error) {
            console.error('时间格式化错误:', error);
            return dateTimeString;
        }
    }

    /**
     * 格式化时间为简短显示（仅时间）
     * @param {string} dateTimeString - 时间字符串
     * @returns {string} 简短时间格式
     */
    static formatTimeShort(dateTimeString) {
        if (!dateTimeString) return '';
        
        try {
            let date;
            if (dateTimeString.includes('T')) {
                date = new Date(dateTimeString);
            } else {
                date = new Date(dateTimeString.replace(' ', 'T'));
            }
            
            return date.toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                hour12: false
            });
        } catch (error) {
            return dateTimeString;
        }
    }

    /**
     * 格式化时间为日期显示
     * @param {string} dateTimeString - 时间字符串
     * @returns {string} 日期格式
     */
    static formatDate(dateTimeString) {
        if (!dateTimeString) return '';
        
        try {
            let date;
            if (dateTimeString.includes('T')) {
                date = new Date(dateTimeString);
            } else {
                date = new Date(dateTimeString.replace(' ', 'T'));
            }
            
            return date.toLocaleDateString('zh-CN', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            });
        } catch (error) {
            return dateTimeString;
        }
    }

    /**
     * 检查时间字符串是否是UTC时间（比本地时间晚8小时）
     * @param {string} timeString - 时间字符串
     * @returns {boolean} 是否是UTC时间
     */
    static isUtcTime(timeString) {
        if (!timeString) return false;
        
        try {
            let date;
            if (timeString.includes('T')) {
                date = new Date(timeString);
            } else {
                date = new Date(timeString.replace(' ', 'T'));
            }
            
            const now = new Date();
            // 如果时间比当前时间晚8小时左右，可能是UTC时间
            const diffHours = (now - date) / (1000 * 60 * 60);
            return Math.abs(diffHours - 8) < 1; // 允许1小时误差
        } catch (error) {
            return false;
        }
    }

    /**
     * 获取SQLite本地时间函数表达式
     * @returns {string} SQLite本地时间函数
     */
    static getSqliteLocalTimeFunction() {
        return "datetime('now', 'localtime')";
    }

    /**
     * 获取SQLite UTC时间函数表达式
     * @returns {string} SQLite UTC时间函数
     */
    static getSqliteUtcTimeFunction() {
        return "datetime('now')";
    }
}

module.exports = TimeUtils;
