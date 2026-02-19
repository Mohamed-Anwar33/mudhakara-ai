import type { SupabaseClient } from '@supabase/supabase-js';
import { chunkText, linkChunks } from './chunker';

/**
 * Audio Transcription + Chunking + Storage
 * 
 * يحمّل ملف صوتي من Supabase Storage، يرسله لـ OpenAI Whisper API
 * للتحويل إلى نص، ثم يقسمه ويحفظه في document_sections.
 * 
 * يحفظ أيضاً النص المحوّل في file_hashes.transcription للتخزين المؤقت.
 */

const WHISPER_API_URL = 'https://api.openai.com/v1/audio/transcriptions';
const WHISPER_MAX_BYTES = 24 * 1024 * 1024; // 24MB safety margin (API limit is 25MB)
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 1000;

/**
 * يرسل ملف صوتي لـ OpenAI Whisper API ويرجع النص.
 */
async function transcribeWithWhisper(audioBuffer: ArrayBuffer, fileName: string): Promise<string> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
        throw new Error('OPENAI_API_KEY must be set for audio transcription');
    }

    // Determine MIME type from file extension
    const ext = fileName.split('.').pop()?.toLowerCase() || 'mp3';
    const mimeMap: Record<string, string> = {
        'mp3': 'audio/mpeg',
        'wav': 'audio/wav',
        'mp4': 'audio/mp4',
        'm4a': 'audio/mp4',
        'ogg': 'audio/ogg',
        'webm': 'audio/webm'
    };

    const blob = new Blob([audioBuffer], { type: mimeMap[ext] || 'audio/mpeg' });
    const formData = new FormData();
    formData.append('file', blob, fileName);
    formData.append('model', 'whisper-1');
    formData.append('language', 'ar');        // Arabic primary
    formData.append('response_format', 'text');

    // Retry logic for transient errors (429, 5xx)
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
        try {
            const response = await fetch(WHISPER_API_URL, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${apiKey}` },
                body: formData
            });

            if (response.status === 429 || response.status >= 500) {
                if (attempt < MAX_RETRIES - 1) {
                    const delay = BASE_DELAY_MS * Math.pow(2, attempt);
                    console.warn(`[Whisper] ${response.status}, retry in ${delay}ms`);
                    await new Promise(r => setTimeout(r, delay));
                    continue;
                }
            }

            if (!response.ok) {
                const error = await response.text();
                throw new Error(`Whisper API error (${response.status}): ${error}`);
            }

            return await response.text();
        } catch (err: any) {
            lastError = err;
            if (!err.message?.includes('429') && !err.message?.includes('fetch')) throw err;
        }
    }
    throw lastError || new Error('Whisper transcription failed after retries');
}

/**
 * Pipeline كامل: Download Audio → Whisper → Chunk → Save to DB
 */
export async function processAudioJob(
    supabase: SupabaseClient<any, any, any>,
    lessonId: string,
    filePath: string,
    contentHash: string
): Promise<{ chunksCreated: number; transcriptionLength: number }> {

    // ==========================================
    // 1. Check cached transcription first
    // ==========================================
    const { data: cached } = await supabase
        .from('file_hashes')
        .select('transcription')
        .eq('content_hash', contentHash)
        .maybeSingle();

    let transcription: string;

    if (cached?.transcription) {
        // Use cached transcription
        transcription = cached.transcription;
        console.log(`Using cached transcription (${transcription.length} chars)`);
    } else {
        // ==========================================
        // 2. Download audio from Storage
        // ==========================================
        const { data: fileData, error: downloadError } = await supabase.storage
            .from('raw-files')
            .download(filePath);

        if (downloadError || !fileData) {
            throw new Error(`فشل تحميل الملف: ${downloadError?.message || 'لا توجد بيانات'}`);
        }

        // ==========================================
        // 3. Transcribe with Whisper
        // ==========================================
        const buffer = await fileData.arrayBuffer();

        // M1 FIX: Check file size before sending to Whisper API (25MB limit)
        if (buffer.byteLength > WHISPER_MAX_BYTES) {
            throw new Error(
                `AUDIO_TOO_LARGE: حجم الملف (${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB) ` +
                `يتجاوز حد Whisper API (25MB). يرجى ضغط الملف أو تقسيمه إلى أجزاء أقصر.`
            );
        }

        const fileName = filePath.split('/').pop() || 'audio.mp3';
        transcription = await transcribeWithWhisper(buffer, fileName);

        if (!transcription || transcription.trim().length < 5) {
            throw new Error('لم يتم التعرف على محتوى صوتي');
        }

        // ==========================================
        // 4. Cache transcription in file_hashes
        // ==========================================
        await supabase
            .from('file_hashes')
            .update({ transcription })
            .eq('content_hash', contentHash);
    }

    // ==========================================
    // 5. Chunk the transcription
    // ==========================================
    const chunks = chunkText(transcription);

    if (chunks.length === 0) {
        throw new Error('لم يتم إنشاء أي أجزاء من النص المحوّل');
    }

    // ==========================================
    // 6. Delete existing audio sections for this lesson (idempotent)
    // ==========================================
    await supabase
        .from('document_sections')
        .delete()
        .eq('lesson_id', lessonId)
        .eq('source_type', 'audio');

    // ==========================================
    // 7. Insert chunks into document_sections
    // ==========================================
    const sectionsToInsert = chunks.map(chunk => ({
        lesson_id: lessonId,
        content: chunk.content,
        source_type: 'audio' as const,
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
    // 8. Link chunks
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
        transcriptionLength: transcription.length
    };
}
