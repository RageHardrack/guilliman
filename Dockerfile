FROM oven/bun:1.4-alpine AS builder
WORKDIR /app
COPY package.json bun.lock ./
COPY prisma ./prisma
COPY prisma.config.ts ./prisma.config.ts
RUN bun install --frozen-lockfile
RUN bun x prisma generate
COPY . .
RUN bun run build

FROM oven/bun:1.4-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/prisma.config.ts ./prisma.config.ts
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/dist ./dist

RUN addgroup -g 10001 -S app && \
    adduser -u 10001 -S -G app -h /home/app -s /sbin/nologin app && \
    mkdir -p /home/app && \
    chown app:app /home/app

ENV HOME=/home/app TMPDIR=/tmp
USER 10001:10001

EXPOSE 3000
CMD ["bun", "run", "start:prod"]
