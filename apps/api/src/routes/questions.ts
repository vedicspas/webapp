import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Answer, Question } from "@vedic/shared";
import { execute, query, queryOne } from "../db/pool.js";
import { requireAuth } from "../plugins/auth.js";
import { publicPhotoUrl } from "../lib/uploads.js";
import { staticCache } from "../cache/staticCache.js";
import { notifyClinicQuestion, notifyReplyOnQuestion } from "../lib/notify.js";

interface QuestionRow {
  id: number;
  spa_id: number;
  body: string;
  created_at: string;
  user_id: number;
  username: string;
  user_name: string;
  avatar_url: string | null;
  user_created_at: string;
  answer_count?: number | string;
}

interface AnswerRow extends QuestionRow {
  question_id: number;
  is_vendor: number;
  parent_answer_id: number | null;
  vendor_user_id: number | null;
  user_role: string | null;
}

function publicUser(row: QuestionRow) {
  return {
    id: row.user_id,
    username: row.username,
    name: row.user_name,
    avatarUrl: publicPhotoUrl(row.avatar_url),
    bio: null,
    createdAt: new Date(row.user_created_at).toISOString(),
  };
}

function mapAnswer(row: AnswerRow, replies: Answer[] = []): Answer {
  const isAdmin = row.user_role === "admin";
  const user = publicUser(row);
  if (isAdmin) user.name = staticCache.adminDisplayName();
  return {
    id: row.id,
    body: row.body,
    isVendor: Number(row.user_id) === Number(row.vendor_user_id),
    isAdmin,
    createdAt: new Date(row.created_at).toISOString(),
    user,
    parentAnswerId: row.parent_answer_id == null ? null : Number(row.parent_answer_id),
    replies,
  };
}

function nestAnswers(rows: AnswerRow[]): Answer[] {
  const byParent = new Map<number | "root", AnswerRow[]>();
  for (const row of rows) {
    const key = row.parent_answer_id == null ? "root" : Number(row.parent_answer_id);
    const list = byParent.get(key) ?? [];
    list.push(row);
    byParent.set(key, list);
  }
  function build(parentKey: number | "root"): Answer[] {
    const children: AnswerRow[] = byParent.get(parentKey) ?? [];
    return children.map((child: AnswerRow) => mapAnswer(child, build(child.id)));
  }
  return build("root");
}

const MAX_REPLY_DEPTH = 12;

async function replyDepth(answerId: number): Promise<number> {
  let depth = 1;
  let current: number | null = answerId;
  while (current != null && depth <= MAX_REPLY_DEPTH) {
    const row: { parent_answer_id: number | null } | null = await queryOne(
      "SELECT parent_answer_id FROM answers WHERE id = ?",
      [current]
    );
    if (!row || row.parent_answer_id == null) break;
    current = Number(row.parent_answer_id);
    depth += 1;
  }
  return depth;
}

export async function questionRoutes(app: FastifyInstance): Promise<void> {
  app.get("/spas/:slug/questions", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const spa = await queryOne<{ id: number }>("SELECT id FROM spas WHERE slug = ?", [slug]);
    if (!spa) return reply.code(404).send({ error: "Clinic not found" });

    const questions = await query<QuestionRow>(
      `SELECT q.id, q.spa_id, q.body, q.created_at,
         u.id AS user_id, u.username, u.name AS user_name, u.avatar_url, u.created_at AS user_created_at,
         (SELECT COUNT(*) FROM answers a WHERE a.question_id = q.id) AS answer_count
       FROM questions q JOIN users u ON u.id = q.user_id
       WHERE q.spa_id = ? ORDER BY q.created_at DESC LIMIT 50`,
      [spa.id]
    );

    const result: Question[] = questions.map((q) => ({
      id: q.id,
      spaId: q.spa_id,
      body: q.body,
      createdAt: new Date(q.created_at).toISOString(),
      user: publicUser(q),
      answerCount: Number(q.answer_count ?? 0),
      answers: [],
    }));
    return result;
  });

  app.get("/questions/:id/answers", async (request, reply) => {
    const questionId = Number((request.params as { id: string }).id);
    const question = await queryOne<{ id: number }>("SELECT id FROM questions WHERE id = ?", [questionId]);
    if (!question) return reply.code(404).send({ error: "Question not found" });

    const rows = await query<AnswerRow>(
      `SELECT a.id, a.question_id, a.parent_answer_id, a.is_vendor, a.body, a.created_at,
         u.id AS user_id, u.username, u.name AS user_name, u.avatar_url, u.created_at AS user_created_at,
         v.user_id AS vendor_user_id, r.code AS user_role
       FROM answers a
       JOIN users u ON u.id = a.user_id
       LEFT JOIN roles r ON r.id = u.role_id
       JOIN questions q ON q.id = a.question_id
       JOIN spas s ON s.id = q.spa_id
       JOIN vendors v ON v.id = s.vendor_id
       WHERE a.question_id = ?
       ORDER BY a.created_at`,
      [questionId]
    );
    return { answers: nestAnswers(rows) };
  });

  app.post("/spas/:slug/questions", { preHandler: requireAuth }, async (request, reply) => {
    const { slug } = request.params as { slug: string };
    const body = z.object({ body: z.string().min(5) }).parse(request.body);

    const spa = await queryOne<{ id: number }>("SELECT id FROM spas WHERE slug = ?", [slug]);
    if (!spa) return reply.code(404).send({ error: "Clinic not found" });

    const result = await execute("INSERT INTO questions (spa_id, user_id, body) VALUES (?,?,?)", [
      spa.id,
      request.user!.id,
      body.body,
    ]);
    await notifyClinicQuestion(result.insertId);
    return reply.code(201).send({ id: result.insertId });
  });

  app.post("/questions/:id/answers", { preHandler: requireAuth }, async (request, reply) => {
    const questionId = Number((request.params as { id: string }).id);
    const body = z
      .object({
        body: z.string().min(2),
        parentAnswerId: z.number().int().positive().nullable().optional(),
      })
      .parse(request.body);

    const question = await queryOne<{ spa_id: number; vendor_user_id: number }>(
      `SELECT q.spa_id, v.user_id AS vendor_user_id
       FROM questions q JOIN spas s ON s.id = q.spa_id JOIN vendors v ON v.id = s.vendor_id
       WHERE q.id = ?`,
      [questionId]
    );
    if (!question) return reply.code(404).send({ error: "Question not found" });

    let parentAnswerId: number | null = body.parentAnswerId ?? null;
    if (parentAnswerId != null) {
      const parent = await queryOne<{ id: number }>(
        "SELECT id FROM answers WHERE id = ? AND question_id = ?",
        [parentAnswerId, questionId]
      );
      if (!parent) return reply.code(400).send({ error: "That answer is not on this question" });
      if ((await replyDepth(parentAnswerId)) >= MAX_REPLY_DEPTH) {
        return reply.code(400).send({ error: "This thread is as deep as it can go" });
      }
    }

    const isVendor = Number(question.vendor_user_id) === Number(request.user!.id);
    const result = await execute(
      "INSERT INTO answers (question_id, parent_answer_id, user_id, is_vendor, body) VALUES (?,?,?,?,?)",
      [questionId, parentAnswerId, request.user!.id, isVendor ? 1 : 0, body.body]
    );
    await notifyReplyOnQuestion(questionId, request.user!.id, body.body);
    return reply.code(201).send({ id: result.insertId });
  });
}
