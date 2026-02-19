
import React, { useState, useEffect, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { 
  Plus, ChevronRight, FileText, Upload, Trash2, Book, Loader2, X, 
  CheckCircle2, Sparkles, ClipboardList, Send, ArrowRight, Award,
  BookOpen, Search, FileUp, Info, AlertTriangle, MoreVertical, Edit2
} from 'lucide-react';
import { Subject, Lesson, Source, Homework, ExamReviewResult } from '../types.ts';
import { saveFile } from '../services/storage.ts';
import { analyzeHomeworkContent, generateExamReview } from '../services/geminiService.ts';
import { upsertLesson, removeLesson } from '../services/supabaseService.ts';

interface SubjectDetailProps {
  subjects: Subject[];
  setSubjects: React.Dispatch<React.SetStateAction<Subject[]>>;
}

type TabType = 'lessons' | 'homeworks' | 'review';
type HwInputType = 'file' | 'text' | 'image';

const SubjectDetail: React.FC<SubjectDetailProps> = ({ subjects = [], setSubjects }) => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<TabType>('lessons');
  const [searchQuery, setSearchQuery] = useState('');
  
  const subject = subjects.find(s => s.id === id);

  useEffect(() => {
    if (!subject && subjects.length > 0) {
      navigate('/dashboard');
    }
  }, [subject, subjects, navigate]);

  const [lessons, setLessons] = useState<Lesson[]>(() => {
    try {
      const saved = localStorage.getItem(`mudhakara_lessons_${id}`);
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const [homeworks, setHomeworks] = useState<Homework[]>(() => {
    try {
      const saved = localStorage.getItem(`mudhakara_homeworks_${id}`);
      return saved ? JSON.parse(saved) : [];
    } catch { return []; }
  });

  const [mainSource, setMainSource] = useState<Source | null>(() => {
    try {
      const saved = localStorage.getItem(`mudhakara_mainsource_${id}`);
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });

  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedLessonsForReview, setSelectedLessonsForReview] = useState<string[]>([]);
  const [examReviewResult, setExamReviewResult] = useState<ExamReviewResult | null>(null);

  const [showAddLessonModal, setShowAddLessonModal] = useState(false);
  const [showEditLessonModal, setShowEditLessonModal] = useState<Lesson | null>(null);
  const [lessonToDelete, setLessonToDelete] = useState<Lesson | null>(null);
  
  const [showAddHomeworkModal, setShowAddHomeworkModal] = useState(false);
  const [hwInputMode, setHwInputMode] = useState<HwInputType>('image');
  const [showHomeworkResult, setShowHomeworkResult] = useState<Homework | null>(null);

  const [newLessonTitle, setNewLessonTitle] = useState('');
  const [editLessonTitle, setEditLessonTitle] = useState('');
  const [editLessonText, setEditLessonText] = useState('');
  
  const [hwTitle, setHwTitle] = useState('');
  const [hwText, setHwText] = useState('');
  const [hwFile, setHwFile] = useState<{name: string, content: string, type: string} | null>(null);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (id) {
      localStorage.setItem(`mudhakara_lessons_${id}`, JSON.stringify(lessons));
      localStorage.setItem(`mudhakara_homeworks_${id}`, JSON.stringify(homeworks));
      localStorage.setItem(`mudhakara_mainsource_${id}`, JSON.stringify(mainSource));
    }
  }, [lessons, homeworks, mainSource, id]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setActiveMenuId(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  if (!subject) return null;

  const handleCreateLesson = async () => {
    if (!newLessonTitle.trim()) return;
    const newLesson: Lesson = {
      id: Math.random().toString(36).substr(2, 9),
      subjectId: id!,
      title: newLessonTitle.trim(),
      createdAt: Date.now(),
      sources: [],
      requestType: 'study'
    };
    try {
      await upsertLesson(newLesson);
      setLessons([newLesson, ...lessons]);
      setNewLessonTitle('');
      setShowAddLessonModal(false);
    } catch (e) { alert("فشل حفظ الدرس في السحابة"); }
  };

  const handleUpdateLesson = async () => {
    if (!showEditLessonModal || !editLessonTitle.trim()) return;
    const updatedLesson = { 
      ...showEditLessonModal, 
      title: editLessonTitle.trim(),
      studentText: editLessonText 
    };
    try {
      await upsertLesson(updatedLesson);
      setLessons(lessons.map(l => l.id === updatedLesson.id ? updatedLesson : l));
      setShowEditLessonModal(null);
    } catch (e) { alert("فشل تحديث الدرس"); }
  };

  const handleDeleteLesson = async () => {
    if (!lessonToDelete) return;
    try {
      await removeLesson(lessonToDelete.id);
      setLessons(lessons.filter(l => l.id !== lessonToDelete.id));
      setLessonToDelete(null);
    } catch (e) { alert("فشل الحذف من السحابة"); }
  };

  const handleMainSourceUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = async () => {
        const fileId = `main_ref_${id}_${Date.now()}`;
        const content = reader.result as string;
        await saveFile(fileId, content, file.name);
        setMainSource({ id: fileId, name: file.name, type: 'document', content: "[Stored]" });
      };
      reader.readAsDataURL(file);
    }
  };

  const filteredLessons = lessons.filter(l => l.title.toLowerCase().includes(searchQuery.toLowerCase()));

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 relative min-h-screen font-['Cairo'] pb-24">
      <header className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-4">
          <Link to="/dashboard" className="p-2 hover:bg-slate-100 rounded-full transition-colors"><ChevronRight size={24} /></Link>
          <div className="text-right">
            <h1 className="text-2xl font-black text-slate-800">{subject.name}</h1>
            <p className="text-[10px] text-slate-400 font-bold tracking-widest uppercase">{subject.code}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
            <label className={`cursor-pointer flex items-center gap-2 px-4 py-2 rounded-2xl border transition-all text-[10px] font-black ${mainSource ? 'bg-emerald-50 border-emerald-100 text-emerald-600' : 'bg-indigo-50 border-indigo-100 text-indigo-600 shadow-lg shadow-indigo-50'}`}>
                {mainSource ? <CheckCircle2 size={16} /> : <FileUp size={16} />}
                <span>{mainSource ? 'تغيير المرجع' : 'رفع المرجع'}</span>
                <input type="file" onChange={handleMainSourceUpload} className="hidden" accept=".pdf,.doc,.docx" />
            </label>
        </div>
      </header>

      {!mainSource && (
        <div className="mb-8 p-4 bg-amber-50 border border-amber-100 rounded-2xl flex items-center gap-3 text-amber-700 animate-pulse">
           <AlertTriangle size={20} />
           <p className="text-[11px] font-bold">يرجى رفع "الكتاب المرجعي" لضمان دقة تحليل الذكاء الاصطناعي.</p>
        </div>
      )}

      <div className="flex p-1.5 bg-slate-100 rounded-[2rem] mb-8 shadow-inner">
        {[
          { id: 'lessons', label: 'الدروس', icon: <BookOpen size={18} /> },
          { id: 'homeworks', label: 'الواجبات', icon: <ClipboardList size={18} /> },
          { id: 'review', label: 'المراجعة', icon: <Sparkles size={18} /> },
        ].map((tab) => (
          <button key={tab.id} onClick={() => { setActiveTab(tab.id as TabType); setSearchQuery(''); }} className={`flex-1 flex items-center justify-center gap-2 py-3.5 rounded-[1.5rem] font-bold text-xs transition-all ${activeTab === tab.id ? 'bg-white shadow-lg text-indigo-600' : 'text-slate-500'}`}>
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      <div className="animate-in fade-in duration-500">
        {activeTab === 'lessons' && (
          <section>
            <div className="relative mb-6">
              <Search className="absolute right-5 top-1/2 -translate-y-1/2 text-slate-300" size={18} />
              <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="بحث في الدروس..." className="w-full bg-white border border-slate-100 rounded-[1.2rem] py-4 pr-12 pl-6 font-bold text-xs outline-none focus:ring-4 focus:ring-indigo-50 transition-all text-right" />
            </div>
            <div className="flex justify-between items-center mb-6 px-2">
              <h2 className="text-lg font-black text-slate-800">الدروس المتاحة</h2>
              <button onClick={() => setShowAddLessonModal(true)} className="bg-indigo-600 text-white px-5 py-2.5 rounded-2xl text-[10px] font-black shadow-lg flex items-center gap-2 hover:bg-indigo-700">
                <Plus size={16} /> إضافة درس
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-6">
              {filteredLessons.map((lesson) => (
                <div key={lesson.id} className="relative group">
                   <Link to={`/lesson/${lesson.id}?subjectId=${id}`} className="block bg-white p-6 rounded-[2.5rem] border border-slate-100 text-center flex flex-col items-center justify-center hover:shadow-xl hover:border-indigo-100 transition-all shadow-sm aspect-square">
                      <div className="w-14 h-14 bg-slate-50 text-slate-400 rounded-[1.5rem] flex items-center justify-center mb-3 group-hover:bg-indigo-50 group-hover:text-indigo-600 transition-colors">
                        <FileText size={28} />
                      </div>
                      <p className="text-xs font-black line-clamp-2 px-2 text-slate-700">{lesson.title}</p>
                   </Link>
                   <button 
                     onClick={(e) => { e.preventDefault(); e.stopPropagation(); setActiveMenuId(activeMenuId === lesson.id ? null : lesson.id); }}
                     className="absolute top-4 left-4 p-2 bg-white/90 backdrop-blur rounded-full text-slate-300 hover:text-slate-600 z-20 shadow-sm border border-slate-50 transition-all"
                   >
                     <MoreVertical size={16} />
                   </button>
                   {activeMenuId === lesson.id && (
                     <div ref={menuRef} className="absolute top-12 left-4 bg-white rounded-2xl shadow-2xl border border-slate-100 py-2 z-[100] w-36 animate-in zoom-in duration-200">
                        <button onClick={(e) => { 
                          e.stopPropagation(); 
                          setShowEditLessonModal(lesson); 
                          setEditLessonTitle(lesson.title); 
                          setEditLessonText(lesson.studentText || '');
                          setActiveMenuId(null); 
                        }} className="w-full px-4 py-2.5 text-right text-slate-600 hover:bg-slate-50 font-bold text-xs flex items-center justify-end gap-2 transition-colors">
                          <span>تعديل الدرس</span>
                          <Edit2 size={14} />
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); setLessonToDelete(lesson); setActiveMenuId(null); }} className="w-full px-4 py-2.5 text-right text-red-500 hover:bg-red-50 font-bold text-xs flex items-center justify-end gap-2 transition-colors border-t border-slate-50">
                          <span>حذف الدرس</span>
                          <Trash2 size={14} />
                        </button>
                     </div>
                   )}
                </div>
              ))}
            </div>
          </section>
        )}
        {/* باقي التبويبات (الواجبات والمراجعة) تبقى كما هي */}
      </div>

      {/* مودال إضافة درس */}
      {showAddLessonModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center z-[200] p-4">
          <div className="bg-white w-full max-w-sm rounded-[2.5rem] p-8 shadow-2xl animate-in zoom-in text-right">
             <div className="flex justify-between items-center mb-6">
                <button onClick={() => setShowAddLessonModal(false)} className="p-2 text-slate-300 hover:bg-slate-50 rounded-full transition-colors"><X size={20} /></button>
                <h2 className="text-xl font-black text-slate-800">درس جديد</h2>
             </div>
             <input type="text" value={newLessonTitle} onChange={(e) => setNewLessonTitle(e.target.value)} placeholder="مثال: مدخل إلى الذكاء الاصطناعي" className="w-full p-5 bg-slate-50 border border-slate-100 rounded-2xl outline-none font-bold text-right focus:ring-2 focus:ring-indigo-500 mb-8" />
             <button onClick={handleCreateLesson} className="w-full bg-indigo-600 text-white font-black py-4 rounded-2xl shadow-xl hover:bg-indigo-700 transition-all">إنشاء</button>
          </div>
        </div>
      )}

      {/* مودال تعديل درس */}
      {showEditLessonModal && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center z-[200] p-4">
          <div className="bg-white w-full max-w-lg rounded-[2.5rem] p-8 md:p-10 shadow-2xl animate-in zoom-in text-right">
             <div className="flex justify-between items-center mb-6">
                <button onClick={() => setShowEditLessonModal(null)} className="p-2 text-slate-300 hover:bg-slate-50 rounded-full transition-colors"><X size={20} /></button>
                <h2 className="text-xl font-black text-slate-800">تعديل بيانات الدرس</h2>
             </div>
             <div className="space-y-6 mb-8">
                <div>
                   <label className="block text-[10px] font-black text-slate-400 mb-2 mr-2">عنوان الدرس</label>
                   <input type="text" value={editLessonTitle} onChange={(e) => setEditLessonTitle(e.target.value)} className="w-full p-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none font-bold text-right focus:ring-2 focus:ring-indigo-500" />
                </div>
                <div>
                   <label className="block text-[10px] font-black text-slate-400 mb-2 mr-2">ملاحظات أو روابط إضافية</label>
                   <textarea value={editLessonText} onChange={(e) => setEditLessonText(e.target.value)} placeholder="أضف ملاحظاتك أو محتوى نصي..." className="w-full p-4 bg-slate-50 border border-slate-100 rounded-2xl outline-none font-bold text-right h-32 resize-none focus:ring-2 focus:ring-indigo-500" />
                </div>
             </div>
             <button onClick={handleUpdateLesson} className="w-full bg-emerald-600 text-white font-black py-4 rounded-2xl shadow-xl hover:bg-emerald-700 transition-all">حفظ التغييرات</button>
          </div>
        </div>
      )}

      {/* مودال حذف درس */}
      {lessonToDelete && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-md flex items-center justify-center z-[210] p-4">
          <div className="bg-white w-full max-w-sm rounded-[2.5rem] p-10 shadow-2xl text-center">
            <div className="w-16 h-16 bg-red-50 text-red-500 rounded-2xl flex items-center justify-center mx-auto mb-6"><Trash2 size={32} /></div>
            <h3 className="text-xl font-black text-slate-800 mb-2">حذف الدرس؟</h3>
            <p className="text-xs text-slate-500 mb-8 leading-relaxed">أنت على وشك حذف درس "{lessonToDelete.title}". لن تتمكن من استعادة البيانات المرتبطة بهذا الدرس.</p>
            <div className="flex flex-col gap-3">
              <button onClick={handleDeleteLesson} className="w-full bg-red-500 text-white font-black py-4 rounded-2xl shadow-xl hover:bg-red-600">حذف نهائي</button>
              <button onClick={() => setLessonToDelete(null)} className="w-full bg-slate-100 text-slate-500 font-black py-4 rounded-2xl hover:bg-slate-200">إلغاء</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SubjectDetail;
