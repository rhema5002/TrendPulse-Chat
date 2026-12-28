import {
  ChevronDown,
  ChevronRight,
  MessageSquare,
  Plus,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { FREE_GENERATORS, TRENDING_QUICK_PICKS } from '../lib/chatConstants';
import type { ChatThread, TrendingQuickPick } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface ChatSidebarProps {
  threads: ChatThread[];
  activeThreadId: string | null;
  isOpen: boolean;
  onCloseMobile: () => void;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onDeleteThread: (threadId: string) => void;
  onPickTrend: (pick: TrendingQuickPick) => void;
  isSending?: boolean;
}

export function ChatSidebar({
  threads,
  activeThreadId,
  isOpen,
  onCloseMobile,
  onNewChat,
  onSelectThread,
  onDeleteThread,
  onPickTrend,
  isSending = false,
}: ChatSidebarProps) {
  const [trendsExpanded, setTrendsExpanded] = useState(true);

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/60 lg:hidden"
        onClick={onCloseMobile}
        aria-hidden="true"
      />

      <aside
        aria-label="Chat history and trending topics"
        className="fixed inset-y-0 left-0 z-50 flex w-[272px] shrink-0 flex-col border-r border-[#1E2C3C] bg-[#0D141D] lg:static lg:z-auto"
      >
        {/* Top brand / new chat */}
        <div className="flex items-center justify-between gap-2 border-b border-[#1E2C3C] px-4 py-3.5">
          <span className="font-display text-xl font-extrabold tracking-wide text-white whitespace-nowrap">
            TrendPulse <span className="text-emerald-400">Chat</span>
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-[#16202C] hover:text-white lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2 p-3">
          <button
            type="button"
            onClick={onNewChat}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-3 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            New Chat
          </button>
          <PWAInstallButton />
        </div>

        {/* Scrollable body */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 pb-4">
          {/* Trending Topics quick-pick drawer */}
          <div className="space-y-1.5">
            <button
              type="button"
              onClick={() => setTrendsExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-xs font-semibold text-slate-200 transition-colors hover:text-white"
            >
              <span className="inline-flex items-center gap-1.5">
                <TrendingUp className="h-3.5 w-3.5 text-amber-400" />
                Trending Topics
              </span>
              {trendsExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              )}
            </button>

            {trendsExpanded && (
              <div className="flex flex-col gap-1">
                {TRENDING_QUICK_PICKS.map((pick) => (
                  <button
                    key={pick.id}
                    type="button"
                    disabled={isSending}
                    onClick={() => onPickTrend(pick)}
                    className="group flex flex-col items-start rounded-lg border border-transparent bg-[#131C27] px-3 py-2 text-left transition-colors hover:border-emerald-500/40 hover:bg-[#172331] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="text-[10px] font-medium text-emerald-400">
                      {pick.category}
                    </span>
                    <span className="text-xs font-medium text-slate-200 group-hover:text-white">
                      {pick.label}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="h-px bg-[#1E2C3C]" />

          {/* Chat history */}
          <div className="space-y-1.5">
            <p className="px-1.5 text-xs font-semibold text-slate-400">
              Recent chats
            </p>
            {threads.length === 0 ? (
              <p className="px-1.5 text-xs text-slate-500">
                Your chats will appear here.
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {threads.map((thread) => {
                  const active = thread.id === activeThreadId;
                  return (
                    <div
                      key={thread.id}
                      className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                        active
                          ? 'bg-[#182534] text-white'
                          : 'text-slate-400 hover:bg-[#131C27] hover:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectThread(thread.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                        <span className="truncate font-medium">{thread.title}</span>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteThread(thread.id);
                        }}
                        aria-label={`Delete ${thread.title}`}
                        className="rounded p-1 text-slate-500 opacity-0 transition-opacity hover:text-red-300 group-hover:opacity-100 focus:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Bottom quick links to free generators */}
        <div className="border-t border-[#1E2C3C] px-3 py-3">
          <p className="mb-1.5 px-1 text-[11px] font-medium text-slate-400">
            Free media generators
          </p>
          <div className="flex flex-wrap gap-x-2.5 gap-y-1 px-1">
            {FREE_GENERATORS.map((gen) => (
              <a
                key={gen.id}
                href={gen.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] font-medium text-slate-300 transition-colors hover:text-emerald-400 whitespace-nowrap"
              >
                {gen.name}
              </a>
            ))}
          </div>
        </div>
      </aside>
    </>
  );
}
