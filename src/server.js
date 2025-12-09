import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import Groq from 'groq-sdk';
import multer from 'multer';
import fs from 'fs';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { processDocument, processDirectory } from './documentProcessor.js';
import { querySimilarChunks, getCollectionStats, listDocuments, deleteDocument } from './localVectorStore.js';
import { generateEmbedding } from './embeddingService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});
const PORT = process.env.PORT || 3000;

// Socket.IO connection handling
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);
  
  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// Configure multer for file uploads
const uploadDir = path.join(__dirname, 'uploaded-docs');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Use original filename with timestamp to avoid conflicts
    const timestamp = Date.now();
    const safeName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `${timestamp}-${safeName}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB limit
});

app.use(express.json());

// Serve the static frontend
app.use(express.static(path.join(__dirname, 'public')));

// --- Groq client ---
function getGroqClient() {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error('GROQ_API_KEY is not set in the environment.');
  }
  return new Groq({ apiKey });
}

// Backend endpoint used by the frontend's "BACKEND INTERACTION AREA"
app.post('/api/chat/complete', async (req, res) => {
  try {
    const { chatId, message, messages } = req.body || {};
    if (!message) {
      return res.status(400).json({ error: 'Missing required field: message' });
    }

    const groq = getGroqClient();

    // Use provided history if available; otherwise single-turn
    const msgs = Array.isArray(messages) && messages.length > 0
      ? messages
      : [
          { role: 'system', content: 'You are a helpful AI assistant.' },
          { role: 'user', content: message },
        ];

    const completion = await groq.chat.completions.create({
      model: 'openai/gpt-oss-20b',
      messages: msgs,
      temperature: 0.7,
      top_p: 1,
      max_completion_tokens: 4096,
    });

    const reply = completion.choices?.[0]?.message?.content ?? '';
    return res.json({ reply, chatId });
  } catch (err) {
    console.error('Completion error:', err);
    return res.status(500).json({ error: 'Failed to fetch completion from Groq.' });
  }
});

// RAG-assisted chat: retrieves relevant chunks and composes prompt
app.post('/api/chat/rag', async (req, res) => {
  try {
    const { question, messages, topK = 7, filter, collection } = req.body || {};
    if (!question) {
      return res.status(400).json({ error: 'Missing required field: question' });
    }

    // Determine which collection(s) to query
    const collectionName = collection || 'default';

    // 1) Embed the user question locally
    const queryEmbedding = await generateEmbedding(question);

    // 2) Retrieve similar chunks from local vector store
    const results = await querySimilarChunks(queryEmbedding, topK, collectionName, filter || null);

    // Log retrieved similar chunks in server console
    try {
      const docs = results.documents || [];
      const ids = results.ids || [];
      const sims = results.similarities || results.distances?.map(d => 1 - d) || [];
      console.log(`\n[RAG] Collection: ${collectionName} | TopK: ${topK}`);
      for (let i = 0; i < docs.length; i++) {
        const raw = (docs[i] || '').replace(/\r/g, '');
        // Keep to a reasonable length but preserve line breaks for readability
        const limited = raw.slice(0, 400);
        const wrapped = limited.replace(/(.{1,120})(\s|$)/g, '$1\n');
        const simStr = (sims[i] !== undefined) ? sims[i].toFixed(4) : 'n/a';
        console.log(`  #${i+1} id=${ids[i] || 'n/a'} similarity=${simStr}\n${wrapped}\n---`);
      }
      console.log('[RAG] End of results\n');
    } catch (logErr) {
      console.warn('Failed to log similar chunks:', logErr.message);
    }

    const context = results.documents.join('\n---\n');

    // 3) Build final prompt
    const systemPreamble = 'You are an assistant with access to retrieved document chunks. Answer the question using ONLY the provided document text. If the answer is not found in the text, reply: "I do not have enough information in the retrieved documents."';
    const userPrompt = `Context:\n${context}\n\nQuestion:\n${question}`;

    const groq = getGroqClient();

    // Always inject system + context prompt, while preserving prior history
    const history = Array.isArray(messages) ? messages : [];
    const msgs = [
      { role: 'system', content: systemPreamble },
      ...history,
      { role: 'user', content: userPrompt },
    ];

    const completion = await groq.chat.completions.create({
      model: 'openai/gpt-oss-20b',
      messages: msgs,
      temperature: 0.7,
      top_p: 1,
      max_completion_tokens: 4096,
    });

    const answer = completion?.choices?.[0]?.message?.content || '';

    // Prepare detailed retrieval info including similarity per chunk
    const retrievals = (results.documents || []).map((doc, i) => ({
      id: results.ids?.[i] ?? null,
      document: doc,
      similarity: results.similarities?.[i] ?? (results.distances?.[i] != null ? 1 - results.distances[i] : null),
      distance: results.distances?.[i] ?? null,
      preview: doc ? doc.substring(0, 200) : '',
    }));

    return res.json({
      success: true,
      reply: answer,  // Using 'reply' to match the format expected by the frontend
      answer,
      topK,
      collection: collectionName,
      similarities: results.similarities,
      distances: results.distances,
      ids: results.ids,
      contextPreview: results.documents.map(d => d.substring(0, 200)),
      retrievals,
    });
  } catch (err) {
    console.error('RAG chat error:', err);
    return res.status(500).json({ error: 'Failed to generate RAG answer' });
  }
});

