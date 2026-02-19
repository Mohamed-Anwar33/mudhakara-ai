import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkText, linkChunks, TextChunk } from './chunker';

/**
 * PDF Text Extraction + Chunking + Storage
 * 
 * يستخرج النص من ملف PDF محفوظ في Supabase Storage،
 * يقسمه إلى chunks، ويحفظه في document_sections.
 * 
 * ملاحظة: Vercel Serverless Functions لا تدعم مكتبات PDF الثقيلة
 * مثل pdf-parse بشكل مثالي. نستخدم طريقة خفيفة تعتمد على
 * استخراج النص المباشر من الـ PDF binary.
 */

/**
 * يستخرج النص من PDF باستخدام regex على البيانات الخام.
 * هذه طريقة lightweight تعمل مع معظم PDFs النصية.
 * للـ PDFs المعقدة (scanned/images)، نحتاج OCR في Phase 4.
 */
function extractTextFromPdfBuffer(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);

    // Extract text between BT (Begin Text) and ET (End Text) operators
    const textBlocks: string[] = [];
    const btEtRegex = /BT\s([\s\S]*?)ET/g;
    let match;

    while ((match = btEtRegex.exec(text)) !== null) {
        const block = match[1];

        // Extract text from Tj and TJ operators
        const tjRegex = /\(([^)]*)\)\s*Tj/g;
        let tjMatch;
        while ((tjMatch = tjRegex.exec(block)) !== null) {
            const decoded = tjMatch[1]
                .replace(/\\n/g, '\n')
                .replace(/\\r/g, '')
                .replace(/\\\(/g, '(')
                .replace(/\\\)/g, ')')
                .replace(/\\\\/g, '\\');
            if (decoded.trim()) textBlocks.push(decoded);
        }

        // TJ array operator
        const tjArrayRegex = /\[(.*?)\]\s*TJ/g;
        let tjArrayMatch;
        while ((tjArrayMatch = tjArrayRegex.exec(block)) !== null) {
            const items = tjArrayMatch[1];
            const stringRegex = /\(([^)]*)\)/g;
            let strMatch;
            const parts: string[] = [];
            while ((strMatch = stringRegex.exec(items)) !== null) {
                parts.push(strMatch[1]);
            }
            if (parts.length) textBlocks.push(parts.join(''));
        }
    }

    // If BT/ET extraction fails, try a broader approach
    if (textBlocks.length === 0) {
        // Fallback: extract all readable text segments
        const readableRegex = /\(([^)]{2,})\)/g;
        let readableMatch;
        while ((readableMatch = readableRegex.exec(text)) !== null) {
            const segment = readableMatch[1].replace(/[^\x20-\x7E\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\s]/g, '');
            if (segment.trim().length > 3) {
                textBlocks.push(segment);
            }
        }
    }

    return textBlocks.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Pipeline كامل: Download PDF → Extract Text → Chunk → Save to DB
 */
export async function processPdfJob(
    supabase: SupabaseClient<any, any, any>,
    lessonId: string,
    filePath: string,
    contentHash: string
): Promise<{ chunksCreated: number; totalChars: number }> {

    // ==========================================
    // 1. Download PDF from Storage
    // ==========================================
    const { data: fileData, error: downloadError } = await supabase.storage
        .from('raw-files')
        .download(filePath);

    if (downloadError || !fileData) {
        throw new Error(`فشل تحميل الملف: ${downloadError?.message || 'لا توجد بيانات'}`);
    }

    // ==========================================
    // 2. Extract text
    // ==========================================
    const buffer = await fileData.arrayBuffer();
    let extractedText = extractTextFromPdfBuffer(buffer);

    if (!extractedText || extractedText.length < 10) {
        // If raw extraction fails, the PDF might be scanned/image-based
        // Store a marker so Phase 4 (OCR) can pick it up
        throw new Error('PDF_NEEDS_OCR: لم يتم العثور على نص قابل للاستخراج. يحتاج OCR.');
    }

    // ==========================================
    // 3. Chunk the text
    // ==========================================
    const chunks: TextChunk[] = chunkText(extractedText);

    if (chunks.length === 0) {
        throw new Error('لم يتم إنشاء أي أجزاء من النص');
    }

    // ==========================================
    // 4. Delete existing sections for this lesson+source (idempotent re-processing)
    // ==========================================
    await supabase
        .from('document_sections')
        .delete()
        .eq('lesson_id', lessonId)
        .eq('source_type', 'pdf');

    // ==========================================
    // 5. Insert chunks into document_sections
    // ==========================================
    const sectionsToInsert = chunks.map(chunk => ({
        lesson_id: lessonId,
        content: chunk.content,
        source_type: 'pdf' as const,
        source_file_id: filePath,
        chunk_index: chunk.chunkIndex,
        metadata: {
            content_hash: contentHash,
            start_char: chunk.metadata.startChar,
            end_char: chunk.metadata.endChar,
            token_estimate: chunk.metadata.tokenEstimate
        }
    }));

    const { data: inserted, error: insertError } = await supabase
        .from('document_sections')
        .insert(sectionsToInsert)
        .select('id');

    if (insertError) {
        throw new Error(`فشل حفظ الأجزاء: ${insertError.message}`);
    }

    // ==========================================
    // 6. Link chunks (prev_id, next_id)
    // ==========================================
    if (inserted && inserted.length > 1) {
        const links = linkChunks(inserted.map(r => r.id));

        for (const link of links) {
            if (link.prevId || link.nextId) {
                await supabase
                    .from('document_sections')
                    .update({ prev_id: link.prevId, next_id: link.nextId })
                    .eq('id', link.id);
            }
        }
    }

    return {
        chunksCreated: inserted?.length || 0,
        totalChars: extractedText.length
    };
}
