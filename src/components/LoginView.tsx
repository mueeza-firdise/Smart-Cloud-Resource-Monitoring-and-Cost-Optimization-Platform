import {useEffect, useState, type FormEvent} from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  updateProfile,
} from 'firebase/auth';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Box,
  CheckCircle2,
  Database,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Server,
  User,
} from 'lucide-react';
import {auth, googleAuthProvider} from '../lib/firebase';

interface LoginViewProps {
  authError?: string | null;
  unverifiedEmail?: string | null;
  onCheckEmailVerified?: () => Promise<boolean>;
  onResendVerification?: () => Promise<void>;
  onCancelVerification?: () => Promise<void>;
}

type AuthMode = 'signin' | 'signup' | 'forgot';

const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{3,30}$/;

function formatFirebaseAuthError(err: unknown): {
  message: string;
  showPopupRecovery: boolean;
} {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as {code?: unknown}).code)
      : '';
  const rawMessage = err instanceof Error ? err.message : '';

  if (code === 'auth/operation-not-allowed') {
    return {
      message:
        'Email/Password authentication is not enabled yet in Firebase Console. Open Firebase Console -> Authentication -> Sign-in method -> Email/Password and enable it, or use Continue with Google below.',
      showPopupRecovery: false,
    };
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      message: 'Invalid username, email, or password. Double-check your credentials or reset your password.',
      showPopupRecovery: false,
    };
  }
  if (code === 'auth/email-already-in-use') {
    return {
      message: 'An account with that email already exists. Sign in or use Forgot Password.',
      showPopupRecovery: false,
    };
  }
  if (code === 'auth/weak-password') {
    return {
      message: 'Password must be at least 6 characters (8+ characters recommended).',
      showPopupRecovery: false,
    };
  }
  if (code === 'auth/invalid-email') {
    return {
      message: 'Please enter a valid email address.',
      showPopupRecovery: false,
    };
  }
  if (code === 'auth/too-many-requests') {
    return {
      message: 'Too many attempts. Please wait a few minutes before trying again.',
      showPopupRecovery: false,
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      message:
        'Your browser blocked the Google Sign-In pop-up. Allow pop-ups, use Full-Page Redirect below, or open the app in a new tab.',
      showPopupRecovery: true,
    };
  }
  if (code === 'auth/popup-closed-by-user') {
    return {
      message:
        'The Google Sign-In pop-up closed before completing sign-in. Try again, or use Full-Page Redirect / New Tab below.',
      showPopupRecovery: true,
    };
  }
  if (code === 'auth/cancelled-popup-request') {
    return {
      message: 'Sign-in was interrupted by another click. Please click Continue with Google once.',
      showPopupRecovery: false,
    };
  }
  if (code === 'auth/operation-not-supported-in-this-environment') {
    return {
      message:
        'Embedded browser restrictions blocked pop-up sign-in here. Open the app in a new tab to sign in with Google.',
      showPopupRecovery: true,
    };
  }
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
    return {
      message: `Domain "${host}" is not authorized in Firebase Authentication. Add it under Authentication -> Settings -> Authorized domains.`,
      showPopupRecovery: true,
    };
  }
  if (code === 'auth/network-request-failed') {
    return {
      message: 'Network error connecting to authentication service. Check your connection and retry.',
      showPopupRecovery: false,
    };
  }

  return {
    message: rawMessage || 'Authentication could not be completed. Please try again.',
    showPopupRecovery: false,
  };
}

