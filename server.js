const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

// --- Configuration ---
// --- Configuration ---
const PORT = 3002;
const ENV_PATH = path.join(__dirname, 'assets', '.env');

// --- Load API Key ---
let apiKey = '';
try {
    if (fs.existsSync(ENV_PATH)) {
        const envContent = fs.readFileSync(ENV_PATH, 'utf8');
        // Look for various possible key names
        const match = envContent.match(/(?:GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLEAISTUDIO_API_KEY|DEEPSEEK_API_KEY)=(.*)/);
        if (match) {
            apiKey = match[1].trim();
            console.log('✅ API Key loaded');
        } else {
            console.warn('⚠️ API Key not found in .env');
        }
    } else {
        console.warn('⚠️ assets/.env file not found');
    }
} catch (err) {
    console.error('Error reading .env:', err);
}

// --- Server ---
const server = http.createServer((req, res) => {
    console.log(`${req.method} ${req.url}`);

    // CORS Headers
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
    }

    if (req.url === '/api/chat' && req.method === 'POST') {
        handleChatRequest(req, res);
        return;
    }

    // Static Files
    let filePath = path.join(__dirname, req.url === '/' ? 'index.html' : req.url);
    const extname = path.extname(filePath);
    let contentType = 'text/html';
    const mimeTypes = {
        '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
        '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpg',
        '.wav': 'audio/wav', '.ico': 'image/x-icon'
    };
    contentType = mimeTypes[extname] || 'application/octet-stream';

    fs.readFile(filePath, (error, content) => {
        if (error) {
            if (error.code === 'ENOENT') {
                res.writeHead(404);
                res.end('404 File Not Found');
            } else {
                res.writeHead(500);
                res.end('500 Internal Server Error: ' + error.code);
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

// --- Chat Request Handler (Gemini Adapter) ---
function handleChatRequest(req, res) {
    if (!apiKey) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'API Key missing. Please add GEMINI_API_KEY (or DEEPSEEK_API_KEY) to assets/.env' }));
        return;
    }

    let body = '';
    req.on('data', chunk => { body += chunk.toString(); });
    req.on('end', () => {
        try {
            const userPayload = JSON.parse(body);

            // 1. Construct System and User Prompts
            const systemPrompt = `You are ${userPayload.doctorName || 'Dr. AI'}, a psychiatrist. 
            Patient: ${userPayload.patientInfo || 'Unknown'}.
            Language: Hindi/Urdu. Reply in Hindi (Devanagari or Roman) or Urdu.
            Keep response short (max 2 sentences), supportive, and professional.`;

            const userMessage = userPayload.message;

            // 2. Prepare Payload for Gemini (v1beta)
            const geminiPayload = JSON.stringify({
                contents: [{
                    parts: [{ text: userMessage }]
                }],
                systemInstruction: {
                    parts: [{ text: systemPrompt }]
                }
            });

            // 3. Send Request to Google Gemini
            const apiReq = https.request(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${apiKey}`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                }
            }, (apiRes) => {
                let apiData = '';
                apiRes.on('data', chunk => { apiData += chunk; });
                apiRes.on('end', () => {
                    try {
                        const responseJson = JSON.parse(apiData);

                        // Handle Gemini Errors
                        if (responseJson.error) {
                            res.writeHead(400, { 'Content-Type': 'application/json' });
                            res.end(JSON.stringify({ error: responseJson.error.message || "Gemini API Error" }));
                            return;
                        }

                        // Extract text
                        const aiText = responseJson.candidates?.[0]?.content?.parts?.[0]?.text || "I am sorry, I couldn't understand that.";

                        // Send back as a standard object the frontend expects
                        const unifiedResponse = {
                            choices: [{
                                message: { content: aiText }
                            }]
                        };

                        res.writeHead(200, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify(unifiedResponse));

                    } catch (e) {
                        console.error('Response Parse Error:', e);
                        res.writeHead(502, { 'Content-Type': 'application/json' });
                        res.end(JSON.stringify({ error: 'Failed to process AI response' }));
                    }
                });
            });

            apiReq.on('error', (e) => {
                console.error('API Request Error:', e);
                res.writeHead(502, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'Failed to connect to AI provider.' }));
            });

            apiReq.write(geminiPayload);
            apiReq.end();

        } catch (e) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Invalid JSON request' }));
        }
    });
}

server.listen(PORT, () => {
    console.log(`\n🚀 Server running at http://localhost:${PORT}/`);
    console.log(`ℹ️  Run this server using: node server.js`);
    console.log(`ℹ️  Stop existing 'npx serve' if it's running.\n`);
});
