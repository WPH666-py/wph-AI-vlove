const express = require('express');
const cors = require('cors');
const mysql = require('mysql2/promise');
const redis = require('redis');
const path = require('path');

const app = express();
const PORT = 3002;

// 中间件
app.use(cors());
app.use(express.json());
app.use(express.static('.'));

// 数据库配置
const dbConfig = {
    mysql: {
        host: '118.190.201.228',
        port: 3306,
        user: 'sql-ai-vlove',
        password: 'MGy4XZrNb3fw5PfS',
        database: 'sql-ai-vlove'
    },
    redis: {
        host: '118.190.201.228',
        port: 6379,
        password: 'sql-rds'
    }
};

let mysqlPool;
let redisClient;

// 初始化数据库连接
async function initializeDatabase() {
    try {
        // MySQL连接
        mysqlPool = mysql.createPool({
            ...dbConfig.mysql,
            connectionLimit: 10,
            acquireTimeout: 60000,
            timeout: 60000
        });

        // 测试MySQL连接
        const connection = await mysqlPool.getConnection();
        console.log('MySQL连接成功');
        connection.release();

        // Redis连接
        redisClient = redis.createClient({
            socket: {
                host: dbConfig.redis.host,
                port: dbConfig.redis.port
            },
            password: dbConfig.redis.password
        });

        redisClient.on('error', (err) => {
            console.error('Redis连接错误:', err);
        });

        await redisClient.connect();
        console.log('Redis连接成功');

        // 初始化数据表
        await initializeTables();
        
    } catch (error) {
        console.error('数据库初始化失败:', error);
        throw error;
    }
}

// 初始化数据表
async function initializeTables() {
    try {
        // 创建对话表
        const createConversationsTable = `
            CREATE TABLE IF NOT EXISTS conversations (
                id INT AUTO_INCREMENT PRIMARY KEY,
                session_id VARCHAR(255) NOT NULL,
                user_message TEXT NOT NULL,
                ai_response TEXT NOT NULL,
                thinking_mode BOOLEAN DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                INDEX idx_session_id (session_id),
                INDEX idx_created_at (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `;

        // 创建会话表
        const createSessionsTable = `
            CREATE TABLE IF NOT EXISTS sessions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                session_id VARCHAR(255) UNIQUE NOT NULL,
                title VARCHAR(500) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                INDEX idx_updated_at (updated_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
        `;

        await mysqlPool.execute(createConversationsTable);
        await mysqlPool.execute(createSessionsTable);
        
        console.log('数据表初始化完成');
    } catch (error) {
        console.error('数据表初始化失败:', error);
        throw error;
    }
}

// 生成唯一ID
function generateId() {
    return Date.now().toString(36) + Math.random().toString(36).substr(2);
}

// 保存对话到数据库
async function saveConversation(sessionId, userMessage, aiResponse, thinkingMode) {
    try {
        // 保存到MySQL
        const [result] = await mysqlPool.execute(
            'INSERT INTO conversations (session_id, user_message, ai_response, thinking_mode) VALUES (?, ?, ?, ?)',
            [sessionId, userMessage, aiResponse, thinkingMode]
        );

        // 更新会话标题（使用用户消息的前20个字符）
        const title = userMessage.substring(0, 20) + (userMessage.length > 20 ? '...' : '');
        await mysqlPool.execute(
            'INSERT INTO sessions (session_id, title) VALUES (?, ?) ON DUPLICATE KEY UPDATE title = ?, updated_at = CURRENT_TIMESTAMP',
            [sessionId, title, title]
        );

        // 缓存到Redis（1小时过期）
        const cacheKey = `conversation:${sessionId}:latest`;
        await redisClient.setEx(cacheKey, 3600, JSON.stringify({
            userMessage,
            aiResponse,
            thinkingMode,
            timestamp: new Date().toISOString()
        }));

        console.log('对话保存成功，ID:', result.insertId);
        return result.insertId;
    } catch (error) {
        console.error('保存对话失败:', error);
        throw error;
    }
}

