"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type { Answer, Question } from "@vedic/shared";
import { shortDate } from "@/lib/format";
import { toast } from "@/stores/toastStore";
import { UserAvatar } from "@/components/UserAvatar";
import { ReviewAuthLightbox } from "@/components/spa/ReviewAuthLightbox";
import {
  clearPendingQa,
  loadPendingQa,
  savePendingQa,
  type PendingQa,
} from "@/lib/listingAuth";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4100";

function withCount(q: Question): Question {
  return {
    ...q,
    answerCount: q.answerCount ?? q.answers?.length ?? 0,
    answers: q.answers ?? [],
  };
}

export function QASection({
  slug,
  spaName,
  initial,
}: {
  slug: string;
  spaName: string;
  initial: Question[];
}) {
  const { data: session, update } = useSession();
  const [questions, setQuestions] = useState(() => initial.map(withCount));
  const [threads, setThreads] = useState<Record<number, Answer[]>>({});
  const [openIds, setOpenIds] = useState<Set<number>>(new Set());
  const [loadingIds, setLoadingIds] = useState<Set<number>>(new Set());
  const [newQuestion, setNewQuestion] = useState("");
  const [compose, setCompose] = useState<{ questionId: number; parentAnswerId: number | null } | null>(
    null
  );
  const [answerText, setAnswerText] = useState("");
  const [busy, setBusy] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [authKind, setAuthKind] = useState<"ask" | "answer" | "reply">("ask");
  const tokenRef = useRef<string | undefined>(session?.apiToken);
  const resumedRef = useRef(false);
  tokenRef.current = session?.apiToken;

  async function refreshList() {
    const res = await fetch(`${API_URL}/spas/${slug}/questions`, { cache: "no-store" });
    if (res.ok) setQuestions(((await res.json()) as Question[]).map(withCount));
  }

  const loadThread = useCallback(async (questionId: number) => {
    setLoadingIds((prev) => new Set(prev).add(questionId));
    try {
      const res = await fetch(`${API_URL}/questions/${questionId}/answers`, { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load answers");
      const data = (await res.json()) as { answers: Answer[] };
      setThreads((prev) => ({ ...prev, [questionId]: data.answers ?? [] }));
      setOpenIds((prev) => new Set(prev).add(questionId));
    } catch (err) {
      toast(err instanceof Error ? err.message : "Could not load answers", "error");
    } finally {
      setLoadingIds((prev) => {
        const next = new Set(prev);
        next.delete(questionId);
        return next;
      });
    }
  }, []);

  const waitForToken = useCallback(
    async (preferred?: string | null) => {
      if (preferred) return preferred;
      if (tokenRef.current) return tokenRef.current;
      let sess = await update();
      if (sess?.apiToken) return sess.apiToken;
      await new Promise((r) => setTimeout(r, 300));
      sess = await update();
      return sess?.apiToken || tokenRef.current || "";
    },
    [update]
  );

  const persistDraft = useCallback(() => {
    if (compose) {
      savePendingQa(slug, {
        kind: "answer",
        body: answerText,
        questionId: compose.questionId,
        parentAnswerId: compose.parentAnswerId,
      });
      return;
    }
    savePendingQa(slug, { kind: "ask", body: newQuestion });
  }, [compose, answerText, newQuestion, slug]);

  const postAsk = useCallback(
    async (body: string, token: string) => {
      if (body.length < 5) return;
      setBusy(true);
      try {
        const res = await fetch(`${API_URL}/spas/${slug}/questions`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ body }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? "Could not post question");
        }
        setNewQuestion("");
        clearPendingQa(slug);
        await refreshList();
        toast("Question posted.");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not post question", "error");
      } finally {
        setBusy(false);
      }
    },
    [slug]
  );

  const postAnswer = useCallback(
    async (questionId: number, body: string, token: string, parentAnswerId: number | null) => {
      if (body.length < 2) return;
      setBusy(true);
      try {
        const res = await fetch(`${API_URL}/questions/${questionId}/answers`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ body, parentAnswerId }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data.error ?? "Could not post reply");
        }
        setCompose(null);
        setAnswerText("");
        clearPendingQa(slug);
        setQuestions((prev) =>
          prev.map((q) => (q.id === questionId ? { ...q, answerCount: q.answerCount + 1 } : q))
        );
        await loadThread(questionId);
        toast(parentAnswerId ? "Reply saved." : "Answer saved.");
      } catch (err) {
        toast(err instanceof Error ? err.message : "Could not post reply", "error");
      } finally {
        setBusy(false);
      }
    },
    [slug, loadThread]
  );

  const runPending = useCallback(
    async (pending: PendingQa, token: string) => {
      if (pending.kind === "ask") {
        setNewQuestion(pending.body);
        await postAsk(pending.body, token);
      } else {
        setCompose({
          questionId: pending.questionId,
          parentAnswerId: pending.parentAnswerId ?? null,
        });
        setAnswerText(pending.body);
        await postAnswer(pending.questionId, pending.body, token, pending.parentAnswerId ?? null);
      }
    },
    [postAsk, postAnswer]
  );

  async function ask() {
    if (newQuestion.length < 5) return;
    const token = session?.apiToken;
    if (!token) {
      setAuthKind("ask");
      savePendingQa(slug, { kind: "ask", body: newQuestion });
      setAuthOpen(true);
      return;
    }
    await postAsk(newQuestion, token);
  }

  async function submitCompose() {
    if (!compose || answerText.length < 2) return;
    const token = session?.apiToken;
    if (!token) {
      const kind = compose.parentAnswerId ? "reply" : "answer";
      setAuthKind(kind);
      savePendingQa(slug, {
        kind: "answer",
        body: answerText,
        questionId: compose.questionId,
        parentAnswerId: compose.parentAnswerId,
      });
      setAuthOpen(true);
      return;
    }
    await postAnswer(compose.questionId, answerText, token, compose.parentAnswerId);
  }

  function toggleThread(questionId: number) {
    if (openIds.has(questionId)) {
      setOpenIds((prev) => {
        const next = new Set(prev);
        next.delete(questionId);
        return next;
      });
      return;
    }
    void loadThread(questionId);
  }

  function startCompose(questionId: number, parentAnswerId: number | null) {
    setCompose({ questionId, parentAnswerId });
    setAnswerText("");
    if (!openIds.has(questionId) && parentAnswerId != null) void loadThread(questionId);
  }

  useEffect(() => {
    if (!session?.apiToken || resumedRef.current) return;
    const pending = loadPendingQa(slug);
    if (!pending) return;
    resumedRef.current = true;
    clearPendingQa(slug);
    void runPending(pending, session.apiToken);
  }, [session?.apiToken, slug, runPending]);

  function answerBlock(a: Answer, questionId: number, depth: number) {
    const nested = depth > 0;
    const composingHere = compose?.questionId === questionId && compose.parentAnswerId === a.id;
    const body = (
      <>
        {a.isVendor ? (
          <p className="text-xs font-semibold uppercase tracking-wide text-turmeric-800">
            Response from {spaName}
          </p>
        ) : (
          <p className="text-xs font-semibold">
            {a.isAdmin ? (
              <span>{a.user.name}</span>
            ) : (
              <Link href={`/profile/${a.user.username}`} className="hover:underline">
                {a.user.name}
              </Link>
            )}{" "}
            <span className="font-normal text-foreground/50">{shortDate(a.createdAt)}</span>
          </p>
        )}
        <p className="mt-1 text-sm text-foreground/80">{a.body}</p>
        {composingHere ? (
          <ComposeRow
            value={answerText}
            onChange={setAnswerText}
            onSubmit={() => void submitCompose()}
            busy={busy}
            signedIn={Boolean(session)}
            placeholder="Write a reply"
            submitLabel={session ? "Reply" : "Sign in to reply"}
          />
        ) : (
          <button
            type="button"
            onClick={() => startCompose(questionId, a.id)}
            className="mt-1.5 text-xs text-veda-600 hover:underline"
          >
            Reply
          </button>
        )}
      </>
    );

    return (
      <div
        key={a.id}
        className={
          nested
            ? "mt-2"
            : `mt-3 rounded-xl p-3 ${a.isVendor ? "bg-turmeric-50" : "bg-veda-50"}`
        }
      >
        {a.isVendor && !nested ? (
          body
        ) : (
          <div className="flex items-start gap-2 text-sm">
            <UserAvatar name={a.user.name} src={a.user.avatarUrl} size={nested ? 24 : 36} />
            <div className="min-w-0 flex-1">
              {a.isVendor ? (
                <>
                  <p className="text-xs font-semibold uppercase tracking-wide text-turmeric-800">
                    Response from {spaName}
                  </p>
                  <p className="mt-1 text-sm text-foreground/80">{a.body}</p>
                  {composingHere ? (
                    <ComposeRow
                      value={answerText}
                      onChange={setAnswerText}
                      onSubmit={() => void submitCompose()}
                      busy={busy}
                      signedIn={Boolean(session)}
                      placeholder="Write a reply"
                      submitLabel={session ? "Reply" : "Sign in to reply"}
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => startCompose(questionId, a.id)}
                      className="mt-1.5 text-xs text-veda-600 hover:underline"
                    >
                      Reply
                    </button>
                  )}
                </>
              ) : (
                body
              )}
            </div>
          </div>
        )}
        {a.replies?.length
          ? a.replies.map((reply) => (
              <div
                key={reply.id}
                className={depth < 8 ? "ml-2 border-l-2 border-veda-200 pl-2.5" : "mt-1"}
              >
                {answerBlock(reply, questionId, depth + 1)}
              </div>
            ))
          : null}
      </div>
    );
  }

  return (
    <section id="listing-qa" className="mt-10 scroll-mt-16">
      <h2 className="text-lg font-semibold text-veda-900">Questions &amp; answers</h2>

      <div className="mt-3 flex gap-2">
        <input
          value={newQuestion}
          onChange={(e) => setNewQuestion(e.target.value)}
          placeholder="Ask the community or the clinic a question"
          className="w-full rounded-full border border-veda-200 px-4 py-2 text-sm"
        />
        <button
          onClick={() => void ask()}
          disabled={busy || newQuestion.length < 5}
          className="shrink-0 rounded-full bg-veda-700 px-4 py-2 text-sm text-white hover:bg-veda-600 disabled:opacity-50"
        >
          {session ? "Ask" : "Sign in to ask"}
        </button>
      </div>

      <div className="mt-4 space-y-3">
        {questions.length === 0 ? (
          <p className="text-sm text-foreground/60">No questions yet. Be the first to ask.</p>
        ) : null}
        {questions.map((q) => {
          const open = openIds.has(q.id);
          const loading = loadingIds.has(q.id);
          const thread = threads[q.id] ?? [];
          const answeringHere = compose?.questionId === q.id && compose.parentAnswerId == null;
          return (
            <div key={q.id} className="rounded-2xl border border-veda-100 bg-white p-4">
              <div className="flex items-start gap-3">
                <UserAvatar name={q.user.name} src={q.user.avatarUrl} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm">
                    <Link href={`/profile/${q.user.username}`} className="font-medium text-veda-900 hover:underline">
                      {q.user.name}
                    </Link>{" "}
                    <span className="text-xs text-foreground/50">{shortDate(q.createdAt)}</span>
                  </p>
                  <p className="mt-1 text-sm text-foreground/85">{q.body}</p>
                </div>
              </div>

              <p className="mt-3 text-xs text-veda-700">
                {q.answerCount > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleThread(q.id)}
                      className="font-medium hover:underline"
                    >
                      {loading ? "Loading…" : `Answers (${q.answerCount})`}
                    </button>
                    <span className="mx-2 text-foreground/30">|</span>
                  </>
                ) : null}
                {answeringHere ? null : (
                  <button
                    type="button"
                    onClick={() => startCompose(q.id, null)}
                    className="hover:underline"
                  >
                    Reply to this question
                  </button>
                )}
              </p>

              {answeringHere ? (
                <ComposeRow
                  value={answerText}
                  onChange={setAnswerText}
                  onSubmit={() => void submitCompose()}
                  busy={busy}
                  signedIn={Boolean(session)}
                  placeholder="Write an answer"
                  submitLabel={session ? "Reply" : "Sign in to reply"}
                />
              ) : null}

              {open
                ? loading && thread.length === 0
                  ? (
                      <p className="mt-3 text-sm text-foreground/50">Loading answers…</p>
                    )
                  : thread.length === 0
                    ? (
                        <p className="mt-3 text-sm text-foreground/50">No answers yet.</p>
                      )
                    : (
                        thread.map((a) => answerBlock(a, q.id, 0))
                      )
                : null}
            </div>
          );
        })}
      </div>

      <ReviewAuthLightbox
        open={authOpen}
        onClose={() => setAuthOpen(false)}
        onBeforeGoogle={persistDraft}
        onAuthenticated={async (sess) => {
          setAuthOpen(false);
          const token = await waitForToken(sess?.apiToken);
          const pending = loadPendingQa(slug);
          if (!token || !pending) return;
          resumedRef.current = true;
          await runPending(pending, token);
        }}
        title={
          authKind === "ask"
            ? "Please login / sign up to post your question"
            : authKind === "reply"
              ? "Please login / sign up to post your reply"
              : "Please login / sign up to post your answer"
        }
        description="Stay on this listing. After you continue, your question or reply will be posted."
        loginSubmitLabel={
          authKind === "ask"
            ? "Sign in and post question"
            : authKind === "reply"
              ? "Sign in and post reply"
              : "Sign in and post answer"
        }
        signupSubmitLabel={
          authKind === "ask"
            ? "Create account and post question"
            : authKind === "reply"
              ? "Create account and post reply"
              : "Create account and post answer"
        }
      />
    </section>
  );
}

function ComposeRow({
  value,
  onChange,
  onSubmit,
  busy,
  signedIn,
  placeholder,
  submitLabel,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  busy: boolean;
  signedIn: boolean;
  placeholder: string;
  submitLabel: string;
}) {
  return (
    <div className="mt-2 flex gap-2">
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full rounded-full border border-veda-200 px-3 py-1.5 text-sm"
      />
      <button
        type="button"
        onClick={onSubmit}
        disabled={busy || value.length < 2}
        className="shrink-0 rounded-full bg-veda-700 px-3 py-1.5 text-sm text-white disabled:opacity-50"
      >
        {submitLabel}
      </button>
      <span className="sr-only">{signedIn ? "Reply" : "Sign in to reply"}</span>
    </div>
  );
}
