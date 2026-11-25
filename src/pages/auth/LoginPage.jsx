import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
    User,
    Lock,
    ArrowRight,
    Eye,
    EyeOff,
    X,
    Search,
    ChevronLeft,
    ChevronRight
} from 'lucide-react';
import Toast from '../../components/Toast.jsx';
import InstallPwaButton from '../../components/InstallPwaButton.jsx';

import img1 from '../../assets/images/1.png';
import img2 from '../../assets/images/2.png';
import img4 from '../../assets/images/4.png';
import img5 from '../../assets/images/5.png';
import img6 from '../../assets/images/6.png';
import img7 from '../../assets/images/7.png';
import img8 from '../../assets/images/8.png';
import waschenLogo from '../../assets/images/waschen.png';
import waschenLogoWhite from '../../assets/images/waschen_white.png';
import maskotLogo from '../../assets/images/maskot.png';
import maskotSadLogo from '../../assets/images/maskot_sad.png';
import maskotHappyLogo from '../../assets/images/maskot_happy.png';
import mascotHappySm from '../../assets/images/maskot_happy-sm.webp';

/*
 * Gaya sejalan dengan halaman lacak (TrackingProgresPage):
 * tiket maroon dengan sobekan perforasi, latar krem hangat, aksen emas.
 */
const PAGE_BG = '#f5efe8';

const SLIDES = [
    {
        img: img1,
        title: 'Welcome to Waschen Laundry',
        caption: 'Greeted with warmth on every visit.',
        tag: 'Total Care For Happy Life'
    },
    {
        img: img2,
        title: 'Certified Hygiene Standards',
        caption: 'Modern equipment, eco-friendly detergent.',
        tag: 'Hygiene Operations'
    },
    {
        img: img4,
        title: 'Customer Satisfaction',
        caption: 'Quality service, maximum satisfaction.',
        tag: 'Customer Satisfaction'
    },
    {
        img: img5,
        title: 'Quality & Technology',
        caption: 'Quality and technology in every wash.',
        tag: 'Quality & Technology'
    },
    {
        img: img6,
        title: 'VIP Laundry',
        caption: 'Fast response with a personal touch.',
        tag: 'VIP Laundry'
    },
    {
        img: img7,
        title: 'Ready to Wear',
        caption: 'Clean, pressed, and carefully packed.',
        tag: 'Finishing & Packing'
    },
    {
        img: img8,
        title: 'Professional Finishing',
        caption: 'Steam-pressed, crisp, and ready to wear.',
        tag: 'Garment Care'
    }
];

