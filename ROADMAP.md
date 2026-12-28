# Atlas — Advancement Roadmap

> **Tracking Rule:** Whenever a task is completed, update its checkbox from `- [ ]` to `- [x]` and record the date/commit or brief note if helpful.

## Focus Pillars
1. **AI Capabilities:** Multi-model routing, RAG/document chat, tool calling/agents, streaming token UX.
2. **Architecture & Reliability:** Redis caching/queues, automated tests, Docker, observability, stronger auth/security.

---

## Phase 1: Security, Reliability & Test Foundation
Fix existing correctness/security gaps and establish automated tests before adding major features.

- [x] **Enforce chat ownership checks** in `backend/controllers/chatController.ts` *(2026-12-26)*
  - Verify `chat.user.toString() === req.user!._id.toString()` in `sendMessage` when `chatId` is provided.
  - Scope or validate ownership on `getChatById` cache hits (`chat:${userId}:${chatId}` or check `chat.user` after cache lookup).
- [x] **Replace blocking Redis `KEYS`** in `backend/config/redis.ts` (`clearPattern`) with non-blocking `SCAN` iteration. *(2026-12-26)*
- [x] **Set up backend test suite** (`bun test` in `backend/package.json`) *(2026-12-26)*
  - Added unit tests in `backend/tests/chatController.test.ts` and `backend/tests/redis.test.ts` (5 passing).
- [x] **Verify TypeScript builds** cleanly across `backend` (`bun run build`) and `frontend` (`bun x tsc --noEmit`). *(2026-12-26; note: `eslint` has 36 pre-existing lint errors in `frontend/src/app` and `next build` requires network for `next/font/google`)*

---

## Phase 2: Real-Time Streaming & AI Core Upgrade
Transform the chat experience from blocking single-model responses into a fast, multi-model AI engine.

- [x] **Implement SSE token streaming** for `sendMessage` (`backend/controllers/chatController.ts` + `frontend/src/app/chat/page.tsx`) *(2026-12-27)*
  - [x] Backend: added `POST /api/chat/stream` (`streamMessage` in `backend/controllers/chatController.ts` + route + test). *(2026-12-26)*
  - [x] Frontend: `frontend/src/app/chat/page.tsx` streams from `POST /api/chat/stream`, renders tokens live, and supports stopping generation.
- [x] **Add multi-model & provider routing** *(2026-12-27)*
  - [x] Abstract LLM provider calls behind a unified service (`backend/services/ai/`), supporting model selection (e.g., fast vs. reasoning vs. coding models).
  - [x] Expose model selection in the frontend chat UI and persist model choice per chat or message.
- [x] **Add context window management** *(2026-12-27)*
  - [x] Implement token-budget trimming / rolling conversation summarization so long chats stay within model limits (`buildChatContext`, `summarizeConversation`, persisted `contextSummary`/`summarizedCount` on `Chat`).
- [x] **Add system prompts / custom personas** *(2026-12-27)*
  - [x] Allow users to pick or customize assistant personas/instructions per chat (`backend/services/ai/personas.ts`, persona picker modal, `PATCH /api/chat/:id/settings`).

---

## Phase 3: Advanced AI Capabilities (RAG & Tool Calling)
Move Atlas beyond plain chat into an intelligent workspace.

- [x] **Document & file upload (RAG)** *(2026-12-27)*
  - [x] Add file upload endpoint (PDF, Markdown, code, text), chunking, embeddings, and vector retrieval so users can chat with their documents (`/api/documents`, `backend/services/rag/`, chat UI upload + source chips; OpenAI embeddings with local hashed fallback).
- [ ] **Tool calling / Agentic actions**
  - Enable structured tool calls inside chat (e.g., inline image generation, web search, or code/diagram rendering).
- [ ] **Usage & token analytics**
  - Track per-user token usage, latency, and energy/credit consumption with a usage breakdown in Settings/Dashboard.

---

## Phase 4: Architecture, Reliability & DevOps
- [x] **Redis caching & background queues** (e.g., BullMQ for async image generation, document ingestion/chunking, and email jobs). *(2026-12-28)*
  - BullMQ queues/workers (`backend/services/jobs/`) for email, document ingestion and image generation; inline fallback when `REDIS_URL` is absent/disabled. Document/image uploads return `202` + job status endpoints when queues are enabled.
- [x] **Observability** (structured logging with request IDs, latency/error metrics, health & readiness endpoints `/health`). *(2026-12-28)*
  - JSON logs in production, request-scoped logs with `X-Request-Id`, in-memory metrics, `/health`, `/ready` and `/metrics` (optional `METRICS_TOKEN`).
- [x] **Stronger auth & security** (refresh tokens/rotation, handle deleted users in `authMiddleware.ts`, stricter rate limits, input sanitization). *(2026-12-28)*
  - Short-lived access tokens (`15m` default), hashed rotating refresh tokens (`POST /api/auth/refresh`, `/logout`), deleted-user rejection, scoped rate limiters, `$`/dot/prototype/null-byte sanitization.
- [x] **Docker & local orchestration** (`docker-compose.yml` for backend, frontend, MongoDB, Redis). *(2026-12-28)*
  - Multi-stage Dockerfiles for backend/frontend, compose stack with healthchecks, Next.js standalone output.
- [x] **CI pipeline** (GitHub Actions for lint, typecheck, and tests on PRs). *(2026-12-28)*
  - `.github/workflows/ci.yml` runs backend build + Bun tests and frontend TypeScript + ESLint on pushes/PRs to `main`.
- [x] **UI/UX polish**: Chat search, export (Markdown/JSON), keyboard shortcuts, and regenerate/edit-message flows. *(2026-12-28)*
  - Sidebar conversation search (`Ctrl+K`), Markdown/JSON export, `Ctrl+/` composer focus and `Ctrl+Shift+O` new chat, message edit & resend and last-reply regeneration with automatic token refresh on stream requests.
