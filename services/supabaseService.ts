
import { createClient } from '@supabase/supabase-js';
import { Subject, Lesson } from '../types.ts';

const supabaseUrl = (window as any).process?.env?.VITE_SUPABASE_URL;
const supabaseAnonKey = (window as any).process?.env?.VITE_SUPABASE_ANON_KEY;

export const supabase = (supabaseUrl && supabaseAnonKey && supabaseUrl !== "undefined") 
  ? createClient(supabaseUrl, supabaseAnonKey) 
  : null;

/**
 * دالّة لجلب جميع المواد
 */
export const fetchSubjects = async () => {
  if (!supabase) {
    console.warn("Supabase is not initialized. Using local storage only.");
    return [];
  }
  const { data, error } = await supabase.from('subjects').select('*');
  if (error) throw error;
  return data as Subject[];
};

/**
 * دالّة لإضافة أو تحديث مادة
 */
export const upsertSubject = async (subject: Subject) => {
  if (!supabase) return;
  const { error } = await supabase.from('subjects').upsert(subject);
  if (error) throw error;
};

/**
 * دالّة لحذف مادة
 */
export const removeSubject = async (id: string) => {
  if (!supabase) return;
  const { error } = await supabase.from('subjects').delete().eq('id', id);
  if (error) throw error;
};

/**
 * دالّة لتحديث درس
 */
export const upsertLesson = async (lesson: Lesson) => {
  if (!supabase) return;
  const { error } = await supabase.from('lessons').upsert(lesson);
  if (error) throw error;
};

/**
 * دالّة لحذف درس
 */
export const removeLesson = async (id: string) => {
  if (!supabase) return;
  const { error } = await supabase.from('lessons').delete().eq('id', id);
  if (error) throw error;
};

export const testSupabaseConnection = async () => {
  if (!supabase) {
    alert("⚠️ لا يمكن الاتصال بـ Supabase: المتغيرات VITE_SUPABASE_URL أو VITE_SUPABASE_ANON_KEY غير متوفرة في إعدادات Netlify.");
    return;
  }
  try {
    const { data, error } = await supabase.from('subjects').select('*').limit(1);
    if (error) throw error;
    alert("✅ الاتصال بـ Supabase يعمل بنجاح!");
  } catch (err: any) {
    console.error("❌ Supabase Error:", err.message);
    alert(`فشل الاتصال بـ Supabase: ${err.message}. تأكد من صحة المفاتيح وإعدادات الـ CORS في لوحة تحكم Supabase.`);
  }
};
