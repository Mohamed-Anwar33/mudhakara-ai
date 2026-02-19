import type { SupabaseClient } from '@supabase/supabase-js';
import { buildFocusMap, type FocusResult } from './focus';

/**
 * Analysis Module — Phase 6 (Patched)
 *
 * Uses buildFocusMap to identify teacher focus areas (audio↔pdf similarity),
 * then sends ONLY focused content to GPT-4o for structured analysis.
 *
 * Status lifecycle: embedded → processing → completed | failed
 */

const GPT4O_URL = 'https://api.openai.com/v1/chat/completions';
const GPT4O_MODEL = 'gpt-4o';
const MAX_CONTENT_CHARS = 55000;
const MAX_VALIDATION_RETRIES = 2;

// ─── Types ──────────────────────────────────────────────

export interface AnalysisResult {
    summary: string;
    focus_points: Array<{
        title: string;
        details: string;
        evidence: { pdf_section_ids: string[]; audio_section_ids: string[] };
    }>;
    quiz: Array<{
        question: string;
        type: 'tf' | 'mcq' | 'essay';
        options?: string[];
        correctAnswer: string;
        explanation: string;
    }>;
    metadata: {
        model: string;
        focusStats: FocusResult['stats'];
        generatedAt: string;
        schemaVersion: number;
    };
}

// ─── System Prompt ──────────────────────────────────────

const SYSTEM_PROMPT = `أنت مساعد تعليمي خبير. ستتلقى:
- أجزاء من الكتاب ركّز عليها المعلم (Book Focus)
- مقاطع من كلام المعلم المرتبطة (Teacher Speech)
- (اختياري) نص السبورة (Board Notes)

أنتج تحليل مركّز على ما ركّز عليه المعلم فقط:

1. **summary** (200-400 كلمة): ملخص يركّز حصراً على النقاط المشتركة بين الكتاب والشرح.

2. **focus_points** (3-7 نقاط):
   - title: عنوان
   - details: شرح مفصل
   - evidence: { pdf_section_ids: ["..."], audio_section_ids: ["..."] }

3. **quiz** (5-10 أسئلة):
   - type "tf": صح وخطأ
   - type "mcq": اختيار من متعدد (4 خيارات)
   - type "essay": سؤال مقالي مفتوح
   - كل سؤال: question, correctAnswer, explanation
   - يجب تضمين الأنواع الثلاثة

أجب بـ JSON نقي فقط بالعربية:
{
  "summary": "...",
  "focus_points": [
    { "title": "...", "details": "...", "evidence": { "pdf_section_ids": ["id"], "audio_section_ids": ["id"] } }
  ],
  "quiz": [
    { "question": "...", "type": "tf", "correctAnswer": "صح", "explanation": "..." },
    { "question": "...", "type": "mcq", "options": ["أ) ...", "ب) ...", "ج) ...", "د) ..."], "correctAnswer": "أ) ...", "explanation": "..." },
    { "question": "...", "type": "essay", "correctAnswer": "...", "explanation": "..." }
  ]
}

⚠️ بدون markdown، بدون \`\`\`json. JSON نقي فقط.`;

// ─── Build User Prompt ──────────────────────────────────

function buildUserPrompt(focus: FocusResult): string {
    let prompt = '=== محتوى الكتاب الذي ركّز عليه المعلم ===\n\n';
    for (const sec of focus.focusPdfSections) {
        prompt += `[PDF id:${sec.id} chunk:${sec.chunk_index} sim:${sec.max_similarity.toFixed(2)}]\n`;
        prompt += sec.content + '\n\n';
    }

    if (focus.audioExcerpts.length > 0) {
        prompt += '=== كلام المعلم المرتبط ===\n\n';
        for (const ex of focus.audioExcerpts) {
            prompt += `[Audio id:${ex.id} chunk:${ex.chunk_index}]\n`;
            prompt += ex.content + '\n\n';
        }
    }

    if (focus.imageContext) {
        prompt += '=== ملاحظات السبورة ===\n\n';
        prompt += focus.imageContext + '\n\n';
    }

    if (prompt.length > MAX_CONTENT_CHARS) {
        prompt = prompt.substring(0, MAX_CONTENT_CHARS) + '\n...(اقتطاع)';
    }

    return prompt;
}

// ─── GPT-4o Call ────────────────────────────────────────

async function callGPT4o(userPrompt: string): Promise<{ parsed: any; tokensUsed: number }> {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) throw new Error('OPENAI_API_KEY must be set');

    // Simple retry for transient errors
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const response = await fetch(GPT4O_URL, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    model: GPT4O_MODEL,
                    messages: [
                        { role: 'system', content: SYSTEM_PROMPT },
                        { role: 'user', content: userPrompt }
                    ],
                    temperature: 0.3,
                    max_tokens: 4096,
                    response_format: { type: 'json_object' }
                })
            });

            if (response.status === 429 || response.status >= 500) {
                const delay = 1000 * Math.pow(2, attempt);
                console.warn(`[Analysis] GPT ${response.status}, retry in ${delay}ms`);
                await new Promise(r => setTimeout(r, delay));
                continue;
            }
            if (!response.ok) throw new Error(`GPT-4o error (${response.status}): ${await response.text()}`);

            const result = await response.json();
            const content = result.choices?.[0]?.message?.content;
            if (!content) throw new Error('GPT-4o returned empty response');

            let parsed: any;
            try { parsed = JSON.parse(content); }
            catch { const m = content.match(/```json\s*([\s\S]*?)```/); parsed = m ? JSON.parse(m[1]) : null; }
            if (!parsed) throw new Error(`Invalid JSON: ${content.substring(0, 200)}`);

            return { parsed, tokensUsed: result.usage?.total_tokens || 0 };
        } catch (err: any) {
            lastError = err;
            if (!err.message?.includes('429') && !err.message?.includes('fetch')) throw err;
        }
    }
    throw lastError || new Error('GPT-4o failed after retries');
}

