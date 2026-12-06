# Build từ gốc monorepo (xem docker-compose.yml).
FROM node:24-slim
# LibreOffice (không giao diện) chuyển Word, Excel sang PDF/A; font Liberation thay Times New Roman, Arial.
RUN apt-get update && apt-get install -y --no-install-recommends       openssl libreoffice-writer libreoffice-calc fonts-liberation fonts-dejavu-core     && rm -rf /var/lib/apt/lists/*
# Font của văn bản hành chính (Times New Roman); thư mục này do người triển khai chép vào.
COPY docker/fonts/ /usr/local/share/fonts/custom/
RUN fc-cache -f
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 COREPACK_HOME=/opt/corepack
RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter "@qlns/api..." --filter quanlynhansu

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @qlns/shared build && pnpm --filter @qlns/api build

RUN mkdir -p /app/storage && chown node:node /app/storage
ENV NODE_ENV=production
USER node
WORKDIR /app/apps/api
EXPOSE 3000
CMD ["sh", "-c", "node_modules/.bin/prisma migrate deploy && exec node dist/server.js"]
