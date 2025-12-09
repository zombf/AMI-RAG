/**
 * Embedding Service - Generates vector embeddings using local transformers
 * Uses @xenova/transformers for client-side embedding generation
 */

import { pipeline } from "@xenova/transformers";

// Singleton embedder instance
let embedderPromise = null;

/**
 * Get or initialize the embedding pipeline
 * @returns {Promise} - Embedding pipeline
 */
function getEmbedder() {
  if (!embedderPromise) {
    console.log('Initializing local embedding model (Xenova/all-MiniLM-L6-v2)...');
    embedderPromise = pipeline(
      "feature-extraction",
      "Xenova/all-MiniLM-L6-v2"
    );
  }
  return embedderPromise;
}

/**
 * Generate embedding for a single text chunk
 * @param {string} text - Text to embed
 * @returns {Promise<Array<number>>} - Embedding vector
 */
export async function generateEmbedding(text) {
  try {
    const embedder = await getEmbedder();
    const output = await embedder(text, {
      pooling: "mean",
      normalize: true
    });
    return Array.from(output.data);
  } catch (error) {
    console.error('Error generating embedding:', error);
    throw error;
  }
}

/**
 * Generate embeddings for multiple text chunks with progress tracking
 * @param {Array<string>} chunks - Array of text chunks
 * @param {Function} progressCallback - Optional callback for progress updates
 * @returns {Promise<Array<Array<number>>>} - Array of embedding vectors
 */
export async function generateEmbeddings(chunks, progressCallback = null) {
  const embeddings = [];
  const totalChunks = chunks.length;
  
  console.log(`Generating embeddings for ${totalChunks} chunks using local model...`);
  
  // Initialize model once before processing
  await getEmbedder();
  console.log('Model loaded, processing chunks...');
  
  for (let i = 0; i < chunks.length; i++) {
    try {
      const embedding = await generateEmbedding(chunks[i]);
      embeddings.push(embedding);
      
      // Progress update
      if (progressCallback) {
        progressCallback({
          current: i + 1,
          total: totalChunks,
          percentage: Math.round(((i + 1) / totalChunks) * 100)
        });
      }
      
      // Log progress every 20 chunks
      if ((i + 1) % 20 === 0 || i === chunks.length - 1) {
        console.log(`Progress: ${i + 1}/${totalChunks} embeddings generated`);
      }
    } catch (error) {
      console.error(`Failed to generate embedding for chunk ${i}:`, error.message);
      // Use zero vector as fallback (384 dimensions for all-MiniLM-L6-v2)
      embeddings.push(new Array(384).fill(0));
    }
  }
  
  console.log(`✓ Generated ${embeddings.length} embeddings locally`);
  return embeddings;
}

/**
 * Generate embedding for a query string
 * @param {string} query - Query text
 * @returns {Promise<Array<number>>} - Query embedding vector
 */
export async function generateQueryEmbedding(query) {
  return generateEmbedding(query);
}
