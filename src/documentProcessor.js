import fs from 'fs';
import path from 'path';
import { PDFParse } from 'pdf-parse';
import { generateEmbeddings } from './embeddingService.js';
import { storeEmbeddings } from './localVectorStore.js';

/**
 * Extract text from a PDF document
 * @param {string} filePath - Path to the PDF file
 * @returns {Promise<string>} - Cleaned and preprocessed text
 */
export async function extractText(filePath) {
  try {
    const buffer = fs.readFileSync(filePath);
    const parser = new PDFParse({ data: buffer });
    const result = await parser.getText();
    await parser.destroy();
    const text = result.text;
    
    // Remove multiple newlines
    let cleaned = text.replace(/\n{2,}/g, "\n");
    
    // Preprocessing text
    // Remove page numbers
    cleaned = cleaned.replace(/\n?\s*Page\s+\d+\s*\n?/gi, "");
    // Remove headers/footers (lines with just text and numbers)
    cleaned = cleaned.replace(/^\s*[\w\s-]+ - \d+\s*$/gm, "");
    // Normalize whitespace
    cleaned = cleaned.replace(/\s+/g, " ").trim();
    
    return cleaned;
  } catch (error) {
    console.error(`Error extracting text from ${filePath}:`, error);
    throw new Error(`Failed to extract text: ${error.message}`);
  }
}

/**
 * Split text into overlapping chunks
 * @param {string} text - Text to chunk
 * @param {number} chunkSize - Size of each chunk in characters
 * @param {number} overlap - Number of overlapping characters between chunks
 * @returns {Array<string>} - Array of text chunks
 */
export function chunkText(text, chunkSize = 700, overlap = 100) {
  const chunks = [];
  let start = 0;

  while (start < text.length) {
    const end = start + chunkSize;
    const chunk = text.slice(start, end);
    chunks.push(chunk);
    start += chunkSize - overlap; // sliding window
  }

  return chunks;
}

/**
 * Process a document: extract text and generate chunks
 * @param {string} filePath - Path to the PDF file
 * @param {Object} options - Processing options
 * @param {number} options.chunkSize - Size of each chunk (default: 700)
 * @param {number} options.overlap - Overlap between chunks (default: 100)
 * @param {string} options.outputDir - Directory to save chunk files (default: './processed-chunks')
 * @param {boolean} options.generateEmbeddingsFlag - Whether to generate embeddings (default: false)
 * @param {boolean} options.storeInChroma - Deprecated: use localVectorStore instead (default: false)
 * @param {string} options.collectionName - Local vector store collection name (default: 'document_chunks')
 * @param {Function} options.progressCallback - Callback for progress updates
 * @returns {Promise<Object>} - Processing result with chunks and metadata
 */
export async function processDocument(filePath, options = {}) {
  const {
    chunkSize = 700,
    overlap = 100,
    outputDir = './processed-chunks',
    generateEmbeddingsFlag = false,
    storeInChroma = false,
    collectionName = 'document_chunks',
    progressCallback = null
  } = options;

  console.log(`Processing document: ${filePath}`);
  
  // Extract text
  const text = await extractText(filePath);
  console.log(`Extracted ${text.length} characters from ${path.basename(filePath)}`);
  
  // Generate chunks
  const chunks = chunkText(text, chunkSize, overlap);
  console.log(`Generated ${chunks.length} chunks`);
  
  // Prepare metadata
  const filename = path.basename(filePath, path.extname(filePath));
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const documentId = `${filename}_${Date.now()}`;
  
  const output = {
    sourceFile: filePath,
    filename: path.basename(filePath),
    documentId,
    processedAt: new Date().toISOString(),
    textLength: text.length,
    chunkCount: chunks.length,
    chunkSize,
    overlap,
    chunks: chunks.map((chunk, index) => ({
      id: `chunk-${index}`,
      index,
      content: chunk,
      length: chunk.length
    }))
  };

  // Generate embeddings if requested
  if (generateEmbeddingsFlag) {
    console.log('Generating embeddings using local model...');
    
    try {
      const embeddings = await generateEmbeddings(chunks, progressCallback);
      output.embeddings = embeddings;
      output.embeddingsGenerated = true;
      output.embeddingDimension = embeddings[0]?.length || 0;
      
      // Store in local vector store if requested
      if (storeInChroma) {
        console.log(`Storing in local vector store collection: ${collectionName}...`);
        const storageResult = await storeEmbeddings(
          chunks,
          embeddings,
          {
            documentId,
            filename: path.basename(filePath),
            processedAt: output.processedAt,
            source: 'upload'
          },
          collectionName
        );
        output.chromaStorage = storageResult;
      }
    } catch (error) {
      console.error('Error during embedding/storage:', error);
      output.error = error.message;
      output.embeddingsGenerated = false;
    }
  }
  
  // Create output directory if it doesn't exist
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }
  
  // Save chunks to file for inspection (without embeddings to keep file size manageable)
  const outputPath = path.join(outputDir, `${filename}_chunks_${timestamp}.json`);
  const outputForFile = { ...output };
  delete outputForFile.embeddings; // Don't save embeddings to JSON (too large)
  
  fs.writeFileSync(outputPath, JSON.stringify(outputForFile, null, 2), 'utf8');
  console.log(`Chunks saved to: ${outputPath}`);
  
  return output;
}

/**
 * Process all documents in a directory
 * @param {string} dirPath - Directory containing PDF files
 * @param {Object} options - Processing options
 * @returns {Promise<Array>} - Array of processing results
 */
export async function processDirectory(dirPath, options = {}) {
  const files = fs.readdirSync(dirPath);
  const pdfFiles = files.filter(f => f.toLowerCase().endsWith('.pdf'));
  
  console.log(`Found ${pdfFiles.length} PDF files in ${dirPath}`);
  
  const results = [];
  for (const file of pdfFiles) {
    const filePath = path.join(dirPath, file);
    try {
      const result = await processDocument(filePath, options);
      results.push(result);
    } catch (error) {
      console.error(`Failed to process ${file}:`, error.message);
      results.push({
        filename: file,
        error: error.message,
        processedAt: new Date().toISOString()
      });
    }
  }
  
  return results;
}
