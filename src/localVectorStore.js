/**
 * Local Vector Store - Simple file-based vector storage without external dependencies
 * Stores embeddings in JSON files for persistence
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VECTOR_STORE_DIR = path.join(__dirname, '.vectorstore');
const DEFAULT_COLLECTION = 'document_chunks';

// Ensure vector store directory exists
if (!fs.existsSync(VECTOR_STORE_DIR)) {
  fs.mkdirSync(VECTOR_STORE_DIR, { recursive: true });
}

/**
 * Calculate cosine similarity between two vectors
 */
function cosineSimilarity(vec1, vec2) {
  let dotProduct = 0;
  let norm1 = 0;
  let norm2 = 0;
  
  for (let i = 0; i < vec1.length; i++) {
    dotProduct += vec1[i] * vec2[i];
    norm1 += vec1[i] * vec1[i];
    norm2 += vec2[i] * vec2[i];
  }
  
  return dotProduct / (Math.sqrt(norm1) * Math.sqrt(norm2));
}

/**
 * Get collection file path
 */
function getCollectionPath(collectionName) {
  return path.join(VECTOR_STORE_DIR, `${collectionName}.json`);
}

/**
 * Load collection from disk
 */
function loadCollection(collectionName = DEFAULT_COLLECTION) {
  const filePath = getCollectionPath(collectionName);
  
  if (!fs.existsSync(filePath)) {
    return {
      name: collectionName,
      created_at: new Date().toISOString(),
      items: []
    };
  }
  
  try {
    const data = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error(`Error loading collection ${collectionName}:`, error);
    return {
      name: collectionName,
      created_at: new Date().toISOString(),
      items: []
    };
  }
}

/**
 * Save collection to disk
 */
function saveCollection(collection) {
  const filePath = getCollectionPath(collection.name);
  fs.writeFileSync(filePath, JSON.stringify(collection, null, 2), 'utf8');
}

/**
 * Store embeddings in the vector store
 * @param {Array<string>} chunks - Text chunks
 * @param {Array<Array<number>>} embeddings - Embedding vectors
 * @param {Object} metadata - Document metadata
 * @param {string} collectionName - Collection name
 * @returns {Promise<Object>} - Storage result
 */
export async function storeEmbeddings(chunks, embeddings, metadata = {}, collectionName = DEFAULT_COLLECTION) {
  if (chunks.length !== embeddings.length) {
    throw new Error('Number of chunks and embeddings must match');
  }

  console.log(`Storing ${chunks.length} chunks in local vector store: ${collectionName}`);

  try {
    const collection = loadCollection(collectionName);
    const documentId = metadata.documentId || `doc_${Date.now()}`;
    
    // Add new items
    for (let i = 0; i < chunks.length; i++) {
      collection.items.push({
        id: `${documentId}_chunk_${i}`,
        document: chunks[i],
        embedding: embeddings[i],
        metadata: {
          document_id: documentId,
          filename: metadata.filename || 'unknown',
          chunk_index: i,
          chunk_length: chunks[i].length,
          processed_at: metadata.processedAt || new Date().toISOString(),
          source: metadata.source || 'upload'
        }
      });
    }
    
    collection.updated_at = new Date().toISOString();
    saveCollection(collection);
    
    console.log(`✓ Stored ${chunks.length} chunks locally`);
    console.log(`✓ Total items in collection: ${collection.items.length}`);

    return {
      success: true,
      collectionName,
      documentId,
      chunksStored: chunks.length,
      totalItems: collection.items.length
    };
  } catch (error) {
    console.error('Error storing embeddings:', error);
    throw error;
  }
}

/**
 * Query similar chunks using cosine similarity
 * @param {Array<number>} queryEmbedding - Query embedding vector
 * @param {number} nResults - Number of results to return
 * @param {string} collectionName - Collection name
 * @param {Object} filter - Optional metadata filter
 * @returns {Promise<Object>} - Query results
 */
