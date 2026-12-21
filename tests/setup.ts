// Test env: in-memory DB, fixed secrets, MCP pointed at the local fake server.
process.env.SESSION_SECRET = 'test-secret-'.padEnd(40, 'x');
process.env.DATABASE_FILE = ':memory:';
process.env.ADMIN_TOKEN = 'admin-test-token';
process.env.SWIGGY_MCP_BASE = process.env.SWIGGY_MCP_BASE || 'http://127.0.0.1:4799';
process.env.GEMINI_API_KEY = '';