// Document upload endpoint
app.post('/api/upload', upload.single('document'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    // Get collection name from request
    const collection = req.body.collection || 'default';
    const sanitizedCollection = collection.replace(/[^a-zA-Z0-9_-]/g, '_');

    // Send immediate response
    const response = {
      success: true,
      filename: req.file.originalname,
      path: req.file.path,
      collection: sanitizedCollection,
      processing: 'started'
    };
    
    res.json(response);
    
    // Process document asynchronously with progress updates
    setImmediate(async () => {
      try {
        io.emit('processing-status', {
          filename: req.file.originalname,
          status: 'extracting',
          message: `Extracting text from PDF (Collection: ${sanitizedCollection})...`
        });
        
        // Embeddings are now always enabled using local model
        const enableEmbeddings = true;
        
        const processingResult = await processDocument(req.file.path, {
          chunkSize: 700,
          overlap: 100,
          outputDir: path.join(__dirname, 'processed-chunks'),
          generateEmbeddingsFlag: enableEmbeddings,
          storeInChroma: enableEmbeddings,
          collectionName: sanitizedCollection,
          progressCallback: (progress) => {
            io.emit('processing-status', {
              filename: req.file.originalname,
              status: 'embedding',
              message: `Generating embeddings: ${progress.current}/${progress.total}`,
              progress: progress.percentage
            });
          }
        });
        
        io.emit('processing-complete', {
          filename: req.file.originalname,
          status: 'complete',
          message: `Successfully processed and stored ${processingResult.chunkCount} chunks in collection "${sanitizedCollection}"!`,
          result: {
            chunksGenerated: processingResult.chunkCount,
            textLength: processingResult.textLength,
            embeddingsGenerated: processingResult.embeddingsGenerated || false,
            storedInChroma: !!processingResult.chromaStorage,
            collection: sanitizedCollection,
            processedAt: processingResult.processedAt
          }
        });
      } catch (error) {
        console.error('Processing error:', error);
        io.emit('processing-error', {
          filename: req.file.originalname,
          status: 'error',
          message: `Error processing document: ${error.message}`
        });
      }
    });
    
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ error: 'Failed to upload document' });
  }
});

// List uploaded documents
app.get('/api/documents', (req, res) => {
  try {
    const files = fs.readdirSync(uploadDir);
    const pdfFiles = files.filter(f => f.toLowerCase().endsWith('.pdf'));
    return res.json(pdfFiles);
  } catch (err) {
    console.error('Error listing documents:', err);
    return res.status(500).json({ error: 'Failed to list documents' });
  }
});

// Process a specific document by filename
app.post('/api/process/:filename', async (req, res) => {
  try {
    const filename = req.params.filename;
    const filePath = path.join(uploadDir, filename);
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const result = await processDocument(filePath, {
      chunkSize: 700,
      overlap: 100,
      outputDir: path.join(__dirname, 'processed-chunks')
    });

    return res.json({
      success: true,
      filename,
      processing: result
    });
  } catch (err) {
    console.error('Processing error:', err);
    return res.status(500).json({ error: 'Failed to process document' });
  }
});

// Process all uploaded documents
app.post('/api/process-all', async (req, res) => {
  try {
    const results = await processDirectory(uploadDir, {
      chunkSize: 700,
      overlap: 100,
      outputDir: path.join(__dirname, 'processed-chunks')
    });

    const successCount = results.filter(r => !r.error).length;
    const failureCount = results.filter(r => r.error).length;

    return res.json({
      success: true,
      totalDocuments: results.length,
      successCount,
      failureCount,
      results
    });
  } catch (err) {
    console.error('Batch processing error:', err);
    return res.status(500).json({ error: 'Failed to process documents' });
  }
});