export function LoginView({
  authError,
  unverifiedEmail,
  onCheckEmailVerified,
  onResendVerification,
  onCancelVerification,
}: LoginViewProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [identifier, setIdentifier] = useState('');
  const [signupUsername, setSignupUsername] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleSubmitting, setGoogleSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);

  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [showPopupRecovery, setShowPopupRecovery] = useState(false);
  const [isEmbedded, setIsEmbedded] = useState(false);

  useEffect(() => {
    try {
      setIsEmbedded(window.self !== window.top);
    } catch {
      setIsEmbedded(true);
    }

    let cancelled = false;
    void getRedirectResult(auth).catch((err: unknown) => {
      if (cancelled) return;
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
      setShowPopupRecovery(formatted.showPopupRecovery);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  function switchMode(next: AuthMode) {
    setMode(next);
    setLocalError(null);
    setStatusMessage(null);
    setShowPopupRecovery(false);
    setPassword('');
  }

  async function handlePasswordSignIn(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleSubmitting || redirecting) return;
    setLocalError(null);
    setStatusMessage(null);
    setShowPopupRecovery(false);

    const trimmedIdentifier = identifier.trim();
    if (!trimmedIdentifier) {
      setLocalError('Please enter your username or email address.');
      return;
    }
    if (!password) {
      setLocalError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      let emailToSignIn = trimmedIdentifier;

      if (!trimmedIdentifier.includes('@')) {
        const res = await fetch('/api/auth/username-signin', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            username: trimmedIdentifier,
            password,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          email?: string;
          error?: string;
          code?: string;
        };
        if (!res.ok || !data.email) {
          if (data.code === 'auth/operation-not-allowed') {
            setLocalError(
              'Email/Password authentication is not enabled yet in Firebase Console. Enable Email/Password under Authentication -> Sign-in method, or use Continue with Google below.',
            );
          } else {
            setLocalError(data.error || 'Invalid username or password.');
          }
          return;
        }
        emailToSignIn = data.email;
      }

      await signInWithEmailAndPassword(auth, emailToSignIn, password);
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateAccount(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleSubmitting || redirecting) return;
    setLocalError(null);
    setStatusMessage(null);
    setShowPopupRecovery(false);

    const cleanUsername = signupUsername.trim();
    const cleanEmail = signupEmail.trim();

    if (!USERNAME_PATTERN.test(cleanUsername)) {
      setLocalError(
        'Username must be 3–30 characters using letters, numbers, dots, underscores, or hyphens.',
      );
      return;
    }
    if (!cleanEmail.includes('@')) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setLocalError('Password must be at least 8 characters long.');
      return;
    }

    setSubmitting(true);
    try {
      const availRes = await fetch(
        `/api/auth/check-username?username=${encodeURIComponent(cleanUsername)}`,
      );
      if (availRes.ok) {
        const availData = (await availRes.json()) as {available?: boolean; valid?: boolean};
        if (availData.valid && availData.available === false) {
          setLocalError('That username is already taken. Please choose another username.');
          return;
        }
      }

      const credential = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      await updateProfile(credential.user, {displayName: cleanUsername});

      const idToken = await credential.user.getIdToken();
      const bindRes = await fetch('/api/auth/register-username', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({username: cleanUsername}),
      });
      if (!bindRes.ok) {
        const bindErr = (await bindRes.json().catch(() => ({}))) as {error?: string};
        setLocalError(bindErr.error || 'Account created, but username reservation failed.');
      }

      await sendEmailVerification(credential.user).catch(() => {});
      setStatusMessage(
        `Account created for @${cleanUsername}. Check ${cleanEmail} for your verification link.`,
      );
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleForgotPassword(e: FormEvent) {
    e.preventDefault();
    if (submitting || googleSubmitting || redirecting) return;
    setLocalError(null);
    setStatusMessage(null);
    setShowPopupRecovery(false);

    const trimmed = identifier.trim();
    if (!trimmed) {
      setLocalError('Enter your username or email address to reset your password.');
      return;
    }

    setSubmitting(true);
    try {
      if (trimmed.includes('@')) {
        await sendPasswordResetEmail(auth, trimmed);
        setStatusMessage(
          `Password reset link sent to ${trimmed}. Check your inbox and spam folder.`,
        );
      } else {
        const res = await fetch('/api/auth/forgot-password', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({identifier: trimmed}),
        });
        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
          error?: string;
        };
        if (!res.ok) {
          setLocalError(data.error || 'Unable to send password reset email.');
          return;
        }
        setStatusMessage(
          data.message ||
            'If an account matches that username, a password reset link has been sent.',
        );
      }
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleGoogleSignIn() {
    if (submitting || googleSubmitting || redirecting) return;
    setLocalError(null);
    setStatusMessage(null);
    setShowPopupRecovery(false);
    setGoogleSubmitting(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
      setShowPopupRecovery(formatted.showPopupRecovery);
    } finally {
      setGoogleSubmitting(false);
    }
  }

  async function handleRedirectSignIn() {
    if (submitting || googleSubmitting || redirecting) return;
    setLocalError(null);
    setRedirecting(true);
    try {
      await signInWithRedirect(auth, googleAuthProvider);
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
      setShowPopupRecovery(true);
      setRedirecting(false);
    }
  }

  async function handleCheckVerifiedClick() {
    if (!onCheckEmailVerified || verifyBusy) return;
    setLocalError(null);
    setStatusMessage(null);
    setVerifyBusy(true);
    try {
      const verified = await onCheckEmailVerified();
      if (!verified) {
        setLocalError(
          'Email is not verified yet. Open the verification link in your inbox, then click Continue again.',
        );
      }
    } catch (err: unknown) {
      setLocalError(err instanceof Error ? err.message : 'Unable to refresh verification status.');
    } finally {
      setVerifyBusy(false);
    }
  }

  async function handleResendClick() {
    if (!onResendVerification || verifyBusy) return;
    setLocalError(null);
    setStatusMessage(null);
    setVerifyBusy(true);
    try {
      await onResendVerification();
      setStatusMessage('Verification email re-sent. Please check your inbox and spam folder.');
    } catch (err: unknown) {
      const formatted = formatFirebaseAuthError(err);
      setLocalError(formatted.message);
    } finally {
      setVerifyBusy(false);
    }
  }

  const displayError = localError || authError;
  const currentHref = typeof window !== 'undefined' ? window.location.href : '/';

  return (
    <div className="min-h-screen bg-[#EEF4FB] dark:bg-slate-950 bg-[radial-gradient(circle_at_12%_15%,rgba(37,99,235,0.14),transparent_42%),radial-gradient(circle_at_88%_85%,rgba(6,182,212,0.14),transparent_45%)] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-2xl overflow-hidden items-stretch shadow-lg shadow-slate-900/5">
        {/* Left Architectural Showcase */}
        <div className="lg:col-span-7 p-8 sm:p-12 bg-[#0B172F] bg-gradient-to-br from-slate-950 via-[#0F1E3D] to-[#0A2A3B] text-slate-100 flex flex-col justify-between gap-10 relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_16%_14%,rgba(56,189,248,0.24),transparent_50%),radial-gradient(circle_at_88%_82%,rgba(16,185,129,0.2),transparent_48%)]"
          />
          <div className="relative z-10">
            <div className="flex items-center gap-3 mb-10">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-cyan-500 text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-600/30">
                <Server className="w-5 h-5" />
              </div>
              <div>
                <div className="font-display font-bold text-lg tracking-tight text-white">
                  CloudScale ML
                </div>
                <div className="text-xs text-sky-200/80">
                  Predictive Resource Monitoring &amp; Auto-Scaling Simulator
                </div>
              </div>
            </div>

            <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white leading-[1.15] max-w-xl [text-wrap:balance]">
              Proactive ML Auto-Scaling &amp; Real-Time 3D Infrastructure Telemetry
            </h1>
            <p className="text-sm sm:text-base text-slate-200/90 mt-4 leading-relaxed max-w-xl">
              Forecast upcoming CPU demand with multivariate Linear Regression, scale virtual compute fleets automatically between 2 and 20 nodes, inspect live workloads in 3D, and quantify cloud cost savings in INR.
            </p>
          </div>

          <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 gap-5 pt-8 border-t border-white/10">
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-blue-500/20 border border-blue-400/25 flex items-center justify-center shrink-0">
                <BarChart3 className="w-4 h-4 text-sky-300" />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">OLS Linear Regression Engine</div>
                <div className="text-xs text-slate-300/85 mt-1 leading-relaxed">
                  Trained on 1,080 multi-feature resource records with customizable threshold bands.
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/25 flex items-center justify-center shrink-0">
                <Box className="w-4 h-4 text-emerald-300" />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">Three.js 3D Cluster Twin</div>
                <div className="text-xs text-slate-300/85 mt-1 leading-relaxed">
                  Interactive WebGL server rack array and optical packet streams synced to live CPU load.
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/25 flex items-center justify-center shrink-0">
                <Globe className="w-4 h-4 text-cyan-300" />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">Search-Grounded AI Architect</div>
                <div className="text-xs text-slate-300/85 mt-1 leading-relaxed">
                  Multi-turn Gemini 4 Hydrogen advisor with live Google Search cloud pricing citations.
                </div>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-amber-500/20 border border-amber-400/25 flex items-center justify-center shrink-0">
                <Database className="w-4 h-4 text-amber-300" />
              </div>
              <div>
                <div className="text-xs font-semibold text-white">Cloud SQL + Firestore Persistence</div>
                <div className="text-xs text-slate-300/85 mt-1 leading-relaxed">
                  PostgreSQL telemetry logs, PDF executive reports, and cloud-synced scaling presets.
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Right Sign-In Column */}
        <div className="lg:col-span-5 p-8 sm:p-10 flex flex-col justify-between gap-6 bg-white dark:bg-slate-900">
          {unverifiedEmail ? (
            <div className="my-auto space-y-5">
              <div className="w-11 h-11 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 flex items-center justify-center text-amber-600 dark:text-amber-400">
                <Mail className="w-5 h-5" />
              </div>

              <div>
                <div className="text-xs font-mono font-semibold text-blue-600 dark:text-sky-400 mb-1.5">
                  Email Verification Required
                </div>
                <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                  Verify Your Account Email
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-2 leading-relaxed">
                  We sent a confirmation link to{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {unverifiedEmail}
                  </span>
                  . Verify your email in your inbox to unlock your isolated cluster workspace.
                </p>
              </div>

              {displayError && (
                <div
                  role="alert"
                  className="px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 leading-relaxed"
                >
                  {displayError}
                </div>
              )}

              {statusMessage && (
                <div
                  role="status"
                  className="px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2 leading-relaxed"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{statusMessage}</span>
                </div>
              )}

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={handleCheckVerifiedClick}
                  disabled={verifyBusy}
                  className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-all cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${verifyBusy ? 'animate-spin' : ''}`} />
                  <span>{verifyBusy ? 'Checking...' : "I've Verified — Continue"}</span>
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={handleResendClick}
                    disabled={verifyBusy}
                    className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    Resend Email
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLocalError(null);
                      setStatusMessage(null);
                      void onCancelVerification?.();
                    }}
                    disabled={verifyBusy}
                    className="py-2.5 px-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    Use Another Account
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="my-auto">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="text-xs font-mono font-semibold text-blue-600 dark:text-sky-400">
                  Operator Authentication
                </div>
                {mode !== 'forgot' && (
                  <div className="inline-flex p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs">
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                        mode === 'signin'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('signup')}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                        mode === 'signup'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      Create Account
                    </button>
                  </div>
                )}
              </div>

              <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
                {mode === 'forgot'
                  ? 'Reset Your Password'
                  : mode === 'signup'
                    ? 'Create Operator Account'
                    : 'Access Your Cloud Workspace'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1.5 mb-5 leading-relaxed">
                {mode === 'forgot'
                  ? 'Enter your username or registered email address and we will send a password reset link.'
                  : mode === 'signup'
                    ? 'Choose a unique username and email address to set up your CloudScale ML credentials.'
                    : 'Sign in with your username, email, or Google account to launch your cluster workspace.'}
              </p>

              {displayError && (
                <div
                  role="alert"
                  className="mb-4 px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-xs text-red-700 dark:text-red-300 space-y-2.5"
                >
                  <div className="leading-relaxed">{displayError}</div>
                  {(showPopupRecovery || isEmbedded) && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {showPopupRecovery && (
                        <button
                          type="button"
                          onClick={handleRedirectSignIn}
                          disabled={submitting || googleSubmitting || redirecting}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 hover:bg-red-100/60 dark:hover:bg-red-950 text-red-800 dark:text-red-200 font-semibold transition-colors cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{redirecting ? 'Redirecting...' : 'Use Redirect Sign-In'}</span>
                        </button>
                      )}
                      {isEmbedded && (
                        <a
                          href={currentHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 hover:bg-red-100/60 dark:hover:bg-red-950 text-red-800 dark:text-red-200 font-semibold transition-colors"
                        >
                          <span>Open in New Tab</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              {statusMessage && (
                <div
                  role="status"
                  className="mb-4 px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2 leading-relaxed"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{statusMessage}</span>
                </div>
              )}

              {mode === 'signin' && (
                <form onSubmit={handlePasswordSignIn} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="login-identifier"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Username or Email
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-identifier"
                        type="text"
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="alex_cloud or name@company.com"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                      >
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => switchMode('forgot')}
                        className="text-xs font-semibold text-blue-600 dark:text-sky-400 hover:underline cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || googleSubmitting || redirecting}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-blue-600/20 transition-all cursor-pointer"
                  >
                    <span>{submitting ? 'Signing In...' : 'Sign In'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              {mode === 'signup' && (
                <form onSubmit={handleCreateAccount} className="space-y-3.5">
                  <div>
                    <label
                      htmlFor="signup-username"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Username
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-username"
                        type="text"
                        autoComplete="username"
                        value={signupUsername}
                        onChange={(e) => setSignupUsername(e.target.value)}
                        placeholder="alex_cloud"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-email"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-email"
                        type="email"
                        autoComplete="email"
                        value={signupEmail}
                        onChange={(e) => setSignupEmail(e.target.value)}
                        placeholder="alex@company.com"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Password (min. 8 characters)
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="signup-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Create a strong password"
                        className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || googleSubmitting || redirecting}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-blue-600/20 transition-all cursor-pointer"
                  >
                    <span>{submitting ? 'Creating Account...' : 'Create Account'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </form>
              )}

              {mode === 'forgot' && (
                <form onSubmit={handleForgotPassword} className="space-y-4">
                  <div>
                    <label
                      htmlFor="forgot-identifier"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5"
                    >
                      Username or Email Address
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="forgot-identifier"
                        type="text"
                        autoComplete="username"
                        value={identifier}
                        onChange={(e) => setIdentifier(e.target.value)}
                        placeholder="alex_cloud or name@company.com"
                        className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-950 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-700 hover:to-cyan-700 disabled:opacity-60 text-white text-sm font-semibold shadow-md shadow-blue-600/20 transition-all cursor-pointer"
                  >
                    <span>{submitting ? 'Sending Reset Link...' : 'Send Password Reset Link'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>
                </form>
              )}

              {mode !== 'forgot' && (
                <>
                  <div className="relative my-5 flex items-center">
                    <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                    <span className="px-3 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                      or continue with
                    </span>
                    <div className="flex-1 border-t border-slate-200 dark:border-slate-800" />
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={submitting || googleSubmitting || redirecting}
                    className="w-full inline-flex items-center justify-center gap-3 py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800/80 disabled:opacity-60 text-slate-800 dark:text-slate-100 text-sm font-semibold transition-colors cursor-pointer"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#EA4335"
                        d="M12 10.2v3.9h5.5c-.24 1.25-.96 2.31-2.04 3.02l3.3 2.56c1.92-1.77 3.04-4.38 3.04-7.48 0-.72-.06-1.41-.19-2.08H12z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 22c2.75 0 5.06-.91 6.75-2.47l-3.3-2.56c-.91.61-2.08.98-3.45.98-2.65 0-4.9-1.79-5.7-4.2H2.89v2.64C4.57 19.73 8.01 22 12 22z"
                      />
                      <path
                        fill="#4A90E2"
                        d="M6.3 13.75A5.99 5.99 0 0 1 5.98 12c0-.61.11-1.2.32-1.75V7.61H2.89A9.97 9.97 0 0 0 2 12c0 1.61.39 3.13 1.09 4.39l3.21-2.64z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M12 6.05c1.5 0 2.84.52 3.9 1.53l2.92-2.92C17.05 3.01 14.74 2 12 2 8.01 2 4.57 4.27 2.89 7.61l3.41 2.64c.8-2.41 3.05-4.2 5.7-4.2z"
                      />
                    </svg>
                    <span>
                      {googleSubmitting
                        ? 'Opening Google Sign-In...'
                        : redirecting
                          ? 'Redirecting to Google...'
                          : 'Continue with Google'}
                    </span>
                  </button>

                  {isEmbedded && !displayError && (
                    <div className="mt-2.5 text-center">
                      <a
                        href={currentHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-sky-400 transition-colors"
                      >
                        <span>Pop-up blocked in preview? Open in new tab</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <span>Smart Cloud Auto-Scaler</span>
            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-semibold">
              ₹10 / server / hr
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
