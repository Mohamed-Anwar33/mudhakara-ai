
import React, { useState, useEffect } from 'react';
import { HashRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import Onboarding from './pages/Onboarding.tsx';
import Dashboard from './pages/Dashboard.tsx';
import SubjectDetail from './pages/SubjectDetail.tsx';
import LessonDetail from './pages/LessonDetail.tsx';
import SubscriptionRequest from './pages/SubscriptionRequest.tsx';
import { UserPreferences, Subject, User } from './types.ts';
import { fetchSubjects, upsertSubject, removeSubject } from './services/supabaseService.ts';

const MOCK_SUBJECTS: Subject[] = [
  {
    id: "mock-sub-101",
    name: "مبادئ الحاسب",
    code: "CS 101",
    university: "جامعة القصيم",
    description: "مقدمة شاملة لعالم الحاسب والبرمجيات"
  }
];

const App: React.FC = () => {
  const [isInitializing, setIsInitializing] = useState(true);
  const [prefs, setPrefs] = useState<UserPreferences>({ university: '', onboarded: false });
  const [subjects, setSubjects] = useState<Subject[]>([]);

  useEffect(() => {
    const init = async () => {
      try {
        const savedPrefs = localStorage.getItem('mudhakara_prefs');
        if (savedPrefs) setPrefs(JSON.parse(savedPrefs));

        try {
          const cloudSubjects = await fetchSubjects();
          if (cloudSubjects && cloudSubjects.length > 0) {
            setSubjects(cloudSubjects);
            localStorage.setItem('mudhakara_subjects', JSON.stringify(cloudSubjects));
          } else {
            const savedSubjects = localStorage.getItem('mudhakara_subjects');
            setSubjects(savedSubjects ? JSON.parse(savedSubjects) : MOCK_SUBJECTS);
          }
        } catch (err) {
          const savedSubjects = localStorage.getItem('mudhakara_subjects');
          setSubjects(savedSubjects ? JSON.parse(savedSubjects) : MOCK_SUBJECTS);
        }
      } catch (e) {
        console.error("Initialization error:", e);
      } finally {
        setIsInitializing(false);
      }
    };
    init();
  }, []);

  const handleOnboard = (university: string, user: User) => {
    const newPrefs = { university, onboarded: true, user };
    setPrefs(newPrefs);
    localStorage.setItem('mudhakara_prefs', JSON.stringify(newPrefs));
  };

  const handleLogout = () => {
    localStorage.removeItem('mudhakara_prefs');
    setPrefs({ university: '', onboarded: false });
  };

  const addSubject = async (name: string, code: string, description?: string) => {
    const newSubject: Subject = {
      id: Math.random().toString(36).substr(2, 9),
      name,
      code,
      university: prefs.university,
      description
    };
    try {
      await upsertSubject(newSubject);
      const updated = [...subjects, newSubject];
      setSubjects(updated);
      localStorage.setItem('mudhakara_subjects', JSON.stringify(updated));
    } catch (e) { alert("فشل في مزامنة المادة مع السحابة"); }
  };

  const updateSubject = async (id: string, name: string, code: string, description?: string) => {
    const target = subjects.find(s => s.id === id);
    if (!target) return;
    const updatedSubject = { ...target, name, code, description };
    try {
      await upsertSubject(updatedSubject);
      const updated = subjects.map(s => s.id === id ? updatedSubject : s);
      setSubjects(updated);
      localStorage.setItem('mudhakara_subjects', JSON.stringify(updated));
    } catch (e) { alert("فشل في تحديث المادة سحابياً"); }
  };

  const deleteSubject = async (id: string) => {
    try {
      await removeSubject(id);
      const updated = subjects.filter(s => s.id !== id);
      setSubjects(updated);
      localStorage.setItem('mudhakara_subjects', JSON.stringify(updated));
    } catch (e) { alert("فشل في حذف المادة من السحابة"); }
  };

  if (isInitializing) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-slate-950 text-sky-500 font-['Cairo']">
        <div className="w-12 h-12 border-4 border-sky-900 border-t-sky-500 rounded-full animate-spin mb-6"></div>
        <p className="font-black text-lg animate-pulse">جاري تحضير المنصة...</p>
      </div>
    );
  }

  return (
    <Router>
      <div className="min-h-screen bg-slate-950 font-sans text-slate-100" dir="rtl">
        <Routes>
          {/* الصفحة الرئيسية أصبحت هي صفحة الهبوط وطلب الاشتراك */}
          <Route path="/" element={<SubscriptionRequest />} />
          
          <Route path="/login" element={!prefs.onboarded ? <Onboarding onComplete={handleOnboard} /> : <Navigate to="/dashboard" replace />} />
          
          <Route path="/dashboard" element={
            prefs.onboarded ? (
              <Dashboard 
                subjects={subjects} 
                onAddSubject={addSubject} 
                onDeleteSubject={deleteSubject}
                onUpdateSubject={updateSubject} 
                university={prefs.university} 
                user={prefs.user} 
                onLogout={handleLogout} 
              />
            ) : <Navigate to="/login" replace />
          } />
          <Route path="/subject/:id" element={prefs.onboarded ? <SubjectDetail subjects={subjects} setSubjects={setSubjects} /> : <Navigate to="/login" replace />} />
          <Route path="/lesson/:lessonId" element={prefs.onboarded ? <LessonDetail /> : <Navigate to="/login" replace />} />
          
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </Router>
  );
};

export default App;
