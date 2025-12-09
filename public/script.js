// Minimal multi-chat AI chatbot frontend

const state = {
  chats: [], // { id, title, messages: [{role:'user'|'assistant', content:string}], createdAt }
  activeChatId: null,
};

// Helpers
const el = (id) => document.getElementById(id);
const chatListEl = el('chatList');
const messagesEl = el('messages');
const chatTitleEl = el('chatTitle');
const newChatBtn = el('newChatBtn');
const inputForm = el('inputForm');
const userInput = el('userInput');
const notificationArea = el('notificationArea');

// Track active notifications by filename to prevent duplicates
const activeNotifications = new Map();

// Socket.IO client
let socket = null;
function initSocket() {
  try {
    socket = io();
    socket.on('connect', () => {
      console.log('Connected to server for processing updates');
    });
    
    socket.on('processing-status', (payload) => {
      const { filename, status, message, progress } = payload || {};
      showNotification({
        id: `processing-${filename}`,
        title: `Processing: ${filename}`,
        message: message || status,
        type: 'processing',
        progress: typeof progress === 'number' ? progress : null,
      });
    });
    
    socket.on('processing-complete', (payload) => {
      const { filename, message, result } = payload || {};
      // Remove the processing notification
      removeNotification(`processing-${filename}`);
      // Show completion notification
      showNotification({
        id: `complete-${filename}-${Date.now()}`,
        title: `Completed: ${filename}`,
        message: message || 'Processing complete',
        type: 'success',
        autoCloseMs: 6000,
      });
    });
    
    socket.on('processing-error', (payload) => {
      const { filename, message } = payload || {};
      // Remove the processing notification
      removeNotification(`processing-${filename}`);
      // Show error notification
      showNotification({
        id: `error-${filename}-${Date.now()}`,
        title: `Error: ${filename}`,
        message: message || 'Processing failed',
        type: 'error',
        autoCloseMs: 8000,
      });
    });
  } catch (err) {
    console.warn('Socket.IO not available:', err);
  }
}

function removeNotification(id) {
  if (!id) return;
  const existing = activeNotifications.get(id);
  if (existing) {
    existing.container.classList.add('closing');
    setTimeout(() => existing.container.remove(), 300);
    activeNotifications.delete(id);
  }
}

function showNotification({ id, title, message, type = 'processing', progress = null, autoCloseMs = null }) {
  if (!notificationArea) return;
  
  // Check if notification with this ID already exists
  if (id && activeNotifications.has(id)) {
    const existing = activeNotifications.get(id);
    
    // Update existing notification
    const bodyEl = existing.container.querySelector('.notification-body');
    if (bodyEl) bodyEl.textContent = message || '';
    
    // Update progress bar if exists
    if (typeof progress === 'number') {
      let progressBar = existing.container.querySelector('.notification-progress-bar');
      if (progressBar) {
        progressBar.style.width = `${Math.max(0, Math.min(100, progress))}%`;
      }
    }
    return;
  }
  
  // Create new notification
  const container = document.createElement('div');
  container.className = `notification ${type}`;
  
  const header = document.createElement('div');
  header.className = 'notification-header';
  const titleEl = document.createElement('div');
  titleEl.className = 'notification-title';
  titleEl.textContent = title || 'Notification';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'notification-close';
  closeBtn.textContent = '×';
  closeBtn.onclick = () => {
    container.classList.add('closing');
    setTimeout(() => {
      container.remove();
      if (id) activeNotifications.delete(id);
    }, 300);
  };
  header.appendChild(titleEl);
  header.appendChild(closeBtn);
  
  const body = document.createElement('div');
  body.className = 'notification-body';
  body.textContent = message || '';
  
  container.appendChild(header);
  container.appendChild(body);
  
  if (typeof progress === 'number') {
    const progressBar = document.createElement('div');
    progressBar.className = 'notification-progress';
    const bar = document.createElement('div');
    bar.className = 'notification-progress-bar';
    bar.style.width = `${Math.max(0, Math.min(100, progress))}%`;
    progressBar.appendChild(bar);
    container.appendChild(progressBar);
  }
  
  notificationArea.appendChild(container);
  
  // Track this notification if it has an ID
  if (id) {
    activeNotifications.set(id, { container, titleEl, body });
  }
  
  if (autoCloseMs) {
    setTimeout(() => closeBtn.click(), autoCloseMs);
  }
}

