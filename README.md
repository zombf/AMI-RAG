# Minimal AI Chatbot (Groq)

This is a minimal, multi-chat frontend wired to a tiny Node backend using the Groq API. The backend exposes `/api/chat/complete` that the frontend calls to get responses.

## Prerequisites
- Node.js 18+
- A Groq API key: set `GROQ_API_KEY`

## Install & Run
```bash
# from the project root
npm install
export GROQ_API_KEY=YOUR_KEY_HERE
npm start
```
Now open `http://localhost:3000` in your browser.

On Windows PowerShell, set the env var with:
```powershell
$env:GROQ_API_KEY="YOUR_KEY_HERE"
npm start
```

## How it works
- Frontend files: `index.html`, `styles.css`, `script.js`
- Backend: `server.js` serves static files and handles `/api/chat/complete`
- The backend uses `groq-sdk`:
  - Model: `openai/gpt-oss-20b`
  - Minimal prompt: system + user message

## Extend
- Conversation history: send the whole message list from the frontend and pass it to Groq.
- Auth: add an `Authorization` header check in the backend.
- File uploads: add a new `/api/documents/upload` endpoint and store doc metadata; pass doc ids in the chat payload.
