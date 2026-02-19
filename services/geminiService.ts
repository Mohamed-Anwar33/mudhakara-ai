
import { AIResult, Source, HomeworkAIResult, ExamReviewResult, Lesson } from "../types.ts";
import { getFile } from "./storage.ts";

/**
 * دالة مركزية لاستدعاء وكيل الذكاء الاصطناعي السحابي (Netlify Function Proxy)
 */
const callGeminiProxy = async (payload: { 
  contents?: any; 
  content?: string;
  title?: string;
  systemInstruction?: string; 
  responseSchema?: any 
}) => {
  try {
    const response = await fetch('/.netlify/functions/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(`خطأ من الخادم (Status: ${response.status}): ${errData.error || 'فشل الاتصال بالذكاء الاصطناعي'}`);
    }

    const data = await response.json();
    return data;
  } catch (err: any) {
    throw new Error(err.message || "تعذر الاتصال بالوكيل السحابي");
  }
};

/**
 * جلب المحتوى الفعلي للمصدر من IndexedDB
 */
const fetchContent = async (s: Source) => {
  try {
    if (s.type === 'youtube') return `[فيديو يوتيوب مرجعي: ${s.content}]`;
    // جلب النص الفعلي من التخزين المحلي المربوط بالـ ID
    const stored = await getFile(s.id);
    return stored || s.content || "";
  } catch (e) { 
    console.warn("Failed to fetch storage for source:", s.id);
    return ""; 
  }
};

/**
 * المعالجة الشاملة لمحتوى الدرس وربطه بالذاكرة المرجعية
 */
export const processLessonContent = async (
  lessonTitle: string, 
  mainSource: Source, 
  supplements: Source[], 
  studentText: string = "", 
  sessionMode: string = "study"
): Promise<AIResult> => {
  // جلب نصوص المصادر المرجعية والدروس الإضافية
  const mainContentData = await fetchContent(mainSource);
  const supplementsData = await Promise.all(supplements.map(async (s) => {
    const content = await fetchContent(s);
    return `[مرفق إضافي للدرس: ${s.name}]\n${content}`;
  }));

  // دمج السياق الكامل
  const fullContext = `
    المصدر المرجعي الرئيسي (الكتاب): ${mainContentData.substring(0, 40000)}
    محتويات الدرس الحالي: ${supplementsData.join('\n\n').substring(0, 20000)}
    إضافات الطالب: ${studentText}
  `;

  // تعليمات النظام الصارمة
  const systemInstruction = `أنت "مساعد مذاكرة الذكي". حلل الدرس بناءً على "الذاكرة المجمعة" المرفقة.
  القواعد:
  1. لا تخرج عن سياق المرفقات.
  2. لخص النقاط بأسلوب أكاديمي سهل.
  3. لون المصطلحات بـ **كلمة**.
  4. صمم 4 أسئلة MCQ مع التوضيح بناءً على الفقرة المذكورة في المرجع.`;

  const payload = {
    contents: [{ parts: [{ text: `الدرس: ${lessonTitle}\n\nسياق الذاكرة:\n${fullContext}` }] }],
    systemInstruction,
    responseSchema: {
      type: "OBJECT",
      properties: {
        summary: { type: "STRING" },
        quizzes: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              question: { type: "STRING" },
              options: { type: "ARRAY", items: { type: "STRING" } },
              correctAnswer: { type: "INTEGER" },
              explanation: { type: "STRING" }
            },
            required: ["question", "options", "correctAnswer", "explanation"]
          }
        }
      }
    }
  };

  const result = await callGeminiProxy(payload);
  // فك تشفير النص المستلم من Gemini (والذي يكون JSON stringified في خاصية text)
  return JSON.parse(result.text || "{}");
};

/**
 * تحليل وحل الواجبات الدراسية
 */
export const analyzeHomeworkContent = async (
  homeworkTitle: string, homeworkDescription: string, homeworkSource: Source, mainSubjectSource?: Source
): Promise<HomeworkAIResult> => {
  const hwData = await fetchContent(homeworkSource);
  const subjectData = mainSubjectSource ? await fetchContent(mainSubjectSource) : "";

  const prompt = `حل الواجب "${homeworkTitle}" مع ربطه بمرجع المادة:
  الواجب: ${hwData}
  المرجع: ${subjectData.substring(0, 15000)}`;

  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    responseSchema: {
      type: "OBJECT",
      properties: {
        solutionSteps: { type: "ARRAY", items: { type: "OBJECT", properties: { step: { type: "STRING" }, explanation: { type: "STRING" } } } },
        finalAnswer: { type: "STRING" },
        correctionNote: { type: "STRING" },
        similarQuestions: { type: "ARRAY", items: { type: "OBJECT", properties: { question: { type: "STRING" }, answer: { type: "STRING" } } } }
      }
    }
  };

  const result = await callGeminiProxy(payload);
  return JSON.parse(result.text || "{}");
};

/**
 * توليد مراجعة نهائية لعدة دروس
 */
export const generateExamReview = async (subjectName: string, selectedLessons: Lesson[]): Promise<ExamReviewResult> => {
  const context = await Promise.all(selectedLessons.map(async l => {
    const data = await Promise.all(l.sources.map(s => fetchContent(s)));
    return `[ملخص درس ${l.title}]: ${data.join(' ').substring(0, 7000)}`;
  }));

  const payload = {
    contents: [{ parts: [{ text: `صمم مراجعة نهائية شاملة لـ ${subjectName} من هذه الدروس:\n${context.join('\n')}` }] }],
    responseSchema: {
      type: "OBJECT",
      properties: {
        comprehensiveSummary: { type: "STRING" },
        mcqs: { 
          type: "ARRAY", 
          items: { 
            type: "OBJECT", 
            properties: { 
              question: { type: "STRING" }, 
              options: { type: "ARRAY", items: { type: "STRING" } }, 
              correctAnswer: { type: "INTEGER" }, 
              explanation: { type: "STRING" } 
            } 
          } 
        }
      }
    }
  };

  const result = await callGeminiProxy(payload);
  return JSON.parse(result.text || "{}");
};
