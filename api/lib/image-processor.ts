import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkText, linkChunks } from './chunker';

/**
 * Image OCR Processing — GPT-4o Vision API
 * 
 * يحمّل صورة من Supabase Storage، يرسلها لـ GPT-4o Vision API
 * لاستخراج النص (OCR)، ثم يقسمه ويحفظه في document_sections.
 * 
 * مثالي لصور السبورة، المستندات المصورة، والملاحظات المكتوبة بخط اليد.
 * 
 * يحفظ النص المستخرج في file_hashes.transcription للتخزين المؤقت.
 */

const GPT4O_URL = 'https://api.openai.com/v1/chat/completions';
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;

/**
 * يستخرج النص من صورة عبر GPT-4o Vision API.
 */
async function extractTextFromImage(imageBase64: string, mimeType: string): Promise<string> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        throw new Error('OPENAI_API_KEY must be set for image OCR');
    }

    let lastError: Error | null = null;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
            const response = await fetch(GPT4O_URL, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${apiKey}`,
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    model: 'gpt-4o',
                    messages: [
                        {
                            role: 'system',
                            content: `أنت نظام OCR متخصص في استخراج النصوص من الصور التعليمية.

مهمتك:
1. استخرج كل النص المكتوب في الصورة بدقة عالية
2. حافظ على ترتيب النص كما يظهر (من اليمين لليسار للعربي)
3. إذا كان خط اليد غير واضح، اكتب أقرب تخمين بين [أقواس]
4. حافظ على التنسيق: عناوين، نقاط، أرقام، معادلات
5. اكتب المعادلات الرياضية بصيغة نصية واضحة
6. إذا كانت الصورة لا تحتوي نص، أجب بـ: NO_TEXT_FOUND

أجب بالنص المستخرج فقط - بدون مقدمات أو تفسيرات.`
                        },
                        {
                            role: 'user',
                            content: [
                                {
                                    type: 'text',
                                    text: 'استخرج كل النص من هذه الصورة:'
                                },
                                {
                                    type: 'image_url',
                                    image_url: {
                                        url: `data:${mimeType};base64,${imageBase64}`,
                                        detail: 'high'  // عالية الدقة لقراءة خط اليد
                                    }
                                }
                            ]
                        }
                    ],
                    max_tokens: 4096,
                    temperature: 0.1  // دقة عالية
                })
            });

            if (!response.ok) {
                const errorBody = await response.text();

                if ((response.status === 429 || response.status >= 500) && attempt < MAX_RETRIES - 1) {
                    const delay = BASE_DELAY_MS * Math.pow(2, attempt);
                    console.warn(`[ImageOCR] Retryable error ${response.status}, retrying in ${delay}ms...`);
                    await new Promise(r => setTimeout(r, delay));
                    continue;
                }

                throw new Error(`GPT-4o Vision error (${response.status}): ${errorBody}`);
            }

            const result = await response.json();
            const text = result.choices?.[0]?.message?.content;

            if (!text) {
                throw new Error('GPT-4o Vision returned empty response');
            }

            // Check if image had no text
            if (text.trim() === 'NO_TEXT_FOUND') {
                throw new Error('IMAGE_NO_TEXT: الصورة لا تحتوي على نص قابل للاستخراج');
            }

            console.log(
                `[ImageOCR] Extracted ${text.length} chars, ` +
                `${result.usage?.total_tokens || 0} tokens used`
            );

            return text;

        } catch (err: any) {
            lastError = err;
            if (err.message?.includes('IMAGE_NO_TEXT') || err.message?.includes('GPT-4o Vision error (4')) {
                throw err; // Don't retry client errors or no-text images
            }
        }
    }

    throw lastError || new Error('Image OCR failed after all retries');
}

/**
 * Pipeline كامل: Download Image → GPT-4o Vision OCR → Chunk → Save to DB
 */
export async function processImageJob(
    supabase: SupabaseClient<any, any, any>,
    lessonId: string,
    filePath: string,
    contentHash: string
): Promise<{ chunksCreated: number; extractedTextLength: number }> {

    // ==========================================
    // 1. Check cached OCR result first
    // ==========================================
    const { data: cached } = await supabase
        .from('file_hashes')
        .select('transcription')
        .eq('content_hash', contentHash)
        .maybeSingle();

    let extractedText: string;

    if (cached?.transcription) {
        extractedText = cached.transcription;
        console.log(`[ImageOCR] Using cached OCR (${extractedText.length} chars)`);
    } else {
        // ==========================================
        // 2. Download image from Storage
        // ==========================================
        const { data: fileData, error: downloadError } = await supabase.storage
            .from('raw-files')
            .download(filePath);

        if (downloadError || !fileData) {
            throw new Error(`فشل تحميل الصورة: ${downloadError?.message || 'لا توجد بيانات'}`);
        }

        // ==========================================
        // 3. Convert to base64
        // ==========================================
        const buffer = await fileData.arrayBuffer();
        const bytes = new Uint8Array(buffer);
        let binary = '';
        for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
        }
        const imageBase64 = btoa(binary);

        // Determine MIME type
        const ext = filePath.split('.').pop()?.toLowerCase() || 'png';
        const mimeMap: Record<string, string> = {
            'png': 'image/png',
            'jpg': 'image/jpeg',
            'jpeg': 'image/jpeg',
            'webp': 'image/webp',
            'gif': 'image/gif',
            'bmp': 'image/bmp'
        };
        const mimeType = mimeMap[ext] || 'image/png';

        // ==========================================
        // 4. Extract text via GPT-4o Vision
        // ==========================================
        extractedText = await extractTextFromImage(imageBase64, mimeType);

        if (!extractedText || extractedText.trim().length < 5) {
            throw new Error('لم يتم استخراج نص كافٍ من الصورة');
        }

        // ==========================================
        // 5. Cache OCR result in file_hashes
        // ==========================================
        await supabase
            .from('file_hashes')
            .update({ transcription: extractedText })
            .eq('content_hash', contentHash);
    }

    // ==========================================
    // 6. Chunk the extracted text
    // ==========================================
    const chunks = chunkText(extractedText);

    if (chunks.length === 0) {
        throw new Error('لم يتم إنشاء أي أجزاء من النص المستخرج');
    }

    // ==========================================
    // 7. Delete existing image sections for this lesson (idempotent)
    // ==========================================
    await supabase
        .from('document_sections')
        .delete()
        .eq('lesson_id', lessonId)
        .eq('source_type', 'image');

    // ==========================================
    // 8. Insert chunks into document_sections
    // ==========================================
    const sectionsToInsert = chunks.map(chunk => ({
        lesson_id: lessonId,
        content: chunk.content,
        source_type: 'image' as const,
        source_file_id: filePath,
        chunk_index: chunk.chunkIndex,
        metadata: {
            content_hash: contentHash,
            start_char: chunk.metadata.startChar,
            end_char: chunk.metadata.endChar,
            token_estimate: chunk.metadata.tokenEstimate,
            ocr_source: 'gpt-4o-vision'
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
    // 9. Link chunks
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
        extractedTextLength: extractedText.length
    };
}