function createChat(title = 'Untitled Chat') {
  const id = crypto.randomUUID();
  const chat = { id, title, messages: [], createdAt: Date.now() };
  state.chats.unshift(chat);
  state.activeChatId = id;
  renderChatList();
  renderActiveChat();
}

function setActiveChat(id) {
  state.activeChatId = id;
  renderChatList();
  renderActiveChat();
}

function getActiveChat() {
  return state.chats.find(c => c.id === state.activeChatId) || null;
}

function renderChatList() {
  chatListEl.innerHTML = '';
  state.chats.forEach(chat => {
    const li = document.createElement('li');
    li.className = 'chat-item' + (chat.id === state.activeChatId ? ' active' : '');
    li.onclick = () => setActiveChat(chat.id);

    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = chat.title;

    const badge = document.createElement('div');
    badge.className = 'badge';
    badge.textContent = new Date(chat.createdAt).toLocaleTimeString();

    li.appendChild(title);
    li.appendChild(badge);
    chatListEl.appendChild(li);
  });
}

function renderActiveChat() {
  const chat = getActiveChat();
  messagesEl.innerHTML = '';
  chatTitleEl.textContent = chat ? chat.title : 'No Chat';

  if (!chat) return;

  chat.messages.forEach(msg => {
    const row = document.createElement('div');
    row.className = `message ${msg.role}`;

    const role = document.createElement('div');
    role.className = 'role';
    role.textContent = msg.role;

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    
    // Render markdown for assistant messages, plain text for user messages
    if (msg.role === 'assistant' && typeof marked !== 'undefined') {
      try {
        bubble.innerHTML = marked.parse(msg.content);
      } catch (e) {
        bubble.textContent = msg.content;
      }
    } else {
      bubble.textContent = msg.content;
    }

    row.appendChild(role);
    row.appendChild(bubble);
    messagesEl.appendChild(row);
  });

  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function addMessage(role, content) {
  const chat = getActiveChat();
  if (!chat) return;
  chat.messages.push({ role, content });
  renderActiveChat();
}

// === BACKEND INTERACTION AREA (HIGHLIGHTED) ===
// Replace `API_BASE` and the fetch body format to match your backend.
// The function below demonstrates how the frontend would call the backend
// for assistant responses. Integrate auth headers, conversation IDs, and
// document references here.
const API_BASE = '/api'; // e.g., 'https://your-backend.example.com/api'
async function requestAssistantResponse(chatId, userMessage) {
  // IMPORTANT: Align this payload with your backend contract.
  const chat = getActiveChat();
  const queryCollectionEl = el('queryCollection');
  const collection = queryCollectionEl ? queryCollectionEl.value.trim() : 'all';
  
  const payload = {
    chatId,
    question: userMessage,
    message: userMessage,
    // include conversation history for better results
    messages: chat ? chat.messages.map(m => ({ role: m.role, content: m.content })) : [],
    // Add collection for RAG queries
    collection: collection === 'all' ? null : collection,
  };

  try {
    // Use RAG endpoint if documents are uploaded, otherwise use regular chat
    const endpoint = collection && collection !== 'all' ? '/chat/rag' : '/chat/rag';
    const res = await fetch(`${API_BASE}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 'Authorization': 'Bearer <token>', // if needed
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Backend error ${res.status}: ${text}`);
    }

    // Expected response shape:
    // { reply: string, chatId?: string, title?: string }
    const data = await res.json();
    return data.reply ?? '';
  } catch (err) {
    console.error('Backend request failed:', err);
    return 'Sorry, the assistant is unavailable right now.';
  }
}
// === END BACKEND INTERACTION AREA ===

