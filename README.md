# Atlas — AI Workspace Platform

[![Frontend](https://img.shields.io/badge/Frontend-Vercel-black?logo=vercel&logoColor=white)](https://atlas-swart-eight.vercel.app/)
[![Backend](https://img.shields.io/badge/Backend-Render-darkblue?logo=render&logoColor=white)](https://atlas-5xnl.onrender.com/)
[![Stack](https://img.shields.io/badge/Stack-Next.js%20%7C%20TypeScript%20%7C%20Node.js%20%7C%20Express%20%7C%20MongoDB-emerald)](#tech-stack)

Atlas is a full-stack AI workspace. It helps people talk with AI models, create images, and upload documents to ask questions about them. It also includes user accounts, saved chat history, usage limits, and payment support.

---

## Features

* **AI Chat**
  * Streams responses in real time using Server-Sent Events (SSE).
  * Supports multiple AI models and providers.
  * Lets users pick a persona or write custom instructions for a chat.
  * Saves chats automatically and keeps long conversations within model limits using rolling summaries.

* **Document Chat (RAG)**
  * Upload PDF, Markdown, text, CSV/JSON, and source code files up to 10 MB.
  * Extracts text, splits it into small chunks, creates embeddings, and stores them for search.
  * Finds the most useful parts of a document and adds them to the chat context.
  * Answers include source labels so users can see where the information came from.
  * Uses OpenAI embeddings when `OPENAI_API_KEY` is set. Otherwise, it uses a built-in local embedding method, so the app still works without an OpenAI key.

* **Image Generation**
  * Creates images with OpenAI DALL-E 3.
  * Stores images on Cloudinary and shows them in the gallery.

* **Accounts and Security**
  * Email sign-up and login with short-lived JWT access tokens and rotating refresh tokens.
  * Email verification and password reset.
  * Google and GitHub OAuth login.
  * Protected API routes with user ownership checks and deleted-user rejection.
  * Scoped request rate limits, Helmet security headers, input validation, and Mongo operator sanitization.

* **Speed and Reliability**
  * Optional Redis caching and BullMQ background jobs for email, document indexing, and image generation. The app works without Redis by running jobs inline.
  * Structured logs with request IDs, latency/error metrics, and `/health`, `/ready`, and `/metrics` endpoints.
  * Fast uploads with in-memory file handling.
  * Clear error messages for bad files, large files, and unsupported formats.
  * Docker Compose setup for local runs and GitHub Actions CI for lint, typecheck, and tests.

* **Chat Experience**
  * Conversation search, Markdown/JSON export, and keyboard shortcuts (`Ctrl+K` search, `Ctrl+/` focus input, `Ctrl+Shift+O` new chat).
  * Edit and resend earlier messages, or regenerate the last reply.

* **Payments**
  * Optional Razorpay integration for paid plans and subscriptions.

---

## Tech Stack

| Layer | Tools |
| --- | --- |
| **Frontend** | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Zustand, Framer Motion, Axios |
| **Backend** | Node.js, Express 5, TypeScript, Mongoose, express-validator |
| **Database** | MongoDB (MongoDB Atlas or local) |
| **AI Providers** | Groq SDK and OpenAI SDK |
| **Document Processing** | Multer, unpdf, custom chunking and retrieval service |
| **File Storage** | Cloudinary |
| **Cache & Queues** | Redis + BullMQ (optional) |
| **Auth** | JWT access + rotating refresh tokens, Passport (Google and GitHub OAuth) |
| **DevOps** | Docker Compose, GitHub Actions |
| **Payments** | Razorpay |
| **Tests** | Bun test runner |
| **API Docs** | Swagger UI |

---

## Project Structure

```text
Atlas/
├── backend/                     # Express API (TypeScript)
│   ├── config/                  # MongoDB, Redis, Passport, Swagger, Cloudinary
│   ├── controllers/             # Auth, chat, document, image, payment logic
│   ├── middleware/              # Auth, validation, error handling, rate limits
│   ├── models/                  # Mongoose models (User, Chat, Document, etc.)
│   ├── routes/                  # API routes
│   ├── services/
│   │   ├── ai/                  # Model routing, context, personas, summaries
│   │   └── rag/                 # File text extraction, chunking, embeddings, retrieval
│   ├── tests/                   # Unit tests
│   ├── utils/                   # Logger and helper functions
│   ├── .env.example             # Backend environment template
│   └── index.ts                 # Server entry point
├── frontend/                    # Next.js app (TypeScript)
│   ├── public/                  # Static assets
│   └── src/
│       ├── app/                 # Pages and routes (chat, login, pricing, etc.)
│       ├── lib/                 # Axios API client
│       └── store/               # Zustand auth and UI stores
├── QUICK_START.md               # Step-by-step local setup guide
├── OAUTH_SETUP.md               # Google and GitHub OAuth setup
├── SystemDesign.md              # System design notes
└── ROADMAP.md                   # Completed and planned work
```

---

## Quick Start

### Requirements

* Node.js 20.9 or newer
* MongoDB Atlas account or a local MongoDB server
* Git
* Optional: a Groq API key and an OpenAI API key

### 1. Clone the repository

```bash
git clone https://github.com/ChandanSha-bit/Atlas.git
cd Atlas
```

### 2. Install dependencies

```bash
# Backend
cd backend
npm install

# Frontend (open a new terminal)
cd frontend
npm install
```

### 3. Set up environment variables

Create `backend/.env` from the example file:

```bash
cd backend
cp .env.example .env
```

Fill in the required values. At minimum, you need:

```env
PORT=5000
FRONTEND_URL=http://localhost:3000
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=your_long_random_secret
GROQ_API_KEY=your_groq_api_key
```

Access tokens expire after 15 minutes by default (`JWT_EXPIRE`); refresh tokens rotate automatically and last 30 days (`JWT_REFRESH_EXPIRE_DAYS`). If you set `REDIS_URL`, caching and BullMQ background jobs are enabled.

### Run with Docker (optional)

```bash
docker compose up --build
```

This starts MongoDB, Redis, the backend on port 5000, and the frontend on port 3000. Pass any AI or OAuth keys through your shell or a `.env` file next to `docker-compose.yml`.

Create `frontend/.env.local`:

```env
NEXT_PUBLIC_API_URL=http://localhost:5000/api
```

See [backend/.env.example](backend/.env.example) for all optional settings, including Redis, Cloudinary, email, OAuth, Razorpay, and document embedding options.

### 4. Run the app

Start the backend API (port 5000):

```bash
cd backend
npm run dev
```

Start the frontend (port 3000) in a second terminal:

```bash
cd frontend
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Main API Routes

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account |
| `POST` | `/api/auth/login` | Log in |
| `GET` | `/api/auth/me` | Get the current user profile |
| `GET` | `/api/chat` | List the user's chats |
| `POST` | `/api/chat` | Send a chat message |
| `POST` | `/api/chat/stream` | Stream a chat reply with SSE |
| `PATCH` | `/api/chat/:id/settings` | Change model, persona, or instructions |
| `POST` | `/api/documents` | Upload and index a document |
| `GET` | `/api/documents` | List the user's documents |
| `DELETE` | `/api/documents/:id` | Delete a document |
| `POST` | `/api/images/generate` | Generate an image |
| `GET` | `/api/images/history` | List generated images |

Swagger docs are available at [http://localhost:5000/api/docs](http://localhost:5000/api/docs) when the backend is running. Check `backend/config/swagger.ts` for the full list of routes.

---

## Tests and Build Checks

```bash
# Backend tests
cd backend
npm test

# Backend TypeScript build
npm run build

# Frontend type check
cd frontend
npx tsc --noEmit

# Frontend lint
npm run lint
```

---

## Documentation

* [Quick Start Guide](QUICK_START.md)
* [OAuth Setup](OAUTH_SETUP.md)
* [System Design](SystemDesign.md)
* [Roadmap](ROADMAP.md)

---

## License

This project is licensed under the ISC License.