export default function LoginPage() {
    const [currentSlide, setCurrentSlide] = useState(0);
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');
    const [isChatOpen, setIsChatOpen] = useState(false);
    const [isErrorModalOpen, setIsErrorModalOpen] = useState(false);
    const [isSuccessModalOpen, setIsSuccessModalOpen] = useState(false);
    const [welcomeName, setWelcomeName] = useState('');

    // Toast State
    const [toast, setToast] = useState({ isOpen: false, title: '', message: '', type: 'success' });

    const navigate = useNavigate();

    // Set document title & carousel timer
    useEffect(() => {
        document.title = 'Login | My Waschen';
    }, []);

    // Auto-geser; timer diulang setiap slide berganti (termasuk klik prev/next)
    useEffect(() => {
        const id = setTimeout(() => {
            setCurrentSlide((prev) => (prev + 1) % SLIDES.length);
        }, 4500);
        return () => clearTimeout(id);
    }, [currentSlide]);

    const goSlide = (step) => setCurrentSlide((prev) => (prev + step + SLIDES.length) % SLIDES.length);

    const handleLogin = async (e) => {
        e.preventDefault();
        setErrorMsg('');

        if (!username.trim() || !password.trim()) {
            setErrorMsg('Username/Email and password cannot be empty');
            return;
        }

        setIsLoading(true);

        try {
            const response = await axios.post('/api/auth/login', { username, password });

            if (response.data && response.data.success) {
                const { token, user } = response.data;

                // Store in localStorage
                localStorage.setItem('token', token);
                localStorage.setItem('username', user.username);
                localStorage.setItem('userRole', user.role);
                localStorage.setItem('fullName', user.fullName);
                localStorage.setItem('employeeId', user.employeeId || '');
                localStorage.setItem('position', user.position || '');
                localStorage.setItem('department', user.department || '');
                localStorage.setItem('profilePath', user.profilePath || '');
                localStorage.setItem('companyId', user.companyId || '');
                const isHq = String(user.companyId) === '1';
                localStorage.setItem('activeRole', isHq ? 'Management' : (user.assignedRole || 'Frontliner'));

                const outlets = response.data.outlets || [];
                localStorage.setItem('outlets', JSON.stringify(outlets));

                if (isHq) {
                    if (outlets.length > 0) {
                        localStorage.setItem('activeOutletId', outlets[0].id);
                        localStorage.setItem('activeOutletName', outlets[0].full_name || outlets[0].name);
                    } else {
                        localStorage.setItem('activeOutletId', '');
                        localStorage.setItem('activeOutletName', 'Outlet Waschen');
                    }
                } else {
                    localStorage.setItem('activeOutletId', user.assignedOutletId || '');
                    localStorage.setItem('activeOutletName', user.assignedOutletName || 'Outlet Waschen');
                }

                setWelcomeName(user.fullName || user.username);
                setIsSuccessModalOpen(true);

                setTimeout(() => {
                    navigate('/dashboard', { replace: true });
                }, 2500);
            } else {
                throw new Error(response.data?.message || 'Login failed');
            }
        } catch (err) {
            console.error(err);
            const apiError = err.response?.data?.message || 'Server connection failed or incorrect password';
            setErrorMsg(apiError);
            setIsErrorModalOpen(true);
        } finally {
            setIsLoading(false);
        }
    };

    const toTitleCase = (text = "") =>
        text
            .toLowerCase()
            .replace(/\b\w/g, (char) => char.toUpperCase());


    return (
        <div className="relative flex min-h-dvh flex-col overflow-x-hidden font-sans text-[#2a1d23] antialiased lg:items-center lg:justify-center lg:px-8 lg:py-10" style={{ background: PAGE_BG }}>
            <Toast
                isOpen={toast.isOpen}
                onClose={() => setToast(prev => ({ ...prev, isOpen: false }))}
                title={toast.title}
                message={toast.message}
                type={toast.type}
            />

            {/* Error Modal with Sad Mascot */}
            {isErrorModalOpen && (
                <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-xs sm:max-w-sm w-full border border-[#e0e0e0] flex flex-col items-center text-center animate-fade-in text-[#313030]">
                        <img
                            src={maskotSadLogo}
                            alt="Mascot Sad"
                            className="h-36 w-auto object-contain mb-4 drop-shadow-[0_8px_16px_rgba(0,0,0,0.2)] select-none"
                        />
                        <h3 className="text-base font-bold text-[#5f1340] mb-2 font-sans">Login Failed</h3>
                        <p className="text-sm text-slate-650 mb-5 leading-relaxed font-semibold font-sans">
                            Your username or password is incorrect.
                        </p>
                        <button
                            type="button"
                            onClick={() => setIsErrorModalOpen(false)}
                            className="w-full py-3 sm:py-2.5 bg-[#5f1340] hover:bg-[#4a0d31] text-white font-semibold rounded-lg shadow-md transition-colors duration-200 cursor-pointer"
                        >
                            Try Again
                        </button>
                    </div>
                </div>
            )}

            {/* Success Modal with Happy Mascot */}
            {isSuccessModalOpen && (
                <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white rounded-2xl shadow-2xl p-6 max-w-xs sm:max-w-sm w-full border border-[#e0e0e0] flex flex-col items-center text-center animate-fade-in text-[#313030]">
                        <img
                            src={maskotHappyLogo}
                            alt="Mascot Happy"
                            className="h-36 w-auto object-contain mb-4 drop-shadow-[0_8px_16px_rgba(0,0,0,0.2)] select-none animate-bounce-short"
                        />

                        <h3 className="text-base font-bold text-emerald-650 mb-2 font-sans">
                            Login Successful!
                        </h3>

                        <div className="text-sm text-slate-600 mb-5 font-sans text-center px-4 w-full">
                            <span className="text-slate-500 block text-xs">Welcome back,</span>
                            <span className="font-extrabold text-base text-[#5f1340] mt-1 block break-words leading-snug">
                                {toTitleCase(welcomeName)}!
                            </span>
                        </div>

                        <div className="flex items-center gap-2 text-xs text-slate-400 font-semibold justify-center">
                            <div className="w-4 h-4 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
                            <span>Opening portal...</span>
                        </div>
                    </div>
                </div>
            )}


            <header className="sticky top-0 z-30 lg:hidden bg-[#5f1340] pt-[env(safe-area-inset-top)]">
                <div className="flex h-12 items-center px-4 sm:px-6">
                    <img src={waschenLogoWhite} alt="Waschen" className="h-8 w-auto object-contain" />
                </div>
            </header>

            <main className="flex w-full flex-1 flex-col justify-center px-4 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:block lg:max-w-[1200px] lg:flex-none lg:p-0">
                {/* Desktop: satu grid terpusat — foto (kiri) otomatis setinggi kartu login (kanan) */}
                <div className="mx-auto w-full max-w-[380px] lg:grid lg:max-w-none lg:grid-cols-[minmax(0,1fr)_430px] lg:items-stretch lg:gap-8">

                {/* LEFT: Hero Carousel (desktop only) — kartu foto + tiket caption, senada halaman lacak */}
                <div className="group relative hidden min-h-[600px] flex-col justify-between overflow-hidden rounded-2xl bg-[#3d0728] shadow-[0_18px_40px_-24px_rgba(95,19,64,0.55)] lg:flex">
                    {/* Background Images with transitions */}
                    <div className="absolute inset-0 z-0">
                        {SLIDES.map((slide, index) => (
                            <img
                                key={index}
                                src={slide.img}
                                alt={slide.title}
                                className={`absolute inset-0 h-full w-full object-cover transition-all duration-[1500ms] ease-in-out ${index === currentSlide ? 'opacity-90 scale-105' : 'opacity-0 scale-100'
                                    }`}
                            />
                        ))}
                    </div>
                    <div className="absolute inset-0 z-[1] bg-gradient-to-t from-[#2a0419]/90 via-[#3d0728]/10 to-[#5f1340]/30"></div>

                    {/* Prev / Next — muncul saat foto di-hover */}
                    {[
                        { step: -1, label: 'Previous slide', Icon: ChevronLeft, pos: 'left-4' },
                        { step: 1, label: 'Next slide', Icon: ChevronRight, pos: 'right-4' },
                    ].map(({ step, label, Icon, pos }) => (
                        <button
                            key={step}
                            type="button"
                            aria-label={label}
                            onClick={() => goSlide(step)}
                            className={`absolute ${pos} top-1/2 z-20 flex h-11 w-11 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full bg-white/20 text-white opacity-0 backdrop-blur-md transition-all duration-200 hover:bg-white/35 focus-visible:opacity-100 group-hover:opacity-100`}
                        >
                            <Icon className="h-5 w-5" />
                        </button>
                    ))}

                    {/* Brand Header */}
                    <div className="relative z-10 p-6">
                        <img src={waschenLogo} alt="Waschen Laundry Logo" className="h-12 w-auto object-contain" />
                    </div>

                    {/* Caption langsung di atas foto */}
                    <div className="relative z-10 p-8">
                        <div className="min-w-0 border-l-4 border-[#e0b25a] pl-4">
                            <h2 className="text-2xl font-extrabold leading-tight tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                                {SLIDES[currentSlide].title}
                            </h2>
                            <p className="mt-1 truncate text-sm text-white/80">
                                {SLIDES[currentSlide].caption}
                            </p>
                        </div>
                    </div>
                </div>

                {/* RIGHT: form login */}
                        <div className="flex flex-col overflow-hidden rounded-2xl bg-white shadow-[0_18px_40px_-24px_rgba(95,19,64,0.55)]">
                            {/* Kepala tiket */}
                            <div className="relative bg-[#5f1340] px-5 pb-5 pt-4 text-[#fbf4e6] lg:px-7 lg:pb-7 lg:pt-6">
                                <img
                                    src={mascotHappySm}
                                    alt=""
                                    className="pointer-events-none absolute -bottom-6 -right-3 z-20 w-24 select-none sm:w-28"
                                />
                                <h1 className="pr-20 text-xl font-extrabold leading-tight lg:text-[28px] tracking-tight">Welcome To Waschen</h1>
                                <p className="mt-1 pr-20 text-xs leading-relaxed lg:text-sm text-[#fbf4e6]/75">
                                    Total Care For Happy Life
                                </p>
                            </div>

                            <form onSubmit={handleLogin} className="relative flex-1 bg-white px-5 pb-5 pt-1 lg:px-7 lg:pb-7">
                                {/* Perforasi tiket */}
                                <div className="-mx-5 lg:-mx-7">
                                    <div className="relative h-0" aria-hidden="true">
                                        <span className="absolute -left-3 -top-3 h-6 w-6 rounded-full" style={{ background: PAGE_BG }} />
                                        <span className="absolute -right-3 -top-3 h-6 w-6 rounded-full" style={{ background: PAGE_BG }} />
                                        <div className="mx-6 border-t-2 border-dashed border-[#e3d8cd]" />
                                    </div>
                                </div>

                                <div className="space-y-3 pt-5 lg:space-y-4 lg:pt-7">
                                    <div>
                                        <label htmlFor="login-username" className="mb-1 block text-xs font-semibold lg:mb-1.5 lg:text-sm">
                                            Username or Email
                                        </label>
                                        <div className="group relative">
                                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-[#bcb0a8] transition-colors group-focus-within:text-[#5f1340]">
                                                <User className="h-4 w-4" />
                                            </div>
                                            <input
                                                id="login-username"
                                                name="username"
                                                type="text"
                                                required
                                                autoComplete="username"
                                                autoCapitalize="none"
                                                autoCorrect="off"
                                                spellCheck={false}
                                                value={username}
                                                onChange={(e) => setUsername(e.target.value)}
                                                placeholder="Enter your username"
                                                className="h-11 w-full rounded-xl border-2 lg:h-12 border-[#e3d8cd] pl-10 pr-3.5 text-base outline-none transition-colors placeholder:text-[#bcb0a8] focus:border-[#5f1340] sm:text-sm lg:text-[15px]"
                                            />
                                        </div>
                                    </div>

                                    <div>
                                        <label htmlFor="login-password" className="mb-1 block text-xs font-semibold lg:mb-1.5 lg:text-sm">
                                            Password
                                        </label>
                                        <div className="group relative">
                                            <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-[#bcb0a8] transition-colors group-focus-within:text-[#5f1340]">
                                                <Lock className="h-4 w-4" />
                                            </div>
                                            <input
                                                id="login-password"
                                                name="password"
                                                type={showPassword ? 'text' : 'password'}
                                                required
                                                autoComplete="current-password"
                                                value={password}
                                                onChange={(e) => setPassword(e.target.value)}
                                                placeholder="Enter your password"
                                                className="h-11 w-full rounded-xl border-2 lg:h-12 border-[#e3d8cd] pl-10 pr-11 text-base outline-none transition-colors placeholder:text-[#bcb0a8] focus:border-[#5f1340] sm:text-sm lg:text-[15px]"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword(!showPassword)}
                                                aria-label={showPassword ? 'Hide password' : 'Show password'}
                                                className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-[#bcb0a8] transition-colors hover:text-[#5f1340]"
                                            >
                                                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                            </button>
                                        </div>
                                    </div>

                                    <button
                                        type="submit"
                                        disabled={isLoading}
                                        className="group inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#5f1340] text-sm lg:h-12 lg:text-[15px] font-bold text-white transition-colors hover:bg-[#4a0e32] disabled:cursor-not-allowed disabled:bg-[#d9cdc3]"
                                    >
                                        {isLoading ? (
                                            <div className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent"></div>
                                        ) : (
                                            <>
                                                <span>Sign In</span>
                                                <ArrowRight className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1" />
                                            </>
                                        )}
                                    </button>

                                    {/* Pemisah "or" */}
                                    <div className="flex items-center gap-3" aria-hidden="true">
                                        <span className="h-px flex-1 bg-[#e3d8cd]" />
                                        <span className="text-[11px] font-semibold uppercase tracking-wider text-[#bcb0a8]">or</span>
                                        <span className="h-px flex-1 bg-[#e3d8cd]" />
                                    </div>

                                    {/* Login with Google — backend OAuth belum ada, sementara info coming soon */}
                                    <button
                                        type="button"
                                        onClick={() => setToast({ isOpen: true, title: 'Coming Soon', message: 'Sign in with Google will be available soon.', type: 'info' })}
                                        className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2.5 rounded-xl border-2 border-[#e3d8cd] bg-white text-sm font-bold text-[#2a1d23] transition-colors hover:border-[#5f1340] lg:h-12 lg:text-[15px]"
                                    >
                                        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
                                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4" />
                                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853" />
                                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05" />
                                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335" />
                                        </svg>
                                        <span>Sign in with Google</span>
                                    </button>

                                    {/* Aksi tanpa login: lacak progres & pasang aplikasi (PWA) — satu baris */}
                                    <div className="flex gap-2.5 [&>*]:flex-1">
                                        <button
                                            type="button"
                                            onClick={() => navigate('/tracking')}
                                            className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border-2 border-[#e3d8cd] px-2 text-[13px] lg:h-11 lg:text-sm font-bold text-[#5f1340] transition-colors hover:border-[#5f1340]"
                                        >
                                            <Search className="h-4 w-4 shrink-0" />
                                            <span className="truncate">Track Laundry</span>
                                        </button>
                                        <InstallPwaButton />
                                    </div>
                                </div>
                            </form>
                        </div>
                </div>

                <p className="mt-3 text-center text-[11px] text-[#8a7d75] lg:mt-6 lg:text-xs">
                    &copy; {new Date().getFullYear()} PT Waschen Alora Indonesia. All rights reserved.
                </p>
            </main>

            {/* Floating Mascot Widget */}
            <div className="fixed bottom-6 right-6 z-50 hidden flex-col items-end gap-3 font-sans lg:flex">
                {/* Chat Info Box (Visible when isChatOpen is true) */}
                {isChatOpen && (
                    <div className="w-[min(20rem,calc(100vw-2rem))] bg-white rounded-2xl shadow-2xl border border-[#e0e0e0] overflow-hidden flex flex-col animate-fade-in text-[#313030]">
                        {/* Chat Header */}
                        <div className="bg-[#5f1340] text-white px-4 py-3 flex justify-between items-center">
                            <span className="font-bold text-xs">Waschen Portal Information</span>
                            <button
                                type="button"
                                onClick={() => setIsChatOpen(false)}
                                className="text-white/80 hover:text-white transition-colors"
                            >
                                <X className="h-4.5 w-4.5" />
                            </button>
                        </div>

                        {/* Chat Body */}
                        <div className="p-4 space-y-4 text-xs max-h-80 overflow-y-auto">
                            <p className="leading-relaxed">
                                Hello! I am the Waschen portal mascot. This portal is specifically designed to manage the daily operations of Waschen Laundry efficiently and in an integrated manner.
                            </p>

                            <div className="space-y-2 text-left">
                                <span className="font-bold text-[#5f1340] block">Application Goals & Objectives:</span>
                                <ul className="list-decimal pl-4 space-y-2 text-slate-650">
                                    <li>
                                        <strong className="text-slate-800">Operational Digitalization:</strong> Integrating laundry data recording, linen management, and employee data in a single centralized system.
                                    </li>
                                    <li>
                                        <strong className="text-slate-800">Accuracy & Tracking:</strong> Simplifying the monitoring of the laundry process from receiving, processing, packaging, to delivery to the customer.
                                    </li>
                                    <li>
                                        <strong className="text-slate-800">Team Collaboration:</strong> Providing a single-door portal for all Waschen Laundry team members to coordinate effectively and in real-time.
                                    </li>
                                    <li>
                                        <strong className="text-slate-800">Boilerplate Starter:</strong> Serving as the initial foundation for modern web application development based on React and Express JS.
                                    </li>
                                </ul>
                            </div>
                        </div>

                        {/* Chat Footer */}
                        <div className="bg-slate-50 px-4 py-2.5 border-t border-[#e0e0e0] text-[10px] text-slate-400 text-center">
                            &copy; {new Date().getFullYear()} PT Waschen Alora Indonesia
                        </div>
                    </div>
                )}

                {/* Mascot Trigger Button */}
                <div className="flex items-center gap-3 cursor-pointer group" onClick={() => setIsChatOpen(!isChatOpen)}>
                    {/* Speech Invite Bubble (shown if chat is closed) */}
                    {!isChatOpen && (
                        <div className="hidden sm:block bg-white text-[#5f1340] border border-[#e0e0e0] px-3.5 py-1.5 rounded-full text-[11px] font-bold shadow-lg select-none group-hover:scale-105 transition-transform duration-200">
                            Hi, Welcome to Waschen Laundry!
                        </div>
                    )}

                    {/* Mascot Image */}
                    <img
                        src={maskotLogo}
                        alt="Help"
                        className="h-14 sm:h-20 w-auto object-contain drop-shadow-[0_6px_12px_rgba(0,0,0,0.3)] transition-transform duration-200 group-hover:scale-110 active:scale-95"
                    />
                </div>
            </div>
        </div>
    );
}