// --- Optional: Streaming version using SSE ---
async function streamAssistantResponse(userMessage) {
  const chat = getActiveChat();
  if (!chat) return;
  const history = chat.messages.map(m => ({ role: m.role, content: m.content }));
  const messages = [
    { role: 'system', content: 'You are a helpful AI assistant.' },
    ...history,
    { role: 'user', content: userMessage },
  ];

  const resp = await fetch(`${API_BASE}/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages }),
  });

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let assistantText = '';
  addMessage('assistant', ''); // create empty assistant bubble to append into

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });

    // SSE: lines like `data: {"token":"..."}`
    const lines = chunk.split(/\r?\n/).filter(Boolean);
    for (const line of lines) {
      if (line.startsWith('data: ')) {
        try {
          const obj = JSON.parse(line.slice(6));
          if (obj.token) {
            assistantText += obj.token;
            // update last assistant message
            const chat = getActiveChat();
            const last = chat.messages[chat.messages.length - 1];
            if (last && last.role === 'assistant') {
              last.content = assistantText;
              renderActiveChat();
            }
          }
        } catch (_) {}
      }
    }
  }
}

// Input handling
inputForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = userInput.value.trim();
  if (!text) return;
  userInput.value = '';

  // Add user message immediately
  addMessage('user', text);

  const chat = getActiveChat();
  if (!chat) return;

  // Choose streaming or non-streaming; streaming gives live tokens
  // await streamAssistantResponse(text);
  const reply = await requestAssistantResponse(chat.id, text);
  addMessage('assistant', reply);
});

newChatBtn.addEventListener('click', () => {
  const title = prompt('Enter chat name:', 'Untitled Chat');
  if (title !== null) {
    createChat(title.trim() || 'Untitled Chat');
  }
});

// Document upload handling
const uploadBtn = el('uploadBtn');
const fileInput = el('fileInput');
const docListEl = el('docList');
const uploadCollectionEl = el('uploadCollection');
const addCollectionBtn = el('addCollectionBtn');

uploadBtn.addEventListener('click', () => {
  fileInput.click();
});

fileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  if (!file.name.toLowerCase().endsWith('.pdf')) {
    alert('Please select a PDF file');
    return;
  }

  const formData = new FormData();
  formData.append('document', file);
  
  // Add collection name to the upload
  const collection = uploadCollectionEl.value.trim() || 'default';
  formData.append('collection', collection);

  try {
    const res = await fetch(`${API_BASE}/upload`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Upload failed: ${text}`);
    }

    const data = await res.json();
    alert(`Document "${data.filename}" uploaded to collection "${collection}"!`);
    loadDocuments();
    loadCollections(); // Refresh collection list
  } catch (err) {
    console.error('Upload error:', err);
    alert('Failed to upload document');
  }

  fileInput.value = ''; // Reset input
});