export async function querySimilarChunks(queryEmbedding, nResults = 5, collectionName = DEFAULT_COLLECTION, filter = null) {
  try {
    const collection = loadCollection(collectionName);
    
    if (collection.items.length === 0) {
      return {
        documents: [],
        metadatas: [],
        distances: [],
        ids: []
      };
    }
    
    // Calculate similarities
    const results = collection.items.map(item => ({
      ...item,
      similarity: cosineSimilarity(queryEmbedding, item.embedding),
      distance: 1 - cosineSimilarity(queryEmbedding, item.embedding)
    }));
    
    // Apply filter if provided
    let filteredResults = results;
    if (filter) {
      filteredResults = results.filter(item => {
        for (const [key, value] of Object.entries(filter)) {
          if (item.metadata[key] !== value) return false;
        }
        return true;
      });
    }
    
    // Sort by similarity (descending)
    filteredResults.sort((a, b) => b.similarity - a.similarity);
    
    // Take top N
    const topResults = filteredResults.slice(0, nResults);
    
    console.log(`✓ Retrieved ${topResults.length} similar chunks`);

    return {
      documents: topResults.map(r => r.document),
      metadatas: topResults.map(r => r.metadata),
      distances: topResults.map(r => r.distance),
      ids: topResults.map(r => r.id),
      similarities: topResults.map(r => r.similarity)
    };
  } catch (error) {
    console.error('Error querying vector store:', error);
    throw error;
  }
}

/**
 * Delete a document's chunks
 * @param {string} documentId - Document ID
 * @param {string} collectionName - Collection name
 * @returns {Promise<Object>} - Deletion result
 */
export async function deleteDocument(documentId, collectionName = DEFAULT_COLLECTION) {
  try {
    const collection = loadCollection(collectionName);
    const initialCount = collection.items.length;
    
    collection.items = collection.items.filter(
      item => item.metadata.document_id !== documentId
    );
    
    const deletedCount = initialCount - collection.items.length;
    collection.updated_at = new Date().toISOString();
    saveCollection(collection);

    console.log(`✓ Deleted ${deletedCount} chunks for document ${documentId}`);

    return {
      success: true,
      documentId,
      chunksDeleted: deletedCount
    };
  } catch (error) {
    console.error('Error deleting document:', error);
    throw error;
  }
}

/**
 * Get collection statistics
 * @param {string} collectionName - Collection name
 * @returns {Promise<Object>} - Collection stats
 */
export async function getCollectionStats(collectionName = DEFAULT_COLLECTION) {
  try {
    const collection = loadCollection(collectionName);
    
    // Count unique documents
    const documentIds = new Set(collection.items.map(item => item.metadata.document_id));

    return {
      collectionName,
      totalChunks: collection.items.length,
      uniqueDocuments: documentIds.size,
      createdAt: collection.created_at,
      updatedAt: collection.updated_at,
      storageLocation: getCollectionPath(collectionName)
    };
  } catch (error) {
    console.error('Error getting collection stats:', error);
    throw error;
  }
}

/**
 * List all documents in collection
 * @param {string} collectionName - Collection name
 * @returns {Promise<Array>} - List of documents with metadata
 */
export async function listDocuments(collectionName = DEFAULT_COLLECTION) {
  try {
    const collection = loadCollection(collectionName);
    const documentMap = new Map();
    
    collection.items.forEach(item => {
      const docId = item.metadata.document_id;
      if (!documentMap.has(docId)) {
        documentMap.set(docId, {
          documentId: docId,
          filename: item.metadata.filename,
          processedAt: item.metadata.processed_at,
          chunkCount: 0
        });
      }
      documentMap.get(docId).chunkCount++;
    });

    return Array.from(documentMap.values());
  } catch (error) {
    console.error('Error listing documents:', error);
    throw error;
  }
}

// For backward compatibility with ChromaDB API
export function getChromaClient() {
  return { type: 'local-vector-store' };
}

export async function getOrCreateCollection(client, collectionName = DEFAULT_COLLECTION) {
  // Just load or create the collection file
  loadCollection(collectionName);
  return { name: collectionName, type: 'local-vector-store' };
}