// 获取对话历史
async function getConversationHistory(sessionId) {
    try {
        // 先从Redis缓存获取
        const cacheKey = `conversation:${sessionId}:history`;
        const cachedHistory = await redisClient.get(cacheKey);
        
        if (cachedHistory) {
            return JSON.parse(cachedHistory);
        }

        // 缓存未命中，从MySQL获取
        const [rows] = await mysqlPool.execute(
            'SELECT user_message, ai_response, thinking_mode, created_at FROM conversations WHERE session_id = ? ORDER BY created_at ASC',
            [sessionId]
        );

        // 缓存到Redis（30分钟过期）
        await redisClient.setEx(cacheKey, 1800, JSON.stringify(rows));

        return rows;
    } catch (error) {
        console.error('获取对话历史失败:', error);
        throw error;
    }
}

// 获取会话列表
async function getSessions() {
    try {
        const [rows] = await mysqlPool.execute(
            'SELECT session_id as id, title, updated_at as last_updated FROM sessions ORDER BY updated_at DESC LIMIT 50'
        );
        return rows;
    } catch (error) {
        console.error('获取会话列表失败:', error);
        throw error;
    }
}

// API路由

// 保存对话
app.post('/api/conversations', async (req, res) => {
    try {
        const { session_id, user_message, ai_response, thinking_mode } = req.body;
        
        if (!session_id || !user_message || !ai_response) {
            return res.status(400).json({ error: '缺少必要参数' });
        }

        const conversationId = await saveConversation(session_id, user_message, ai_response, thinking_mode || false);
        
        res.json({
            success: true,
            conversation_id: conversationId,
            message: '对话保存成功'
        });
        
    } catch (error) {
        console.error('保存对话API错误:', error);
        res.status(500).json({ error: '保存对话失败' });
    }
});

// 获取对话历史
app.get('/api/conversations/:session_id', async (req, res) => {
    try {
        const { session_id } = req.params;
        
        const history = await getConversationHistory(session_id);
        
        res.json({
            success: true,
            data: history
        });
        
    } catch (error) {
        console.error('获取对话历史API错误:', error);
        res.status(500).json({ error: '获取对话历史失败' });
    }
});

// 获取会话列表
app.get('/api/sessions', async (req, res) => {
    try {
        const sessions = await getSessions();
        
        res.json({
            success: true,
            data: sessions
        });
        
    } catch (error) {
        console.error('获取会话列表API错误:', error);
        res.status(500).json({ error: '获取会话列表失败' });
    }
});

// 创建新会话
app.post('/api/sessions', async (req, res) => {
    try {
        const sessionId = generateId();
        
        await mysqlPool.execute(
            'INSERT INTO sessions (session_id, title) VALUES (?, ?)',
            [sessionId, '新对话']
        );
        
        res.json({
            success: true,
            session_id: sessionId,
            title: '新对话'
        });
        
    } catch (error) {
        console.error('创建会话API错误:', error);
        res.status(500).json({ error: '创建会话失败' });
    }
});

// 健康检查
app.get('/api/health', async (req, res) => {
    try {
        // 检查MySQL连接
        await mysqlPool.execute('SELECT 1');
        
        // 检查Redis连接
        await redisClient.ping();
        
        res.json({
            status: 'healthy',
            timestamp: new Date().toISOString(),
            database: 'connected'
        });
        
    } catch (error) {
        res.status(500).json({
            status: 'unhealthy',
            timestamp: new Date().toISOString(),
            error: error.message
        });
    }
});

// 根路径重定向到前端页面
app.get('/', (req, res) => {
    res.redirect('/ai页面.html');
});

// 启动服务器
async function startServer() {
    try {
        await initializeDatabase();
        
        app.listen(PORT, () => {
            console.log(`AI-Vlove 服务器运行在端口 ${PORT}`);
            console.log(`本地访问: http://localhost:${PORT}`);
            console.log('数据库连接状态: 正常');
        });
        
    } catch (error) {
        console.error('服务器启动失败:', error);
        process.exit(1);
    }
}

// 优雅关闭
process.on('SIGINT', async () => {
    console.log('\n正在关闭服务器...');
    
    if (redisClient) {
        await redisClient.quit();
    }
    
    if (mysqlPool) {
        await mysqlPool.end();
    }
    
    console.log('服务器已关闭');
    process.exit(0);
});

// 启动服务器
startServer();