// Load and display uploaded documents
async function loadDocuments() {
  try {
    // Load documents for the selected collection
    const selected = uploadCollectionEl ? uploadCollectionEl.value : 'default';
    const res = await fetch(`${API_BASE}/collections/${encodeURIComponent(selected)}/documents`);
    if (!res.ok) return;

    const docs = await res.json();
    docListEl.innerHTML = '';

    // docs from vector store contain {documentId, filename, chunkCount}
    docs.forEach(doc => {
      const li = document.createElement('li');
      li.className = 'doc-item';

      const meta = document.createElement('div');
      meta.className = 'doc-meta';
      meta.textContent = `${doc.filename} (${doc.chunkCount} chunks)`;

      const actions = document.createElement('div');
      actions.className = 'doc-actions';

      const trash = document.createElement('button');
      trash.className = 'trash-btn';
      trash.title = 'Delete document';
      trash.textContent = '🗑️';
      trash.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete document \"${doc.filename}\"? This cannot be undone.`)) return;
        try {
          const res = await fetch(`${API_BASE}/collections/${encodeURIComponent(selected)}/documents/${encodeURIComponent(doc.documentId)}`, {
            method: 'DELETE'
          });
          if (!res.ok) {
            const text = await res.text();
            throw new Error(text);
          }
          await loadDocuments();
          showNotification({
            id: `delete-${doc.documentId}-${Date.now()}`,
            title: 'Document deleted',
            message: `${doc.filename} removed from ${selected}`,
            type: 'success',
            autoCloseMs: 4000,
          });
        } catch (err) {
          console.error('Failed to delete document:', err);
          showNotification({
            id: `delete-error-${doc.documentId}-${Date.now()}`,
            title: 'Delete failed',
            message: 'Unable to delete document',
            type: 'error',
            autoCloseMs: 6000,
          });
        }
      });

      actions.appendChild(trash);
      li.appendChild(meta);
      li.appendChild(actions);
      docListEl.appendChild(li);
    });
  } catch (err) {
    console.error('Failed to load documents:', err);
  }
}

// Load available collections for autocomplete
async function loadCollections() {
  try {
    const res = await fetch(`${API_BASE}/collections`);
    if (!res.ok) return;

    const collections = await res.json();
    
    if (collections.length > 0) {
      console.log('Available collections:', collections);
      
      // Update upload collection dropdown
      const uploadCollectionEl = el('uploadCollection');
      if (uploadCollectionEl) {
        const currentValue = uploadCollectionEl.value;
        uploadCollectionEl.innerHTML = '';
        
        // Add default option
        const defaultOpt = document.createElement('option');
        defaultOpt.value = 'default';
        defaultOpt.textContent = 'default';
        uploadCollectionEl.appendChild(defaultOpt);
        
        // Add existing collections
        collections.forEach(col => {
          if (col !== 'default') {
            const opt = document.createElement('option');
            opt.value = col;
            opt.textContent = col;
            uploadCollectionEl.appendChild(opt);
          }
        });
        
        // Restore previous value if it exists
        if (currentValue && collections.includes(currentValue)) {
          uploadCollectionEl.value = currentValue;
        }
      }
      
      // Update query collection dropdown
      const queryCollectionEl = el('queryCollection');
      if (queryCollectionEl) {
        const currentValue = queryCollectionEl.value;
        queryCollectionEl.innerHTML = '';
        
        // Add "all" option
        const allOpt = document.createElement('option');
        allOpt.value = 'all';
        allOpt.textContent = 'all';
        queryCollectionEl.appendChild(allOpt);
        
        // Add existing collections
        collections.forEach(col => {
          const opt = document.createElement('option');
          opt.value = col;
          opt.textContent = col;
          queryCollectionEl.appendChild(opt);
        });
        
        // Restore previous value if it exists
        if (currentValue && (currentValue === 'all' || collections.includes(currentValue))) {
          queryCollectionEl.value = currentValue;
        }
      }
    }
  } catch (err) {
    console.error('Failed to load collections:', err);
  }
}

// Boot
createChat('First Chat');
addMessage('assistant', 'Hi! Ask me anything.');
loadDocuments();
loadCollections();

// Initialize socket connection
initSocket();

// Create new collection via plus button
addCollectionBtn?.addEventListener('click', async () => {
  const name = prompt('Enter new collection name');
  if (!name) return;
  try {
    const res = await fetch(`${API_BASE}/collections`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name })
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(text);
    }
    await loadCollections();
    // Select the new collection
    if (uploadCollectionEl) uploadCollectionEl.value = name;
    // Refresh documents list (will be empty)
    await loadDocuments();
  } catch (err) {
    alert('Failed to create collection');
    console.error(err);
  }
});

// Reload documents when collection selection changes
uploadCollectionEl?.addEventListener('change', () => {
  loadDocuments();
});