// List all collections
app.get('/api/collections', (req, res) => {
  try {
    const vectorStoreDir = path.join(__dirname, '.vectorstore');
    
    if (!fs.existsSync(vectorStoreDir)) {
      return res.json([]);
    }
    
    const files = fs.readdirSync(vectorStoreDir);
    const collections = files
      .filter(f => f.endsWith('.json'))
      .map(f => f.replace('.json', ''));
    
    return res.json(collections);
  } catch (err) {
    console.error('Error listing collections:', err);
    return res.status(500).json({ error: 'Failed to list collections' });
  }
});

// Get collection statistics
app.get('/api/collections/:name/stats', async (req, res) => {
  try {
    const collectionName = req.params.name;
    const stats = await getCollectionStats(collectionName);
    return res.json(stats);
  } catch (err) {
    console.error('Error getting collection stats:', err);
    return res.status(500).json({ error: 'Failed to get collection stats' });
  }
});

// Create an empty collection file if it doesn't exist
app.post('/api/collections', (req, res) => {
  try {
    const { name } = req.body || {};
    if (!name) {
      return res.status(400).json({ error: 'Missing required field: name' });
    }
    const sanitizedName = String(name).replace(/[^a-zA-Z0-9_-]/g, '_');

    const vectorStoreDir = path.join(__dirname, '.vectorstore');
    if (!fs.existsSync(vectorStoreDir)) {
      fs.mkdirSync(vectorStoreDir, { recursive: true });
    }

    const filePath = path.join(vectorStoreDir, `${sanitizedName}.json`);
    if (!fs.existsSync(filePath)) {
      const initial = {
        name: sanitizedName,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        items: []
      };
      fs.writeFileSync(filePath, JSON.stringify(initial, null, 2), 'utf8');
    }
    return res.json({ success: true, name: sanitizedName });
  } catch (err) {
    console.error('Error creating collection:', err);
    return res.status(500).json({ error: 'Failed to create collection' });
  }
});

// List documents for a specific collection
app.get('/api/collections/:name/documents', async (req, res) => {
  try {
    const collectionName = req.params.name;
    const docs = await listDocuments(collectionName);
    return res.json(docs);
  } catch (err) {
    console.error('Error listing collection documents:', err);
    return res.status(500).json({ error: 'Failed to list collection documents' });
  }
});

// Delete a document (all its chunks) from a collection
app.delete('/api/collections/:name/documents/:documentId', async (req, res) => {
  try {
    const { name, documentId } = req.params;
    if (!documentId) {
      return res.status(400).json({ error: 'Missing required path param: documentId' });
    }
    const result = await deleteDocument(documentId, name);
    return res.json({ success: true, ...result, collectionName: name });
  } catch (err) {
    console.error('Error deleting document:', err);
    return res.status(500).json({ error: 'Failed to delete document' });
  }
});

// Streaming SSE endpoint using Groq async iterator
app.post('/api/chat/stream', async (req, res) => {
  try {
    const { messages } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'Missing required field: messages' });
    }

    const groq = getGroqClient();

    // Set up Server-Sent Events headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    // Create streaming completion
    const stream = await groq.chat.completions.create({
      model: 'openai/gpt-oss-20b',
      messages,
      temperature: 1,
      top_p: 1,
      max_completion_tokens: 8192,
      stream: true,
      reasoning_effort: 'medium',
      stop: null,
    });

    let fullText = '';
    for await (const chunk of stream) {
      const token = chunk?.choices?.[0]?.delta?.content || '';
      if (token) {
        fullText += token;
        res.write(`data: ${JSON.stringify({ token })}\n\n`);
      }
    }

    // Send final message
    res.write(`event: done\n`);
    res.write(`data: ${JSON.stringify({ fullText })}\n\n`);
    res.end();
  } catch (err) {
    console.error('Streaming error:', err);
    const msg = (err && err.message) ? err.message : 'Unknown error';
    // Send error as SSE
    try {
      res.write(`event: error\n`);
      res.write(`data: ${JSON.stringify({ error: msg })}\n\n`);
      res.end();
    } catch (_) {
      // Fallback if headers not set
      res.status(500).json({ error: 'Failed to stream completion from Groq.' });
    }
  }
});

httpServer.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  console.log(`Socket.IO enabled for real-time updates`);
  console.log(`Local embeddings enabled using @xenova/transformers (all-MiniLM-L6-v2)`);
});
