import React, { useState } from 'react';
import { LogIn, GraduationCap } from 'lucide-react';
import { motion } from 'motion/react';

interface LoginProps {
  onLogin: (username: string) => void;
  isLoading: boolean;
}

export default function Login({ onLogin, isLoading }: LoginProps) {
  const [username, setUsername] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (username.trim()) {
      onLogin(username.trim());
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-natural-bg px-4 py-12 sm:px-6 lg:px-8">
      <motion.div 
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4 }}
        className="w-full max-w-md space-y-8 rounded-[32px] border border-natural-border/40 bg-white p-8 shadow-[0_20px_50px_rgba(138,154,91,0.08)]"
      >
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-natural-primary text-white shadow-lg shadow-natural-primary/10">
            <GraduationCap className="h-8 w-8" />
          </div>
          <h2 className="mt-6 text-3xl font-bold tracking-tight text-natural-dark font-serif">
            英文词句循环记忆系统
          </h2>
          <p className="mt-2 text-sm text-natural-muted font-serif italic">
            基于 React + Node.js 架构的多维度循环高效背词应用
          </p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label htmlFor="username" className="text-xs font-semibold uppercase tracking-wider text-natural-muted">
              用户名
            </label>
            <input
              id="username"
              name="username"
              type="text"
              required
              disabled={isLoading}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="请输入您的用户名登录或注册..."
              className="block w-full rounded-2xl border border-natural-border/60 bg-natural-light/30 px-4 py-3 text-natural-text placeholder-natural-muted/60 focus:border-natural-primary focus:bg-white focus:outline-none focus:ring-1 focus:ring-natural-primary disabled:opacity-50 font-medium"
            />
          </div>

          <button
            type="submit"
            disabled={isLoading || !username.trim()}
            className="group relative flex w-full justify-center rounded-xl bg-natural-primary px-4 py-3.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(138,154,91,0.25)] transition-all hover:bg-natural-dark hover:shadow-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-natural-primary active:scale-95 disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
          >
            {isLoading ? (
              <span className="flex items-center gap-2">
                <svg className="h-5 w-5 animate-spin text-white" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                正在载入...
              </span>
            ) : (
              <span className="flex items-center gap-2">
                <LogIn className="h-5 w-5" />
                进入系统
              </span>
            )}
          </button>
        </form>

        <div className="rounded-2xl bg-natural-light/50 border border-natural-border/20 p-4 text-xs text-natural-dark/90">
          <p className="font-bold text-natural-primary mb-1">💡 登录说明：</p>
          <p className="leading-relaxed">无需密码。输入任何独特的用户名即可开始。系统会自动为您保存单词进度、生词本记录，随时跨设备续学。</p>
        </div>
      </motion.div>
    </div>
  );
}
