# AI Interviewer

**Practice realistic interviews with adaptive AI questions, structured feedback, and progress tracking.**

AI Interviewer is a full-stack web application for technical, HR, aptitude, and resume-based interview practice. Candidates choose a format and session length, answer questions, and receive criterion-based scores and suggested stronger answers. Sessions and performance history are saved so users can review and track their progress.

## Contents

- [Highlights](#highlights)
- [Screenshots](#screenshots)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [AI provider failover](#ai-provider-failover)
- [Technology](#technology)
- [Run with Docker Compose](#run-with-docker-compose)
- [Run locally for development](#run-locally-for-development)
- [Configuration](#configuration)
- [API overview](#api-overview)
- [Security](#security)
- [Continuous integration](#continuous-integration)
- [Tests](#tests)
- [Project structure](#project-structure)

## Highlights

- **Four interview formats:** Technical, HR, Aptitude, and Resume.
- **Technical tracks:** Computer Science, Electronics, Mechanical, Civil, and Electrical.
- **Flexible sessions:** Choose 5, 10, or 20 questions.
- **Adaptive AI follow-ups:** Later questions use the interview context and previous answer to guide the conversation.
- **Structured feedback:** Each interview format has five evaluation criteria. Answers receive scores and a suggested better answer.
- **Resume-based practice:** Upload a PDF, JPEG, or PNG (up to 4 MB). The server extracts text and uses OCR when needed.
- **Voice controls:** Optional browser speech recognition and spoken questions, subject to browser support and permissions.
- **Session management:** Pause, resume, complete, retake eligible sessions, and review or delete history.
- **Progress views:** Dashboard, analytics, and a leaderboard with user comparison charts.
- **Usage limits:** Five interview starts per UTC day by default, and 15 stored sessions per user by default. The session limit is configurable.
- **Resilient AI integration:** A runtime provider policy tries configured providers in order and adapts the order after success or failure.

## Screenshots

### Landing page

![AI Interviewer landing page](docs/screenshorts/landingPage.png)

### Choose an interview

Choose an interview type, engineering branch when applicable, and question count. Resume interviews also accept an uploaded document.

![Interview setup screen](docs/screenshorts/features.png)

### Interview and feedback

The interview view presents the current question and feedback after an answer is submitted.

![Active interview screen](docs/screenshorts/active_interview_section.png)

![Completed interview evaluation](docs/screenshorts/completed_interview.png)

### Dashboard and analytics

![Dashboard](docs/screenshorts/dashboard.png)

![Analytics dashboard](docs/screenshorts/dashboard_analytical.png)

### Leaderboard

![Leaderboard](docs/screenshorts/leaderboard.png)

![Leaderboard comparison chart](docs/screenshorts/leaderboard_analytical1.png)

![Additional leaderboard analytics](docs/screenshorts/leaderboard_analyitcal2.png)

## How it works

1. Sign in or create an account.
2. Select an interview format, optional technical branch, and session length.
3. Answer questions in the browser. Technical, HR, and aptitude sessions begin with a question from the local question bank; subsequent turns use the AI service. Resume sessions use extracted resume text to start a personalized interview.
4. Review feedback after each answer and continue, pause, or finish the session.
5. Review completed sessions and follow performance in the dashboard, analytics, and leaderboard.

## Architecture

The browser uses the Next.js application. In production, its API route handler proxies requests to the Express server and manages the browser session cookie. The Express API coordinates authentication, interview state, AI calls, resume processing, and persistence.

![AI Interviewer application architecture](docs/screenshorts/AI_INTERVIEWER_architecture1.png)

```mermaid
flowchart LR
    U[Browser] --> N[Next.js client]
    N --> P[Next.js API proxy]
    P --> E[Express API]
    E --> PG[(PostgreSQL via Prisma)]
    E --> I[Interview and performance services]
    I --> Q[Local question bank]
    I --> AI[AI provider failover]
    AI --> C[Cohere]
    AI --> G[Groq]
    AI --> Z[Z.AI]
    E --> R[Resume processing]
    R --> PDF[PDF text extraction]
    R --> OCR[Image/PDF OCR]
    E -. leaderboard cache .-> Redis[(Redis)]
    Redis -. cache miss or unavailable .-> PG
```

PostgreSQL is the system of record. Redis is an optional cache for leaderboard responses only; it is not required for interviews, authentication, or other core application features. If Redis is unavailable, cache reads are treated as misses and leaderboard data is rebuilt from PostgreSQL. Docker Compose includes Redis for local use, but the API does not wait for Redis to become healthy before it starts.

### Answer submission flow

```mermaid
sequenceDiagram
    actor Candidate
    participant Web as Next.js client
    participant API as Express API
    participant AI as AI provider service
    participant DB as PostgreSQL
    participant Cache as Redis cache

    Candidate->>Web: Submit answer
    Web->>API: POST /api/interview/answer
    API->>API: Authenticate, validate, claim current turn
    API->>AI: Generate scores, feedback, and next question
    AI-->>API: Validated turn result
    API->>DB: Save answer and update session transactionally
    opt Session completed
        API->>DB: Update performance aggregate
        API->>Cache: Invalidate leaderboard cache
    end
    API-->>Web: Feedback and next question or final evaluation
```

## AI provider failover

AI providers are called one at a time. The initial priority is **Cohere → Groq → Z.AI**. A successful provider moves to the front of the in-memory priority list. A failed provider is moved back and temporarily skipped during its cooldown. The order can therefore change while the server is running.

The service also bounds individual request and overall operation time, limits concurrent requests per provider, retries selected transient failures when time remains, and validates generated interview turns before returning them. Provider saturation is treated as local scheduling pressure and does not by itself mark the provider unhealthy. If no eligible provider succeeds before the deadline, the API returns a controlled service-unavailable response.

![Dynamic AI provider failover](docs/screenshorts/AI_fallback_mechanism.png)

Provider keys are optional individually, but at least one working provider should be configured for AI-generated follow-ups, feedback, and resume interview generation. The server defaults to Cohere, then Groq, then Z.AI when all three are eligible.

## Technology

| Area | Technologies |
| --- | --- |
| Frontend | Next.js 14 App Router, React 18, Tailwind CSS, Recharts |
| Backend | Node.js, Express, express-validator |
| Database | PostgreSQL, Prisma ORM |
| Cache | Redis with ioredis, used for leaderboard reads |
| AI | Cohere, Groq, and Z.AI APIs with runtime failover |
| Resume processing | `pdf-parse`, Tesseract.js OCR |
| Containers | Dockerfiles and Docker Compose |
| CI | GitHub Actions |

## Run with Docker Compose

Docker Compose starts four services: the Next.js frontend, Express backend, PostgreSQL, and Redis. The frontend serves the browser application and proxies API requests; the backend implements application APIs; PostgreSQL stores application data; and Redis is an optional leaderboard response cache. PostgreSQL remains authoritative.

```mermaid
flowchart LR
    B[Browser at localhost:3000] -->|same-origin /api| FE[Next.js frontend]
    FE -->|BACKEND_URL: http://server:5000| API[Express backend]
    API -->|DATABASE_URL to postgres:5432| DB[(Local PostgreSQL 17)]
    API -. optional leaderboard cache .-> R[(Redis)]
```

Compose service names provide internal DNS: the Next.js server reaches Express at `http://server:5000`, and the API reaches PostgreSQL at `postgres:5432` and Redis at `redis:6379`. From the host, open the frontend at [http://localhost:3000](http://localhost:3000); the backend is also published at [http://localhost:5000](http://localhost:5000) for local API debugging, including `/api/health`.

The Next.js `/api` route proxy forwards browser requests to the `server` service and handles the browser session cookie. In local development outside Docker, Next.js instead uses its development rewrite to proxy `/api` to `http://localhost:5000` by default.

### Local Docker database isolation

The deployed production application is configured to use Supabase PostgreSQL. The Compose environment is separate: it runs a local PostgreSQL 17 container with the `postgres_data` named volume. Compose constructs and explicitly supplies the backend `DATABASE_URL` using the local Compose database settings and the `postgres` service hostname. The backend container does not use the production Supabase connection string.

Compose reads `.env.docker`; it does not load or reuse `server/.env`. The server Docker build context excludes `.env` files through `server/.dockerignore`, and the Dockerfile does not copy an environment file into the image. The `prisma migrate deploy` command runs against the Compose `DATABASE_URL`, so these migrations apply only to the local Compose PostgreSQL database. Production Supabase data and the Render/Vercel environment settings are outside this local setup and are not changed by these instructions.

The API and client images are built from `server/Dockerfile` and `client/Dockerfile`, with their build contexts excluding local environment files and generated/development artifacts via the corresponding `.dockerignore` files.

### Prerequisites

- Docker Desktop with Docker Compose (or Docker Engine with the Compose plugin).
- An AI provider API key for generated follow-up questions, feedback, and resume-based interview generation.

### Setup

1. Clone the repository and open a terminal in its root directory.
2. Create the local Compose environment file:

   **PowerShell:**
   ```powershell
   Copy-Item .env.docker.example .env.docker
   ```

   **macOS/Linux:**
   ```sh
   cp .env.docker.example .env.docker
   ```

3. Edit `.env.docker`. Set `JWT_SECRET` to a long random value and provide at least one of `COHERE_API_KEY`, `GROQ_API_KEY`, or `ZAI_API_KEY` to use live AI features. These are local Docker settings; do not copy production database credentials into this file. The database password in the example is for local development only.
4. Build and start the services:

   ```sh
   docker compose --env-file .env.docker up --build
   ```

5. Open [http://localhost:3000](http://localhost:3000). The API health endpoint is [http://localhost:5000/api/health](http://localhost:5000/api/health).

To run in the background, add `-d` to the Compose command. Then use:

```sh
docker compose --env-file .env.docker ps
docker compose --env-file .env.docker logs -f server
```

Stop the services with:

```sh
docker compose --env-file .env.docker down
```

PostgreSQL data is stored in the named `postgres_data` volume and remains after stopping containers. To also remove that local database volume and its stored data, use `docker compose --env-file .env.docker down -v`. This deletes the local Docker database data.

### Docker notes

- The client container listens on port `3000`; the API listens on port `5000`.
- Compose connects the services on its internal network using the service names `server`, `postgres`, and `redis`. The browser opens the frontend at `localhost:3000`; its same-origin `/api` requests pass through the Next.js proxy to the backend.
- PostgreSQL has a `pg_isready` healthcheck. The backend waits for PostgreSQL to become healthy, then its container runs `prisma migrate deploy` before starting Express.
- Redis has a `redis-cli ping` healthcheck, but the backend does not depend on that healthcheck. Redis is only an optional leaderboard cache; Redis errors are handled as cache misses, leaving PostgreSQL authoritative.
- The backend has a healthcheck against `GET /api/health`. The frontend waits for the backend healthcheck to pass before starting.
- The Compose file explicitly sets `COOKIE_SECURE=false` for local HTTP in both app containers. Hosted production deployments retain secure cookies by default when `COOKIE_SECURE` is unset and `NODE_ENV=production`; use HTTPS and secure cookies in production.
- Do not commit `.env.docker` or production secrets.

### Resume OCR in Docker

Resume parsing first extracts selectable text from PDFs and uses OCR for image uploads or PDFs with insufficient extracted text. The server uses Tesseract.js with English (`eng`) trained data from the local `server/eng.traineddata` asset. The server Dockerfile copies this asset into the image at the path used by the resume service, so normal OCR operation does not need to download English language data at runtime. Resume parsing and OCR remain available in the Docker build.

## Run locally for development

### Prerequisites

- Node.js 24 (the version used by the GitHub Actions workflow) and npm.
- A local PostgreSQL database. The deployed production database is Supabase PostgreSQL; for local development, point `DATABASE_URL` at a separate local database.
- A running Redis instance is optional; without it, leaderboard reads use PostgreSQL.
- An AI provider API key for live AI turns and resume interviews.

### Install and configure

From the repository root, install dependencies:

```sh
npm run install:all
```

Create `server/.env` with a local database connection and a strong JWT secret. Do not use the production Supabase URL for local development. For example:

```dotenv
NODE_ENV=development
PORT=5000
CLIENT_URL=http://localhost:3000
DATABASE_URL=postgresql://postgres:your_local_password@localhost:5432/ai_interviewer?schema=public
JWT_SECRET=replace_with_a_long_random_secret
JWT_EXPIRES_IN=7d
REDIS_URL=redis://127.0.0.1:6379

# Add one or more provider keys for AI-generated turns.
COHERE_API_KEY=
GROQ_API_KEY=
ZAI_API_KEY=
```

The server reads `.env` from its working directory. Local Next.js development proxies `/api` to `http://localhost:5000` by default. Set `BACKEND_URL` if your API runs elsewhere.

Create the development database, then apply migrations and generate the Prisma client:

```sh
cd server
npm run db:migrate
npm run db:generate
```

Start both applications from the repository root:

```sh
cd ..
npm run dev
```

The client is available at [http://localhost:3000](http://localhost:3000), and the API health check is at [http://localhost:5000/api/health](http://localhost:5000/api/health).

To start the client or server separately, run `npm run dev:client` or `npm run dev:server` from the root. Server database scripts are listed in `server/package.json`.

## Configuration

The full local Docker template is `.env.docker.example`. The main server settings are:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. |
| `JWT_SECRET` | Secret used to sign authentication tokens. Set a strong value outside local examples. |
| `JWT_EXPIRES_IN` | Token lifetime; defaults to `7d`. |
| `CLIENT_URL` | Allowed client origin for API CORS. |
| `COOKIE_SECURE` | Explicitly controls secure-cookie behavior; otherwise production mode enables it. |
| `REDIS_URL` | Optional Redis connection string for leaderboard caching. |
| `COHERE_API_KEY`, `GROQ_API_KEY`, `ZAI_API_KEY` | Credentials for the AI providers. Configure one or more. |
| `COHERE_MODEL`, `GROQ_MODEL`, `ZAI_MODEL` | Provider model names. Defaults are set in each provider adapter. |
| `AI_REQUEST_TIMEOUT` | Per-provider request timeout in milliseconds (default `12000`). |
| `AI_OPERATION_TIMEOUT_MS` | Overall AI operation deadline in milliseconds (default `30000`). |
| `AI_RETRY_COUNT` | Retry count for retryable errors, capped at two (default `1`). |
| `AI_CIRCUIT_COOLDOWN_MS` | Base provider cooldown after failures (default `20000` ms; some error classes use a longer minimum). |
| `AI_COHERE_CONCURRENCY`, `AI_GROQ_CONCURRENCY`, `AI_ZAI_CONCURRENCY` | Per-provider concurrent request limits (default `4` each). |
| `MAX_SESSIONS_PER_USER` | Stored session limit (default `15`). |
| `MAX_TURNS_PER_SESSION` | Comma-separated allowed session lengths (default `5,10,20`). |
| `INTERVIEW_START_RATE_LIMIT` | Per-user start request limit per minute; production defaults to `3`, development to `20`. |
| `ANSWER_CLAIM_TTL_MS` | How long an in-progress answer claim is considered current (default `90000` ms). |
| `LEADERBOARD_MIN_SAMPLES` | Optional minimum answer sample count for leaderboard inclusion (default `0`). |

Keep credentials out of source control. Use deployment secrets or environment variables for hosted environments.

## API overview

All application API routes are under `/api`.

| Method | Endpoint | Purpose | Authentication |
| --- | --- | --- | --- |
| `POST` | `/api/auth/register` | Create an account. | No |
| `POST` | `/api/auth/login` | Sign in. | No |
| `POST` | `/api/auth/logout` | Clear the session cookie. | No |
| `GET` | `/api/auth/me` | Get the current user. | Yes |
| `GET` | `/api/interview/options` | Get interview setup options. | Yes |
| `POST` | `/api/interview/start` | Start a non-resume interview. | Yes |
| `POST` | `/api/interview/start-resume` | Upload a resume and start a resume interview. | Yes |
| `POST` | `/api/interview/answer` | Submit an answer and receive feedback/next question. | Yes |
| `POST` | `/api/interview/:sessionId/pause` | Pause an active interview. | Yes |
| `POST` | `/api/interview/:sessionId/resume` | Resume a paused interview. | Yes |
| `POST` | `/api/interview/:sessionId/end` | Complete an active or paused session. | Yes |
| `POST` | `/api/interview/:sessionId/retake` | Retake an eligible session. | Yes |
| `GET` | `/api/interview/history` | List the user’s sessions. | Yes |
| `GET` | `/api/interview/:sessionId` | Get session details and answers. | Yes |
| `DELETE` | `/api/interview/:sessionId` | Delete a session. | Yes |
| `GET` | `/api/dashboard/summary` | Get dashboard summary data. | Yes |
| `GET` | `/api/interview/leaderboard` | Get leaderboard data. | No |
| `GET` | `/api/health` | Check API health. | No |

## Security

![Application security and request flow](docs/screenshorts/AI_INTERVIEWER_security.png)

The application includes these safeguards:

- Passwords are hashed with bcryptjs using 10 salt rounds.
- Authentication uses signed JWTs in HttpOnly cookies. The production Next.js proxy also uses an HttpOnly, SameSite cookie and marks proxied API responses as non-cacheable.
- The `Secure` cookie attribute depends on `COOKIE_SECURE` and the runtime environment. Use HTTPS and secure cookies in a hosted deployment.
- Helmet adds HTTP security headers; CORS is configured for the client origin.
- Request validation checks account, interview, answer, and session parameters.
- Rate limits apply to authentication, interview starts, answer submissions, status reads, dashboard access, leaderboard reads, and deletes.
- Authenticated interview operations verify session ownership.
- Resume uploads are limited to PDF, JPEG, and PNG files, with a 4 MB maximum.
- Express JSON request bodies are limited to 20 KB.

Before deployment, set a strong `JWT_SECRET`, use HTTPS, configure the correct `CLIENT_URL`, and keep database and AI credentials in a secret manager or deployment environment. The example Docker database credentials and fallback development JWT secret are not suitable for production. Uploaded resume text is sent to the configured AI provider for resume-based interview generation; avoid uploading documents containing information you do not want processed by that provider.

## Continuous integration

The GitHub Actions workflow in `.github/workflows/ci.yml` runs on pushes to `main`, pull requests, and manual dispatch. It has three jobs:

- **Backend CI:** Installs server dependencies, validates the Prisma schema, generates the Prisma client, and runs the server test suite.
- **Frontend CI:** Installs client dependencies and builds the Next.js application.
- **Docker Build Validation:** Runs after backend and frontend CI, validates the Compose configuration, and builds both Docker images.

The workflow uses Node.js 24 and grants read-only repository contents permission.

## Tests

Run the backend unit tests with:

```sh
cd server
npm test
```

The suite covers interview state and strategy, prompt building, resume processing behavior, performance and leaderboard services, and Redis cache behavior. The GitHub Actions workflow runs these tests as part of Backend CI.

## Project structure

```text
.
├── client/                           # Next.js frontend and API proxy
│   ├── app/                          # App Router pages and handlers
│   │   ├── api/[...proxy]/           # Production proxy to the Express API
│   │   ├── analytics/                # Performance analytics page
│   │   ├── dashboard/                # User dashboard
│   │   ├── history/                  # Session history and detail pages
│   │   ├── interview/                # Interview setup and active session pages
│   │   ├── leaderboard/              # Leaderboard and comparison page
│   │   ├── login/                    # Sign-in page
│   │   └── register/                 # Account registration page
│   ├── components/                   # Shared UI, auth, theme, charts, and speech
│   ├── lib/                          # Client API and formatting/session utilities
│   ├── Dockerfile                    # Frontend multi-stage container build
│   └── .dockerignore                 # Files excluded from the frontend build context
├── server/                           # Express API and application services
│   ├── src/
│   │   ├── config/                   # Prisma, JWT, and CORS setup
│   │   ├── constants/                # Interview types, branches, and difficulty
│   │   ├── controllers/              # HTTP request handlers
│   │   ├── lib/redis/                 # Redis client and safe cache wrapper
│   │   ├── middleware/               # Authentication, validation, uploads, rate limits
│   │   ├── routes/                   # Auth, interview, and dashboard routes
│   │   ├── services/                 # Interview, prompt, resume, and performance logic
│   │   │   ├── ai/                   # Cohere, Groq, Z.AI, and provider failover
│   │   │   ├── questionProvider/     # Local question bank provider
│   │   │   └── __tests__/            # Backend service unit tests
│   │   └── utils/                    # JWT, password, and error utilities
│   ├── prisma/                       # Prisma schema and database migrations
│   ├── scripts/                      # AI provider verification scripts
│   ├── eng.traineddata               # Local English OCR language data
│   ├── Dockerfile                    # Backend image and startup migrations
│   └── .dockerignore                 # Files excluded from the backend build context
├── docs/
│   ├── screenshorts/                 # README screenshots and diagrams
│   ├── UI-GUIDE.md                   # UI design and accessibility notes
│   └── redis-cache.md                # Leaderboard cache design notes
├── .github/workflows/ci.yml          # Backend, frontend, and Docker CI
├── .env.docker.example               # Local Docker environment template
├── compose.yaml                      # Client, API, PostgreSQL, and Redis services
├── package.json                      # Root development scripts
└── package-lock.json                 # Root npm lockfile
```
