"use client";

import { useChat } from "@ai-sdk/react";
import { useState, useRef, useEffect, useLayoutEffect, FormEvent } from "react";
import { MessageCircle, X, Send, Bot, User, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { friendlyChatError, MAX_QUESTION_CHARS, QUESTION_TOO_LONG } from "@/lib/chat-error";
import { ChatText } from "@/components/chat-text";
import { ProposalCard, type Decision } from "@/components/ai-proposals";
import { applyProposal, type Outcome } from "@/lib/apply-proposal";
import type { Proposal } from "@/lib/chat-proposals";
import { useAiAssistant } from "@/hooks/useAiAssistant";
import { ASK_ASSISTANT_EVENT } from "@/hooks/useAskAssistant";
import Link from "next/link";

const STARTERS = [
  "Where could I spend less?",
  "How much did I spend this month?",
  "What are my account balances?",
  "Show me my budget status",
  "What's my biggest expense category?",
];

type MessagePart = { type: string; text?: string; state?: string; toolCallId?: string; output?: unknown };

/** The suggestions the assistant has made in a message (each is a card with a Confirm button). */
function getProposals(parts: MessagePart[]): { id: string; proposals: Proposal[] }[] {
  return parts.flatMap((p) => {
    if (p.type !== "tool-proposeChanges" || p.state !== "output-available" || !p.toolCallId) return [];
    const proposals = (p.output as { proposals?: Proposal[] } | undefined)?.proposals;
    return proposals && proposals.length > 0 ? [{ id: p.toolCallId, proposals }] : [];
  });
}

function getMessageText(parts: { type: string; text?: string }[]): string {
  return parts
    .filter((p) => p.type === "text")
    .map((p) => p.text ?? "")
    .join("");
}

export function AiChat() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const questionTooLong = input.trim().length > MAX_QUESTION_CHARS;
  const bottomRef = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, status, error } = useChat();
  const ai = useAiAssistant();
  const [consentError, setConsentError] = useState("");
  const [turningOn, setTurningOn] = useState(false);
  // What the user decided about each suggestion. Kept here, not in the panel, so closing the panel cannot reset it.
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const isLoading = status === "streaming" || status === "submitted";

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // A page's "ask the assistant" button: open the panel and send the question. If the user has not
  // agreed yet, or an answer is still coming, leave it in the box instead of sending it.
  useLayoutEffect(() => {
    const onAsk = (e: Event) => {
      const question = (e as CustomEvent<{ question?: unknown }>).detail?.question;
      if (typeof question !== "string" || !question.trim()) return;
      setOpen(true);
      if (ai.state === "on" && !isLoading && question.trim().length <= MAX_QUESTION_CHARS) sendMessage({ text: question.trim() });
      else setInput(question.trim());
    };
    window.addEventListener(ASK_ASSISTANT_EVENT, onAsk);
    return () => window.removeEventListener(ASK_ASSISTANT_EVENT, onAsk);
  }, [ai.state, isLoading, sendMessage]);

  function submit(text: string) {
    const trimmed = text.trim();
    if (!trimmed || trimmed.length > MAX_QUESTION_CHARS || isLoading) return;
    setInput("");
    sendMessage({ text: trimmed });
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit(input);
  }

  const isEmpty = messages.length === 0;

  async function confirmProposals(id: string, proposals: Proposal[]) {
    setDecisions((d) => (d[id] ? d : { ...d, [id]: { state: "working" } }));
    const outcomes: Outcome[] = [];
    for (const p of proposals) outcomes.push(await applyProposal(p));
    setDecisions((d) => ({ ...d, [id]: { state: "done", outcomes } }));
  }

  async function turnOn() {
    setTurningOn(true);
    setConsentError("");
    const problem = await ai.setEnabled(true);
    setTurningOn(false);
    if (problem) setConsentError(problem);
  }

  // Not set up on this installation (or not loaded yet): there is nothing to offer.
  if (ai.state === "loading" || ai.state === "unavailable") return null;
  const agreed = ai.state === "on";

  return (
    <>
      {/* Floating toggle button */}
      <button
        onClick={() => setOpen((o) => !o)}
        aria-label={open ? "Close chat" : "Open AI assistant"}
        className={cn(
          "fixed bottom-5 right-5 z-50 flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition-all",
          "bg-primary text-primary-foreground hover:opacity-90 active:scale-95",
          open && "rotate-90 opacity-80"
        )}
      >
        {open ? <X className="h-5 w-5" /> : <MessageCircle className="h-5 w-5" />}
      </button>

      {/* Chat panel */}
      {open && (
        <div
          className={cn(
            "fixed bottom-20 right-5 z-50 flex flex-col",
            "w-[min(380px,calc(100vw-2rem))] h-[520px] max-h-[calc(100vh-7rem)]",
            "rounded-xl border border-border bg-background shadow-2xl overflow-hidden"
          )}
        >
          {/* Header */}
          <div className="flex items-center gap-2 px-4 py-3 border-b border-border bg-muted/40">
            <Bot className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">Finance Assistant</span>
            <span className="ml-auto text-xs text-muted-foreground">AI-powered</span>
          </div>

          {!agreed && (
            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3 text-sm" data-testid="ai-consent">
              <Bot className="h-8 w-8 text-primary/60" />
              <p className="font-medium">Turn on the assistant?</p>
              <p className="leading-relaxed">
                It answers using an AI service run by Anthropic. When you ask something, your question and the
                figures needed to answer it (merchant names, amounts, categories, balances, budgets and goals) are
                sent to Anthropic. Transfer descriptions can include names of people you pay or who pay you. Lookups exclude your sign-in details, but what you type in chat is sent to Anthropic.
              </p>
              <p className="text-xs text-muted-foreground">
                You can turn it off at any time in <Link href="/settings" className="underline">Settings</Link>.
              </p>
              <div className="flex gap-2 pt-1">
                <Button onClick={turnOn} disabled={turningOn} size="sm">
                  {turningOn ? "Turning on..." : "Turn on the assistant"}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
                  Not now
                </Button>
              </div>
              {consentError && <p className="text-xs text-destructive" role="alert">{consentError}</p>}
            </div>
          )}

          {agreed && (
          <>
          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {isEmpty ? (
              <div className="flex flex-col items-center gap-4 pt-6 text-center">
                <Bot className="h-10 w-10 text-primary/60" />
                <div>
                  <p className="text-sm font-medium">Ask me anything about your finances</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    I can look up transactions, balances and budgets, and suggest where to save.
                  </p>
                </div>
                <div className="flex flex-col gap-2 w-full mt-2">
                  {STARTERS.map((s) => (
                    <button
                      key={s}
                      onClick={() => submit(s)}
                      className="text-xs text-left px-3 py-2 rounded-lg border border-border bg-muted/50 hover:bg-muted transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m) => {
                const text = getMessageText(
                  m.parts as { type: string; text?: string }[]
                );
                const proposals = getProposals(m.parts as MessagePart[]);
                if (!text && proposals.length === 0 && m.role !== "user") return null;
                return (
                  <div key={m.id} className="space-y-2">
                  {(text || m.role === "user") && (
                  <div
                    className={cn(
                      "flex gap-2 text-sm",
                      m.role === "user" ? "flex-row-reverse" : "flex-row"
                    )}
                  >
                    <div
                      className={cn(
                        "flex h-6 w-6 shrink-0 items-center justify-center rounded-full",
                        m.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground"
                      )}
                    >
                      {m.role === "user" ? (
                        <User className="h-3 w-3" />
                      ) : (
                        <Bot className="h-3 w-3" />
                      )}
                    </div>
                    <div
                      className={cn(
                        "max-w-[82%] rounded-xl px-3 py-2 leading-relaxed",
                        m.role === "user" && "whitespace-pre-wrap",
                        m.role === "user"
                          ? "bg-primary text-primary-foreground rounded-tr-sm"
                          : "bg-muted text-foreground rounded-tl-sm"
                      )}
                    >
                      {text ? (
                        m.role === "user" ? text : <ChatText text={text} />
                      ) : (
                        <span className="text-muted-foreground text-xs italic">Thinking…</span>
                      )}
                    </div>
                  </div>
                  )}
                  {proposals.map(({ id, proposals: items }) => (
                    <ProposalCard
                      key={id}
                      proposals={items}
                      decision={decisions[id]}
                      onConfirm={() => confirmProposals(id, items)}
                      onDismiss={() => setDecisions((d) => ({ ...d, [id]: { state: "dismissed" } }))}
                    />
                  ))}
                  </div>
                );
              })
            )}

            {/* Loading dots */}
            {isLoading && (
              <div className="flex gap-2">
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                  <Bot className="h-3 w-3" />
                </div>
                <div className="flex items-center gap-1 rounded-xl rounded-tl-sm bg-muted px-3 py-2">
                  <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:0ms]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground animate-bounce [animation-delay:300ms]" />
                </div>
              </div>
            )}

            {error && (
              <p className="text-xs text-destructive text-center py-1">
                {friendlyChatError(error.message)}
              </p>
            )}

            <div ref={bottomRef} />
          </div>

          {questionTooLong && <p role="alert" className="px-3 text-xs text-destructive">{QUESTION_TOO_LONG}</p>}
          {/* Input */}
          <form
            onSubmit={handleSubmit}
            className="flex gap-2 p-3 border-t border-border bg-muted/20"
          >
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about your finances…"
              disabled={isLoading}
              className="h-9 text-sm"
              autoComplete="off"
            />
            <Button
              type="submit"
              size="icon"
              className="h-9 w-9 shrink-0"
              disabled={isLoading || questionTooLong || !input.trim()}
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Send className="h-4 w-4" />
              )}
            </Button>
          </form>
          <p className="px-3 pb-2 text-[11px] leading-snug text-muted-foreground bg-muted/20" data-testid="ai-privacy-note">
            Answers come from an AI service (Anthropic). To answer, your questions and the related figures
            (amounts, merchants, categories, balances) are sent to it. Never your password or bank login.
          </p>
          </>
          )}
        </div>
      )}
    </>
  );
}
