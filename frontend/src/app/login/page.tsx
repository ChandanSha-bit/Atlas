"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import toast, { Toaster } from "react-hot-toast";
import { FcGoogle } from "react-icons/fc";
import { FaGithub } from "react-icons/fa";
import api from "@/lib/axios";
import { getApiErrorMessage } from "@/lib/errors";
import { useAuthStore } from "@/store/useAuthStore";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  // Unverified email state
  const [needsVerification, setNeedsVerification] = useState(false);
  const [unverifiedEmail, setUnverifiedEmail] = useState("");
  const [resending, setResending] = useState(false);
  
  const router = useRouter();
  const setAuth = useAuthStore((state) => state.setAuth);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setNeedsVerification(false);

    try {
      const res = await api.post("/auth/login", { email, password });
      const { user, token, refreshToken } = res.data;
      setAuth(user, token, refreshToken);
      toast.success(`Welcome back, ${user.name}`);
      router.push("/chat");
    } catch (error: unknown) {
      const data = (error as { response?: { data?: { needsVerification?: boolean; email?: string } } })
        .response?.data;
      if (data?.needsVerification) {
        setNeedsVerification(true);
        setUnverifiedEmail(data.email || email);
      } else {
        toast.error(getApiErrorMessage(error, "Synthesis Failed. Check credentials."));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    setResending(true);
    try {
      await api.post("/auth/resend-verification", { email: unverifiedEmail });
      toast.success("Verification email resent! Check your inbox.");
    } catch {
      toast.error("Failed to resend verification email");
    } finally {
      setResending(false);
    }
  };

  const handleOAuth = (provider: string) => {
    // Redirect to backend OAuth endpoint
    // The backend will then redirect to the provider's consent screen
    const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
    window.location.href = `${apiUrl}/auth/${provider.toLowerCase()}`;
  };

  return (
    <div className="flex-1 flex flex-col justify-center items-center relative min-h-screen overflow-hidden py-12 md:py-20">
      <Toaster position="top-center" />
      
      {/* Cinematic Landscape Background */}
      <div className="absolute inset-0 z-0 overflow-hidden">
        <Image 
          alt="Cinematic mountain landscape" 
          className="w-full h-full object-cover opacity-80" 
          src="/bg-landscape.png?v=2"
          fill
          priority
          sizes="100vw"
          quality={100}
          unoptimized
        />
        <div className="absolute inset-0 bg-tertiary-fixed/30 mix-blend-multiply"></div>
        <div className="absolute inset-0 bg-gradient-to-t from-background/90 via-background/40 to-transparent"></div>
      </div>

      <main className="relative z-10 w-full max-w-md px-margin-mobile md:px-0">
        <div className="bg-background/60 backdrop-blur-[20px] border border-border/20 rounded-xl p-8 shadow-[0_10px_40px_-10px_rgba(27,48,34,0.08)]">
          <Link href="/" className="inline-flex items-center gap-1 text-[11px] text-on-surface-variant/50 hover:text-foreground transition-colors mb-6 font-medium">
            <span className="material-symbols-outlined text-[16px]">arrow_back</span>
            Back to Atlas
          </Link>
          <h1 className="font-headline-md text-headline-md text-primary text-center mb-3">Login</h1>
          <p className="font-body-md text-body-md text-on-surface-variant text-center mb-8 px-2">
            Access the Atlas Terminal.
          </p>

          {/* OAuth Section - MOVED TO TOP */}
          <div className="mb-8">
            <div className="grid grid-cols-2 gap-4">
              <button 
                onClick={() => handleOAuth("Google")}
                className="flex items-center justify-center gap-3 py-2.5 px-4 bg-background/40 border border-border/60 rounded-lg hover:bg-background/60 transition-all active:scale-95 shadow-sm"
              >
                <FcGoogle className="text-xl" />
                <span className="font-label-md text-label-md text-on-surface font-medium">Google</span>
              </button>
              <button 
                onClick={() => handleOAuth("GitHub")}
                className="flex items-center justify-center gap-3 py-2.5 px-4 bg-background/40 border border-border/60 rounded-lg hover:bg-background/60 transition-all active:scale-95 shadow-sm"
              >
                <FaGithub className="text-xl text-foreground" />
                <span className="font-label-md text-label-md text-on-surface font-medium">GitHub</span>
              </button>
            </div>

            <div className="relative flex items-center mt-8">
              <div className="flex-grow border-t border-surface-variant/30"></div>
              <span className="flex-shrink mx-4 font-label-sm text-[10px] text-on-surface-variant uppercase tracking-[0.2em]">Or use Credentials</span>
              <div className="flex-grow border-t border-surface-variant/30"></div>
            </div>
          </div>
          
          <form onSubmit={handleSubmit} className="space-y-6">
            <div className="space-y-2">
              <label className="block font-label-md text-label-md text-on-surface" htmlFor="email">Email Address</label>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <span className="material-symbols-outlined text-outline text-[20px]">mail</span>
                </span>
                <input 
                  className="block w-full pl-10 pr-3 py-3 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-body-md text-on-surface focus:ring-2 focus:ring-primary-container/30 focus:border-primary-container transition-all shadow-inner placeholder:text-outline outline-none" 
                  id="email" 
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com" 
                  required 
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex justify-between items-center px-1">
                <label className="block font-label-md text-label-md text-on-surface" htmlFor="password">Access Key</label>
                <Link href="/reset-password" title="Forgot Password?" className="font-label-sm text-label-sm text-secondary hover:text-primary transition-colors">Forgot Key?</Link>
              </div>
              <div className="relative">
                <span className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <span className="material-symbols-outlined text-outline text-[20px]">lock</span>
                </span>
                <input 
                  className="block w-full pl-10 pr-3 py-3 bg-surface-container-low border border-surface-variant rounded-lg font-body-md text-body-md text-on-surface focus:ring-2 focus:ring-primary-container/30 focus:border-primary-container transition-all shadow-inner placeholder:text-outline outline-none" 
                  id="password" 
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••" 
                  required 
                />
              </div>
            </div>

            {needsVerification && (
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-center">
                <span className="material-symbols-outlined text-amber-600 text-[20px] block mb-1">mail_outline</span>
                <p className="text-[12px] text-amber-800 font-medium mb-2">Email not verified yet.</p>
                <p className="text-[11px] text-amber-700/70 mb-3">Check your inbox for the verification link.</p>
                <button
                  type="button"
                  onClick={handleResendVerification}
                  disabled={resending}
                  className="text-[11px] font-bold text-amber-700 underline hover:text-amber-900 transition-colors disabled:opacity-50"
                >
                  {resending ? "Sending..." : "Resend verification email"}
                </button>
              </div>
            )}
            
            <button 
              disabled={loading}
              className="w-full flex items-center justify-center py-3.5 px-4 bg-primary-container text-white rounded-lg font-label-md text-label-md shadow-sm hover:bg-primary transition-all active:scale-[0.98] border-t border-border/10 disabled:opacity-50 font-bold uppercase tracking-[0.1em]" 
              type="submit"
            >
              {loading ? "Processing..." : "Login to Terminal"}
            </button>
          </form>
          
          <div className="mt-8 text-center pt-6 border-t border-surface-variant/20">
            <p className="font-body-md text-body-md text-on-surface-variant">
              New Architect? <Link href="/register" className="font-label-md text-label-md text-secondary hover:text-primary transition-colors ml-1 font-bold">Apply for Protocol</Link>
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
