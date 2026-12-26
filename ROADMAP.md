# Atlas — Advancement Roadmap

> **Tracking Rule:** Whenever a task is completed, update its checkbox from `- [ ]` to `- [x]` and record the date/commit or brief note if helpful.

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

- [ ] **Implement SSE token streaming** for `sendMessage` (`backend/controllers/chatController.ts` + `frontend/src/app/chat/page.tsx`)
  - [x] Backend: added `POST /api/chat/stream` (`streamMessage` in `backend/controllers/chatController.ts` + route + test). *(2026-12-26)*
  - [ ] Frontend: connect `frontend/src/app/chat/page.tsx` to `POST /api/chat/stream` and render tokens live.
- [ ] **Add multi-model & provider routing**
  - Abstract LLM provider calls behind a unified service (`backend/services/ai/`), supporting model selection (e.g., fast vs. reasoning vs. coding models).
  - Expose model selection in the frontend chat UI and persist model choice per chat or message.
- [ ] **Add context window management**
  - Implement token-budget trimming / rolling conversation summarization so long chats stay within model limits.
- [ ] **Add system prompts / custom personas**
  - Allow users to pick or customize assistant personas/instructions per chat.

---

## Phase 3: Advanced AI Capabilities (RAG & Tool Calling)
Move Atlas beyond plain chat into an intelligent workspace.

- [ ] **Document & file upload (RAG)**
  - Add file upload endpoint (PDF, Markdown, code, text), chunking, embeddings, and vector retrieval so users can chat with their documents.
- [ ] **Tool calling / Agentic actions**
  - Enable structured tool calls inside chat (e.g., inline image generation, web search, or code/diagram rendering).
- [ ] **Usage & token analytics**
  - Track per-user token usage, latency, and energy/credit consumption with a usage breakdown in Settings/Dashboard.

---

## Phase 4: Production Polish & DevOps
- [ ] **Docker & local orchestration** (`docker-compose.yml` for backend, frontend, MongoDB, Redis).
- [ ] **CI pipeline** (GitHub Actions for lint, typecheck, and tests on PRs).
- [ ] **UI/UX polish**: Chat search, export (Markdown/JSON), keyboard shortcuts, and regenerate/edit-message flows.
