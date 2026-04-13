// GLM-4 API调用封装 - 带请求队列控制
const GLM4_API = {
    // API配置
    API_KEY: 'e9e57eef4b0e4cdc98a204eedebd55c3.2XdxS9N6Ldy8m5PE',
    BASE_URL: 'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    MODEL: 'GLM-4-Flash',
    
    // 请求队列配置
    MAX_CONCURRENT: 200, // GLM-4-Flash支持200并发
    requestQueue: [],
    activeRequests: 0,
    
    // 发送消息到GLM-4 API - 基础对话模式
    async sendMessage(message) {
        return await this.enqueueRequest(() => this._sendMessage(message));
    },
    
    // 深度思考模式
    async sendMessageWithThinking(message) {
        return await this.enqueueRequest(() => this._sendMessageWithThinking(message));
    },
    
    // 请求队列管理
    async enqueueRequest(requestFn) {
        return new Promise((resolve, reject) => {
            const request = {
                fn: requestFn,
                resolve,
                reject,
                timestamp: Date.now()
            };
            
            this.requestQueue.push(request);
            this.processQueue();
        });
    },
    
    async processQueue() {
        // 如果已达到最大并发数或队列为空，则停止处理
        if (this.activeRequests >= this.MAX_CONCURRENT || this.requestQueue.length === 0) {
            return;
        }
        
        // 从队列中取出请求
        const request = this.requestQueue.shift();
        this.activeRequests++;
        
        try {
            const result = await request.fn();
            request.resolve(result);
        } catch (error) {
            request.reject(error);
        } finally {
            this.activeRequests--;
            // 继续处理队列中的下一个请求
            setTimeout(() => this.processQueue(), 0);
        }
    },
    
    // 获取队列状态
    getQueueStatus() {
        return {
            queueLength: this.requestQueue.length,
            activeRequests: this.activeRequests,
            maxConcurrent: this.MAX_CONCURRENT,
            estimatedWaitTime: this.estimateWaitTime()
        };
    },
    
    // 估算等待时间（毫秒）
    estimateWaitTime() {
        if (this.requestQueue.length === 0) return 0;
        
        // 假设每个请求平均处理时间2秒
        const avgProcessingTime = 2000;
        const requestsAhead = this.requestQueue.length;
        const availableSlots = this.MAX_CONCURRENT - this.activeRequests;
        
        if (availableSlots > 0) {
            return Math.ceil(requestsAhead / availableSlots) * avgProcessingTime;
        } else {
            return requestsAhead * avgProcessingTime / this.MAX_CONCURRENT;
        }
    },
    
    // 获取温度参数
    getTemperature() {
        // 从localStorage获取温度值，默认为1.0
        const temperature = localStorage.getItem('aiTemperature') || '1.0';
        return parseFloat(temperature);
    },
    
    // 实际的API调用方法
    async _sendMessage(message) {
        const temperature = this.getTemperature();
        const response = await fetch(this.BASE_URL, {
            method: 'POST',
            mode: 'cors',
            headers: {
                'Authorization': `Bearer ${this.API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: this.MODEL,
                messages: [
                    {
                        role: 'system',
                        content: '你是一个有用的AI助手。'
                    },
                    {
                        role: 'user',
                        content: message
                    }
                ],
                stream: false,
                temperature: temperature
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(`HTTP error! status: ${response.status}, message: ${errorData.error?.message || errorData.message || '未知错误'}`);
        }

        const data = await response.json();
        return data.choices[0].message.content;
    },
    
    async _sendMessageWithThinking(message) {
        const temperature = this.getTemperature();
        const response = await fetch(this.BASE_URL, {
            method: 'POST',
            mode: 'cors',
            headers: {
                'Authorization': `Bearer ${this.API_KEY}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: this.MODEL,
                messages: [
                    {
                        role: 'system',
                        content: '你是一个有用的AI助手，请进行深度思考后回答。'
                    },
                    {
                        role: 'user',
                        content: message
                    }
                ],
                stream: false,
                temperature: temperature,
                thinking: { type: 'enabled' }
            })
        });

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(`HTTP error! status: ${response.status}, message: ${errorData.error?.message || errorData.message || '未知错误'}`);
        }

        const data = await response.json();
        return data.choices[0].message.content;
    },
    
    // 延迟函数
    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    },
    
    // 测试API连接
    async testConnection() {
        try {
            const response = await this.sendMessage('你好');
            return { success: true, response: response };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }
};

// 导出API对象
if (typeof module !== 'undefined' && module.exports) {
    module.exports = GLM4_API;
} else {
    window.GLM4_API = GLM4_API;
}