import React, { useState, useEffect, useRef } from 'react';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  doc,
  writeBatch,
  setDoc,
  deleteDoc,
  updateDoc,
  onSnapshot,
} from 'firebase/firestore';
import {
  Sparkles,
  Plus,
  Trash2,
  Check,
  Calendar,
  Mic,
  MicOff,
  LogOut,
  Clock,
  ArrowRight,
  Search,
  RotateCcw,
  CheckCircle,
  Circle,
  AlertCircle,
  Filter,
  CalendarPlus,
  User as UserIcon,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { Task, TaskStatus, Priority, UserState } from './types';

// Simple fallback guest user ID
const GUEST_USER_ID = 'guest_user';

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [isGuest, setIsGuest] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  // App State
  const [tasks, setTasks] = useState<Task[]>([]);
  const [nudge, setNudge] = useState<string>(
    'Welcome to Pacer. Enter a free-text goal or schedule below to set your momentum.'
  );
  const [inputText, setInputText] = useState<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [selectedDayOffset, setSelectedDayOffset] = useState<number | null>(null);
  const [parsingError, setParsingError] = useState<string | null>(null);

  // Speech Recognition ref
  const recognitionRef = useRef<any>(null);

  // Monitor Authentication
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      if (currentUser) {
        setUser(currentUser);
        setIsGuest(false);
      } else {
        // Look for existing guest preference
        const wasGuest = localStorage.getItem('pacer_is_guest') === 'true';
        if (wasGuest) {
          setIsGuest(true);
        }
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Sync tasks and UserState from either Firestore or LocalStorage
  useEffect(() => {
    const currentUserId = user?.uid || (isGuest ? GUEST_USER_ID : null);
    if (!currentUserId) {
      setTasks([]);
      return;
    }

    if (isGuest) {
      // Load from LocalStorage
      const localTasks = localStorage.getItem(`pacer_tasks_${currentUserId}`);
      const localNudge = localStorage.getItem(`pacer_nudge_${currentUserId}`);
      if (localTasks) {
        setTasks(JSON.parse(localTasks));
      } else {
        setTasks([]);
      }
      if (localNudge) {
        setNudge(localNudge);
      } else {
        setNudge('Welcome back to Pacer Guest mode. Type a task to populate your runway.');
      }
    } else {
      // Real-time Firestore Sync
      const tasksPath = `users/${currentUserId}/tasks`;
      const unsubscribeTasks = onSnapshot(
        collection(db, 'users', currentUserId, 'tasks'),
        (snapshot) => {
          const fetchedTasks: Task[] = [];
          snapshot.forEach((docSnap) => {
            fetchedTasks.push(docSnap.data() as Task);
          });
          setTasks(fetchedTasks);
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, tasksPath);
        }
      );

      const statePath = `users/${currentUserId}/state/current`;
      const unsubscribeState = onSnapshot(
        doc(db, 'users', currentUserId, 'state', 'current'),
        (docSnap) => {
          if (docSnap.exists()) {
            const data = docSnap.data() as UserState;
            setNudge(data.latestNudge);
          }
        },
        (error) => {
          handleFirestoreError(error, OperationType.GET, statePath);
        }
      );

      return () => {
        unsubscribeTasks();
        unsubscribeState();
      };
    }
  }, [user, isGuest]);

  // Sync Guest changes to LocalStorage
  const saveGuestData = (updatedTasks: Task[], updatedNudge?: string) => {
    if (!isGuest) return;
    localStorage.setItem(`pacer_tasks_${GUEST_USER_ID}`, JSON.stringify(updatedTasks));
    setTasks(updatedTasks);
    if (updatedNudge !== undefined) {
      localStorage.setItem(`pacer_nudge_${GUEST_USER_ID}`, updatedNudge);
      setNudge(updatedNudge);
    }
  };

  // Setup Voice-to-Text Speech Recognition
  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.lang = 'en-US';

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognition.onresult = (event: any) => {
        const transcript = event.results[0][0].transcript;
        if (transcript) {
          setInputText((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };

      recognition.onerror = (event: any) => {
        console.error('Speech Recognition Error:', event.error);
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    }
  }, []);

  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert('Speech recognition is not supported in this browser.');
      return;
    }
    if (isListening) {
      recognitionRef.current.stop();
    } else {
      recognitionRef.current.start();
    }
  };

  // Parse task command through Gemini server proxy
  const handleTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim()) return;

    const currentUserId = user?.uid || (isGuest ? GUEST_USER_ID : null);
    if (!currentUserId) return;

    setIsParsing(true);
    setParsingError(null);

    try {
      const localTimeStr = new Date().toISOString();
      // Send current pending tasks for context re-ranking
      const pendingTasks = tasks.filter((t) => t.status === 'pending');

      const response = await fetch('/api/parse-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputText,
          currentTasks: pendingTasks,
          localTimeStr,
        }),
      });

      if (!response.ok) {
        const errData = await response.json();
        throw new Error(errData.error || 'Failed to analyze task');
      }

      const { newTasks: parsedNewTasks, reRankedAll, nudge: newNudge } = await response.json();

      // Create Task Objects and batch update database
      const timestamp = new Date().toISOString();
      const currentUserId = user?.uid || GUEST_USER_ID;

      // Map newly parsed tasks
      const createdTasks: Task[] = parsedNewTasks.map((pt: any, index: number) => {
        // Resolve priority, rank, reason from reRankedAll mapping
        const rankingInfo = reRankedAll.find((r: any) => r.id === pt.id) || {
          priority: 'medium',
          rank: tasks.length + index,
          reason: 'Scheduled on runway.',
        };

        // Create random standard doc ID if authenticated, or use temporary ID if guest
        const taskDocId = !isGuest
          ? doc(collection(db, 'users', currentUserId, 'tasks')).id
          : `guest-task-${Date.now()}-${index}`;

        return {
          id: taskDocId,
          title: pt.title,
          deadline: pt.deadline,
          category: pt.category,
          estimatedMinutes: pt.estimatedMinutes,
          userId: currentUserId,
          status: 'pending' as TaskStatus,
          priority: rankingInfo.priority as Priority,
          rank: rankingInfo.rank,
          reason: rankingInfo.reason,
          createdAt: timestamp,
          completedAt: null,
        };
      });

      // Update ranking for existing tasks that were returned in reRankedAll
      const updatedExistingTasks = tasks.map((existingTask) => {
        const rankingInfo = reRankedAll.find((r: any) => r.id === existingTask.id);
        if (rankingInfo) {
          return {
            ...existingTask,
            priority: rankingInfo.priority as Priority,
            rank: rankingInfo.rank,
            reason: rankingInfo.reason,
          };
        }
        return existingTask;
      });

      const finalAllTasks = [...updatedExistingTasks, ...createdTasks];

      if (isGuest) {
        // Save Guest
        saveGuestData(finalAllTasks, newNudge);
      } else {
        // Firestore batch update
        const batch = writeBatch(db);

        // Write new tasks
        createdTasks.forEach((t) => {
          const ref = doc(db, 'users', currentUserId, 'tasks', t.id);
          batch.set(ref, t);
        });

        // Update rank/priority/reason of existing tasks
        updatedExistingTasks.forEach((t) => {
          if (t.status === 'pending') {
            const ref = doc(db, 'users', currentUserId, 'tasks', t.id);
            batch.update(ref, {
              priority: t.priority,
              rank: t.rank,
              reason: t.reason,
            });
          }
        });

        // Update User State (Nudge)
        const userStateRef = doc(db, 'users', currentUserId, 'state', 'current');
        batch.set(userStateRef, {
          userId: currentUserId,
          latestNudge: newNudge,
          updatedAt: timestamp,
        });

        const batchPath = `users/${currentUserId}/batch`;
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, batchPath);
        }
      }

      setInputText('');
    } catch (err: any) {
      console.error(err);
      setParsingError(err.message || 'Error occurred while communicating with Pacer Engine.');
    } finally {
      setIsParsing(false);
    }
  };

  // Mark task completed
  const handleMarkDone = async (task: Task) => {
    const currentUserId = user?.uid || (isGuest ? GUEST_USER_ID : null);
    if (!currentUserId) return;

    const isPending = task.status === 'pending';
    const nextStatus: TaskStatus = isPending ? 'done' : 'pending';
    const completedAt = isPending ? new Date().toISOString() : null;

    const updatedTasks = tasks.map((t) =>
      t.id === task.id ? { ...t, status: nextStatus, completedAt } : t
    );

    if (isGuest) {
      saveGuestData(updatedTasks);
    } else {
      const taskRef = doc(db, 'users', currentUserId, 'tasks', task.id);
      const path = `users/${currentUserId}/tasks/${task.id}`;
      try {
        await updateDoc(taskRef, {
          status: nextStatus,
          completedAt,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    }
  };

  // Delete task
  const handleDeleteTask = async (taskId: string) => {
    const currentUserId = user?.uid || (isGuest ? GUEST_USER_ID : null);
    if (!currentUserId) return;

    const updatedTasks = tasks.filter((t) => t.id !== taskId);

    if (isGuest) {
      saveGuestData(updatedTasks);
    } else {
      const taskRef = doc(db, 'users', currentUserId, 'tasks', taskId);
      const path = `users/${currentUserId}/tasks/${taskId}`;
      try {
        await deleteDoc(taskRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  };

  // Authentication Handlers
  const handleSignIn = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      console.error('Google Sign In Error:', error);
    }
  };

  const handleGuestMode = () => {
    setIsGuest(true);
    localStorage.setItem('pacer_is_guest', 'true');
  };

  const handleSignOut = async () => {
    if (isGuest) {
      setIsGuest(false);
      localStorage.removeItem('pacer_is_guest');
    } else {
      await signOut(auth);
    }
  };

  // 7-Day runway helper calculation
  const get7DayTimeline = () => {
    const timeline = [];
    const today = new Date();
    for (let i = 0; i < 7; i++) {
      const day = new Date(today);
      day.setDate(today.getDate() + i);
      timeline.push(day);
    }
    return timeline;
  };

  const timelineDays = get7DayTimeline();

  // Get tasks due on a specific timeline day
  const getTasksForTimelineDay = (date: Date) => {
    return tasks.filter((t) => {
      if (t.status !== 'pending') return false;
      const deadlineDate = new Date(t.deadline);
      return (
        deadlineDate.getDate() === date.getDate() &&
        deadlineDate.getMonth() === date.getMonth() &&
        deadlineDate.getFullYear() === date.getFullYear()
      );
    });
  };

  // Format task due string elegantly
  const getDueString = (deadlineStr: string) => {
    const deadline = new Date(deadlineStr);
    const now = new Date();
    const diffMs = deadline.getTime() - now.getTime();
    const diffHours = Math.round(diffMs / (1000 * 60 * 60));

    if (diffMs < 0) {
      return 'Overdue';
    }

    if (diffHours < 24) {
      if (diffHours === 0) {
        const diffMins = Math.round(diffMs / (1000 * 60));
        return `Due in ${diffMins} min`;
      }
      return `Due in ${diffHours} hr`;
    }

    const diffDays = Math.round(diffHours / 24);
    if (diffDays === 1) return 'Due tomorrow';
    return `Due in ${diffDays} days`;
  };

  // Prefilled Google Calendar link generator
  const getGoogleCalendarUrl = (task: Task) => {
    const title = encodeURIComponent(task.title);
    const details = encodeURIComponent(
      `Pacer AI Rank: #${task.rank + 1}\nCategory: ${task.category}\n\nAI Scheduling Reason:\n${task.reason}`
    );

    const deadlineDate = new Date(task.deadline);
    const startDate = new Date(deadlineDate.getTime() - (task.estimatedMinutes || 30) * 60000);

    const formatGCalDate = (d: Date) => {
      return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    };

    const dates = `${formatGCalDate(startDate)}/${formatGCalDate(deadlineDate)}`;
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&dates=${dates}&details=${details}&sf=true&output=xml`;
  };

  // Handle action button click on Nudge (focuses or highlights the top ranked task)
  const handleEngageTopTask = () => {
    const topTask = tasks
      .filter((t) => t.status === 'pending')
      .sort((a, b) => a.rank - b.rank)[0];

    if (topTask) {
      const element = document.getElementById(`task-card-${topTask.id}`);
      if (element) {
        element.scrollIntoView({ behavior: 'smooth', block: 'center' });
        element.classList.add('ring-2', 'ring-[#f59e0b]', 'shadow-[0_0_15px_rgba(245,158,11,0.3)]');
        setTimeout(() => {
          element.classList.remove('ring-2', 'ring-[#f59e0b]', 'shadow-[0_0_15px_rgba(245,158,11,0.3)]');
        }, 3000);
      }
    }
  };

  // Determine current active filter text
  const getActiveFilterLabel = () => {
    if (selectedDayOffset === null) return 'All Pending Tasks';
    const date = timelineDays[selectedDayOffset];
    const isToday = selectedDayOffset === 0;
    const isTomorrow = selectedDayOffset === 1;
    if (isToday) return "Due Today";
    if (isTomorrow) return "Due Tomorrow";
    return `Due on ${date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}`;
  };

  // Priority color config
  const priorityColors = {
    high: { dot: 'bg-[#fb7185]', text: 'text-[#fb7185]', border: 'border-[#fb7185]/20', bg: 'bg-[#fb7185]/10', bar: 'bg-[#fb7185]' },
    medium: { dot: 'bg-[#f59e0b]', text: 'text-[#f59e0b]', border: 'border-[#f59e0b]/20', bg: 'bg-[#f59e0b]/10', bar: 'bg-[#f59e0b]' },
    low: { dot: 'bg-[#14b8a6]', text: 'text-[#14b8a6]', border: 'border-[#14b8a6]/20', bg: 'bg-[#14b8a6]/10', bar: 'bg-[#14b8a6]' },
  };

  // Filter tasks by selected Runway Day
  const filteredTasks = tasks.filter((t) => {
    if (selectedDayOffset === null) return true;
    const targetDate = timelineDays[selectedDayOffset];
    const tDate = new Date(t.deadline);
    return (
      tDate.getDate() === targetDate.getDate() &&
      tDate.getMonth() === targetDate.getMonth() &&
      tDate.getFullYear() === targetDate.getFullYear()
    );
  });

  const pendingSortedTasks = filteredTasks
    .filter((t) => t.status === 'pending')
    .sort((a, b) => a.rank - b.rank);

  const completedSortedTasks = filteredTasks
    .filter((t) => t.status === 'done')
    .sort((a, b) => {
      const aTime = a.completedAt ? new Date(a.completedAt).getTime() : 0;
      const bTime = b.completedAt ? new Date(b.completedAt).getTime() : 0;
      return bTime - aTime;
    });

  if (loading) {
    return (
      <div className="min-h-screen bg-[#12151a] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-10 h-10 border-4 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
          <span className="font-display text-sm tracking-widest text-amber-500 uppercase">Synchronizing Runway...</span>
        </div>
      </div>
    );
  }

  // Logged Out landing page
  if (!user && !isGuest) {
    return (
      <div className="min-h-screen bg-[#12151a] flex flex-col justify-between p-6 selection:bg-amber-500/30 selection:text-white">
        {/* Navigation */}
        <header className="max-w-7xl mx-auto w-full flex justify-between items-center py-4">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 animate-pulse"></span>
            <span className="font-display text-xl font-bold tracking-widest text-white">PACER</span>
          </div>
          <span className="font-mono text-xs text-[#52637a]">SYSTEM v1.2</span>
        </header>

        {/* Hero Section */}
        <main className="max-w-md mx-auto w-full flex-grow flex flex-col justify-center text-center gap-8 py-12">
          <div className="space-y-4">
            <h1 className="font-display text-4xl font-extrabold tracking-tight text-white leading-tight">
              Velocity and Structure. <br />
              <span className="text-amber-500">Scheduled by AI.</span>
            </h1>
            <p className="text-sm text-[#8c9fb8] leading-relaxed max-w-sm mx-auto">
              Dictate or type your free-form agenda. Pacer uses Gemini to instantly resolve deadlines, re-rank your entire day by gravity, and generate proactive momentum nudges.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <button
              onClick={handleSignIn}
              id="google-signin-btn"
              className="w-full flex items-center justify-center gap-3 py-3 px-4 bg-white text-gray-900 rounded-lg font-medium text-sm hover:bg-gray-100 transition duration-200 shadow-lg shadow-white/5 active:scale-[0.98]"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l3.66-2.85z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.85c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              Sign In with Google
            </button>

            <div className="relative flex py-2 items-center">
              <div className="flex-grow border-t border-[#1d2430]"></div>
              <span className="flex-shrink mx-4 text-xs font-mono text-[#52637a]">OR</span>
              <div className="flex-grow border-t border-[#1d2430]"></div>
            </div>

            <button
              onClick={handleGuestMode}
              id="guest-mode-btn"
              className="w-full py-3 px-4 bg-[#181d26] text-[#b2c3d9] border border-[#252e3d] rounded-lg font-medium text-sm hover:bg-[#202733] hover:text-white transition duration-200 active:scale-[0.98]"
            >
              Continue as Guest (Local Mode)
            </button>
          </div>
        </main>

        <footer className="max-w-7xl mx-auto w-full text-center py-4 font-mono text-[10px] text-[#425064]">
          Zero alarms. Just clean trajectory. Powered by Gemini.
        </footer>
      </div>
    );
  }

  const formattedDate = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric'
  }).toUpperCase();

  return (
    <div className="min-h-screen bg-[#12151a] text-[#fefaf6] selection:bg-amber-500/30">
      <div className="max-w-4xl mx-auto px-6 py-8 space-y-8 pb-32">
        
        {/* Header */}
        <header className="flex items-center justify-between pb-6 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-amber-500 rounded-full flex items-center justify-center">
              <div className="w-4 h-4 border-2 border-[#12151a] rounded-full"></div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight font-display text-white">PACER</h1>
          </div>
          <div className="flex items-center gap-4 text-xs font-medium text-white/40 tracking-widest">
            <span className="hidden sm:inline">{formattedDate}</span>
            <div className="flex items-center gap-2 bg-white/5 py-1 px-3 border border-white/10 rounded-full font-mono text-white/60">
              <span className="max-w-[120px] truncate">
                {isGuest ? 'GUEST' : user?.displayName || user?.email}
              </span>
              <div className="h-3 w-[1px] bg-white/10 mx-1"></div>
              <button
                onClick={handleSignOut}
                id="signout-btn"
                title="Sign Out"
                className="hover:text-rose-400 transition cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Hero Nudge Panel */}
        <section
          id="hero-nudge-panel"
          className="relative bg-gradient-to-br from-white/5 to-transparent border border-white/10 rounded-2xl p-8 overflow-hidden shadow-xl"
        >
          {/* Subtle circle background decoration */}
          <div className="absolute top-0 right-0 p-4 opacity-10 pointer-events-none">
            <svg className="w-32 h-32 text-amber-500" viewBox="0 0 100 100">
              <circle cx="50" cy="50" r="40" stroke="currentColor" strokeWidth="1.5" fill="none"/>
            </svg>
          </div>

          <div className="max-w-2xl">
            <span className="text-[10px] uppercase tracking-[0.2em] text-amber-500 font-bold mb-3 block">
              Priority Nudge
            </span>
            <h2 className="text-2xl md:text-3xl font-light mb-6 leading-tight text-white">
              {nudge}
            </h2>
            <div className="flex gap-4">
              <button
                onClick={handleEngageTopTask}
                id="engage-top-task-btn"
                className="px-6 py-3 bg-amber-500 text-[#12151a] font-bold rounded-lg hover:bg-amber-400 transition-colors cursor-pointer shadow-md shadow-amber-500/10 active:scale-[0.98]"
              >
                Engage Runway
              </button>
            </div>
          </div>
        </section>

        {/* Command Input Bar */}
        <section id="command-bar-section" className="space-y-3">
          <form onSubmit={handleTaskSubmit} className="relative">
            <div className="relative flex items-center">
              <div className="absolute left-4 text-white/30 pointer-events-none">
                <Search className="w-5 h-5" />
              </div>
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Submit assignment Friday 5pm, Dentist Tuesday 10am..."
                className="w-full bg-white/5 border border-white/10 rounded-2xl py-4.5 pl-12 pr-28 focus:outline-none focus:border-amber-500/50 transition-all placeholder:text-white/20 text-lg text-white"
                disabled={isParsing}
              />
              <div className="absolute right-4 flex gap-2">
                <button
                  type="button"
                  onClick={toggleListening}
                  id="voice-mic-btn"
                  title={isListening ? 'Stop listening' : 'Start voice-to-text dictation'}
                  className={`p-2.5 rounded-xl transition-all cursor-pointer ${
                    isListening
                      ? 'bg-rose-500/20 text-rose-400 border border-rose-500/40'
                      : 'text-white/30 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <Mic className={`w-5 h-5 ${isListening ? 'animate-pulse' : ''}`} />
                </button>
                <button
                  type="submit"
                  id="command-submit-btn"
                  disabled={isParsing || !inputText.trim()}
                  className="p-2.5 bg-amber-500 disabled:bg-white/5 text-[#12151a] disabled:text-white/20 rounded-xl hover:bg-amber-400 transition-colors cursor-pointer flex items-center justify-center"
                >
                  {isParsing ? (
                    <div className="w-5 h-5 border-2 border-[#12151a] border-t-transparent rounded-full animate-spin"></div>
                  ) : (
                    <Plus className="w-5 h-5" />
                  )}
                </button>
              </div>
            </div>
          </form>

          {/* Parsing Errors or Status */}
          <AnimatePresence>
            {parsingError && (
              <motion.div
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -5 }}
                className="flex items-center gap-2 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 rounded-lg text-xs font-mono"
              >
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{parsingError}</span>
              </motion.div>
            )}
            {isParsing && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="text-xs font-mono text-amber-500 flex items-center gap-2"
              >
                <div className="w-3 h-3 border-2 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
                Pacer engine is re-ranking trajectory and compiling priorities...
              </motion.div>
            )}
          </AnimatePresence>

          <p className="text-xs text-white/30 px-1 font-mono">
            <span className="text-amber-500 font-bold">Pro-tip:</span> Type relativities like "friday 3pm" or "tomorrow 9am" and let Gemini schedule the Runway.
          </p>
        </section>

        {/* Timeline (The Runway) */}
        <section id="runway-section" className="space-y-4">
          <div className="flex justify-between items-end mb-4">
            <h3 className="text-sm font-semibold uppercase tracking-widest text-white/60">The Runway</h3>
            {selectedDayOffset !== null ? (
              <button
                onClick={() => setSelectedDayOffset(null)}
                id="clear-timeline-filter"
                className="text-xs text-amber-500 hover:text-amber-400 transition flex items-center gap-1 cursor-pointer font-mono"
              >
                <RotateCcw className="w-3 h-3" /> Reset Filter
              </button>
            ) : (
              <span className="text-xs text-white/30">Next 7 Days</span>
            )}
          </div>

          <div className="grid grid-cols-7 gap-px bg-white/10 border border-white/10 rounded-xl overflow-hidden">
            {timelineDays.map((day, offset) => {
              const dayTasks = getTasksForTimelineDay(day);
              const isSelected = selectedDayOffset === offset;
              const isToday = offset === 0;

              // Categorize priority count for the day
              const highTasks = dayTasks.filter((t) => t.priority === 'high');
              const medTasks = dayTasks.filter((t) => t.priority === 'medium');
              const lowTasks = dayTasks.filter((t) => t.priority === 'low');

              return (
                <button
                  key={offset}
                  id={`runway-day-${offset}`}
                  onClick={() => setSelectedDayOffset(isSelected ? null : offset)}
                  className={`p-4 flex flex-col items-center gap-4 transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white/10'
                      : isToday
                      ? 'bg-white/5'
                      : 'bg-[#12151a] hover:bg-white/[0.02]'
                  }`}
                >
                  <span className="text-[10px] text-white/40 uppercase font-mono tracking-wider">
                    {isToday ? 'Today' : day.toLocaleDateString('en-US', { weekday: 'short' })}
                  </span>
                  <span className={`text-lg font-bold ${isToday ? 'text-amber-500' : 'text-white'}`}>
                    {day.getDate()}
                  </span>

                  {/* Priority dots indicating task workload */}
                  <div className="flex justify-center gap-1.5 h-1.5">
                    {highTasks.map((t) => (
                      <span key={t.id} className="w-1.5 h-1.5 rounded-full bg-[#fb7185]" title="High Priority"></span>
                    ))}
                    {medTasks.map((t) => (
                      <span key={t.id} className="w-1.5 h-1.5 rounded-full bg-[#f59e0b]" title="Medium Priority"></span>
                    ))}
                    {lowTasks.map((t) => (
                      <span key={t.id} className="w-1.5 h-1.5 rounded-full bg-[#14b8a6]" title="Low Priority"></span>
                    ))}
                    {dayTasks.length === 0 && (
                      <span className="w-1 h-1 rounded-full bg-white/10"></span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Task lists (Active & Completed) */}
        <section id="tasks-section" className="space-y-6">
          <div className="flex justify-between items-center mb-4">
            <h3 className="text-sm font-semibold uppercase tracking-widest text-white/60">
              {getActiveFilterLabel()}
            </h3>
            <div className="flex gap-4 text-xs font-mono text-white/40">
              <span className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-[#fb7185]"></div> High</span>
              <span className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-[#f59e0b]"></div> Medium</span>
              <span className="flex items-center gap-1.5"><div className="w-2 h-2 rounded-full bg-[#14b8a6]"></div> Low</span>
            </div>
          </div>

          {/* Active Pending Tasks */}
          <div className="space-y-3">
            <AnimatePresence initial={false}>
              {pendingSortedTasks.map((task) => {
                const colors = priorityColors[task.priority] || priorityColors.low;
                return (
                  <motion.div
                    key={task.id}
                    id={`task-card-${task.id}`}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    transition={{ duration: 0.2 }}
                    className="group flex items-start gap-4 bg-white/5 border border-white/5 p-4 rounded-xl hover:border-white/20 transition-all"
                  >
                    {/* Side Priority Indicator Bar */}
                    <div className={`w-1.5 h-12 rounded-full shrink-0 ${colors.bar}`} />

                    {/* Checkbox */}
                    <button
                      onClick={() => handleMarkDone(task)}
                      id={`mark-done-${task.id}`}
                      title="Mark Completed"
                      className="text-white/20 hover:text-white transition-colors cursor-pointer mt-1"
                    >
                      <Circle className="w-5 h-5" />
                    </button>

                    {/* Content */}
                    <div className="flex-grow min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-[10px] bg-white/10 px-2 py-0.5 rounded text-white/60 uppercase font-mono">
                          {task.category}
                        </span>
                        <span className="font-mono text-[10px] font-bold text-amber-500 bg-amber-500/10 px-1.5 py-0.5 rounded border border-amber-500/10">
                          Rank #{task.rank + 1}
                        </span>
                        <span className="font-mono text-[10px] text-white/40">
                          ⏱️ {task.estimatedMinutes}m
                        </span>
                      </div>

                      {/* Title */}
                      <h4 className="font-medium text-[#fefaf6] group-hover:text-amber-400 transition-colors text-base">
                        {task.title}
                      </h4>

                      {/* Reason / Gravity */}
                      <p className="text-xs text-white/40 italic mt-1 leading-relaxed">
                        {task.reason}
                      </p>
                    </div>

                    {/* Side Actions and Times */}
                    <div className="text-right flex flex-col items-end gap-1.5 font-mono shrink-0">
                      <span className="block text-xs text-white/80">{getDueString(task.deadline).toUpperCase()}</span>
                      <div className="flex items-center gap-1">
                        {/* Google Calendar Link */}
                        <a
                          href={getGoogleCalendarUrl(task)}
                          target="_blank"
                          rel="noopener noreferrer"
                          id={`gcal-link-${task.id}`}
                          title="Add task to Google Calendar"
                          className="p-1.5 hover:bg-white/10 text-white/40 hover:text-white rounded transition"
                        >
                          <CalendarPlus className="w-4 h-4" />
                        </a>
                        
                        {/* Delete */}
                        <button
                          onClick={() => handleDeleteTask(task.id)}
                          id={`delete-task-${task.id}`}
                          title="Delete Task"
                          className="p-1.5 hover:bg-white/10 text-white/40 hover:text-rose-400 rounded transition cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>

            {pendingSortedTasks.length === 0 && (
              <div className="text-center py-12 bg-white/[0.02] border border-dashed border-white/10 rounded-xl space-y-2">
                <p className="text-sm text-white/40 font-display">Your runway is clear for this selection.</p>
                <p className="text-xs text-white/20 font-mono">Use the command bar to add new goals or constraints.</p>
              </div>
            )}
          </div>

          {/* Completed Tasks Accordion / List */}
          {completedSortedTasks.length > 0 && (
            <div className="space-y-3 pt-4">
              <h4 className="font-display text-xs font-semibold uppercase tracking-wider text-white/30 px-1">
                Completed Goals
              </h4>
              <div className="space-y-2">
                {completedSortedTasks.map((task) => (
                  <div
                    key={task.id}
                    id={`completed-task-${task.id}`}
                    className="bg-white/[0.02] border border-white/5 rounded-xl p-3 flex gap-3 items-center justify-between opacity-60 hover:opacity-100 transition"
                  >
                    <div className="flex gap-2 items-center flex-grow min-w-0">
                      <button
                        onClick={() => handleMarkDone(task)}
                        id={`mark-undone-${task.id}`}
                        title="Re-open Task"
                        className="text-emerald-500 hover:text-rose-400 transition cursor-pointer font-sans"
                      >
                        <CheckCircle className="w-5 h-5" />
                      </button>
                      <div className="min-w-0">
                        <span className="font-mono text-[8px] uppercase tracking-wider text-white/40 bg-white/5 px-1.5 py-0.5 rounded border border-white/10 mr-2">
                          {task.category}
                        </span>
                        <span className="text-xs text-white/60 line-through font-display truncate">
                          {task.title}
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={() => handleDeleteTask(task.id)}
                      id={`delete-completed-task-${task.id}`}
                      title="Delete Permanently"
                      className="text-white/20 hover:text-rose-400 p-1.5 rounded transition cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