// ─── Validation ─────────────────────────────────────────

function validateAnalysis(parsed: any): string | null {
    if (typeof parsed.summary !== 'string' || parsed.summary.length < 20) return 'summary مفقود أو قصير';
    if (!Array.isArray(parsed.focus_points) || parsed.focus_points.length === 0) return 'focus_points فارغ';
    for (const fp of parsed.focus_points) {
        if (!fp.title || !fp.details) return 'focus_point بدون title/details';
        if (!fp.evidence?.pdf_section_ids) return 'focus_point بدون evidence';
    }
    if (!Array.isArray(parsed.quiz) || parsed.quiz.length < 3) return 'quiz أقل من 3 أسئلة';
    for (const q of parsed.quiz) {
        if (!q.question || !q.type || !q.correctAnswer) return 'سؤال ناقص';
        if (!['tf', 'mcq', 'essay'].includes(q.type)) return `نوع غير صالح: ${q.type}`;
    }
    return null;
}

// ─── Main Orchestrator ──────────────────────────────────

export async function generateLessonAnalysis(
    supabase: SupabaseClient<any, any, any>,
    lessonId: string
): Promise<AnalysisResult> {

    // FIX #3: Set status to 'processing' before GPT call
    await supabase.from('lessons')
        .update({ analysis_status: 'processing' })
        .eq('id', lessonId);

    try {
        // 1. Build focus map (audio→pdf similarity)
        console.log(`[Analysis] Building focus map for lesson ${lessonId}`);
        const focus = await buildFocusMap(supabase, lessonId);
        console.log(
            `[Analysis] Focus: ${focus.stats.matchedPdfChunks}/${focus.stats.totalPdfChunks} PDF matched ` +
            `(threshold: ${focus.stats.threshold.toFixed(3)})`
        );

        // 2. Build GPT prompt with focused content only
        const userPrompt = buildUserPrompt(focus);

        // 3. Call GPT-4o with validation retry
        let parsed: any = null;
        let totalTokens = 0;
        let lastErr: string | null = null;

        for (let attempt = 0; attempt <= MAX_VALIDATION_RETRIES; attempt++) {
            const prompt = attempt === 0
                ? userPrompt
                : `الإجابة السابقة خاطئة: "${lastErr}". أعد JSON صالح فقط.\n\n${userPrompt}`;

            const result = await callGPT4o(prompt);
            totalTokens += result.tokensUsed;
            lastErr = validateAnalysis(result.parsed);

            if (!lastErr) { parsed = result.parsed; break; }
            console.warn(`[Analysis] Validation attempt ${attempt + 1}: ${lastErr}`);
        }

        if (!parsed) throw new Error(`Validation failed: ${lastErr}`);

        // 4. Build result
        const analysisResult: AnalysisResult = {
            summary: parsed.summary,
            focus_points: parsed.focus_points,
            quiz: parsed.quiz,
            metadata: {
                model: GPT4O_MODEL,
                focusStats: focus.stats,
                generatedAt: new Date().toISOString(),
                schemaVersion: 2
            }
        };

        // 5. Store + set completed
        const { error: updateError } = await supabase.from('lessons')
            .update({ analysis_result: analysisResult, analysis_status: 'completed' })
            .eq('id', lessonId);
        if (updateError) throw new Error(`Save failed: ${updateError.message}`);

        console.log(`[Analysis] ✅ ${lessonId} done (${totalTokens} tokens, ${focus.stats.matchedPdfChunks} focus areas)`);
        return analysisResult;

    } catch (err: any) {
        // FIX #3: Preserve previous result on failure
        console.error(`[Analysis] ❌ ${lessonId}: ${err.message}`);
        const { data: existing } = await supabase.from('lessons')
            .select('analysis_result').eq('id', lessonId).single();

        const failPayload: any = { analysis_status: 'failed' };
        if (!existing?.analysis_result?.summary) {
            failPayload.analysis_result = { error: err.message, failedAt: new Date().toISOString() };
        }
        await supabase.from('lessons').update(failPayload).eq('id', lessonId);
        throw err;
    }
}

// ─── Re-run (server-side only) ──────────────────────────

/** Re-run analysis for a lesson. Verifies embeddings, resets status, increments version. */
export async function rerunLessonAnalysis(
    supabase: SupabaseClient<any, any, any>,
    lessonId: string
): Promise<AnalysisResult> {
    // 1. Verify all embeddings exist
    const { count } = await supabase.from('document_sections')
        .select('id', { count: 'exact', head: true })
        .eq('lesson_id', lessonId).is('embedding', null);

    if (count && count > 0) {
        throw new Error(`${count} sections lack embeddings — run embed_sections first`);
    }

    // 2. N2 FIX: Reset status + increment version for traceability
    const { data: lesson } = await supabase.from('lessons')
        .select('version').eq('id', lessonId).single();

    await supabase.from('lessons')
        .update({
            analysis_status: 'embedded',                       // reset to pre-analysis state
            version: (lesson?.version || 1) + 1                // optimistic concurrency
        })
        .eq('id', lessonId);

    console.log(`[Analysis] Re-run requested for ${lessonId} (version ${(lesson?.version || 1) + 1})`);

    // 3. Run full focus extraction + analysis
    return generateLessonAnalysis(supabase, lessonId);
}
