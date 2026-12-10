# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS base
WORKDIR /app

# Install OpenSSL required by Prisma's native query engine
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

# Install dependencies (including devDependencies for Prisma CLI)
FROM base AS deps
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm ci --include=dev

# Build/runtime image
FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=5000

# Copy dependencies and application source
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY prisma ./prisma
COPY src ./src
COPY eng.traineddata ./eng.traineddata

# Generate Prisma Client using the locally installed Prisma CLI
RUN ./node_modules/.bin/prisma generate

EXPOSE 5000

# Apply existing migrations against the configured (local Docker) database, then start server
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && npm run start"]
